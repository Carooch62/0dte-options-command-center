import json
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

from research_desk import strategies as engine
from research_desk.test_audit import sample


DAY = date(2026, 12, 1)


def bar(minute, price=100, **more):
    end = engine.anchor(DAY, minute)
    return dict(bar_end=end.isoformat(), bar_timestamp=(end - timedelta(minutes=5)).isoformat(),
                price_freshness="RECENT", price=price, **more)


def event(profit):
    return {"state": "OBSERVED", "gross_bps": profit}


class StrategyTests(unittest.TestCase):
    def test_every_combination_once(self):
        rules = engine.generate()
        self.assertEqual(len(set(rules.values())), 8)
        self.assertEqual(rules["baseline"], ())
        self.assertEqual(rules["catalyst&trend&volume"], engine.FEATURES)

    def test_missing_and_late_features_are_not_positive(self):
        row = bar(0, rank=1, direction="UP")
        ready = engine.anchor(DAY, 4)
        self.assertEqual(engine.flags(row, ready), set())
        row["volume_acceleration"] = 1.25
        row["qualification_checks"] = {"catalyst_confirmed": True}
        row["trend_context"] = dict(status="READY", alignment="ALIGNED", overall_direction="UP",
                                    as_of="2026-11-30", expected_as_of="2026-11-30",
                                    fetched_at=engine.anchor(DAY, 7).isoformat())
        self.assertEqual(engine.flags(row, ready), {"volume", "catalyst"})
        row["trend_context"]["fetched_at"] = ready.isoformat()
        self.assertIn("trend", engine.flags(row, ready))
        row["trend_context"]["as_of"] = "2026-12-01"
        self.assertNotIn("trend", engine.flags(row, ready))

    def test_selection_no_late_signal_or_ticker_substitution(self):
        rows = {"Z": bar(0, rank=1, direction="UP"), "A": bar(0, rank=1, direction="DOWN"),
                "B": bar(5, rank=1, direction="UP", volume_acceleration=3)}
        picks = engine.select(rows, DAY, engine.anchor(DAY, 4), engine.generate())
        self.assertEqual(picks["baseline"], ("A", "DOWN"))
        self.assertIsNone(picks["volume"])
        result = engine.outcome(picks["baseline"], DAY, {"A": bar(10)}, {"Z": bar(25)})
        self.assertEqual(result["state"], "MISSING_PRICE")
        with self.assertRaisesRegex(ValueError, "before entry"):
            engine.select(rows, DAY, engine.anchor(DAY, 10), engine.generate())

    def test_direction_and_exact_exit(self):
        for direction, sign in (("UP", 1), ("DOWN", -1)):
            result = engine.outcome(("A", direction), DAY, {"A": bar(10)}, {"A": bar(25, 101)})
            self.assertAlmostEqual(result["gross_bps"], sign * 100)
        late = engine.outcome(("A", "UP"), DAY, {"A": bar(10)}, {"A": bar(26)})
        self.assertIsNone(late["gross_bps"])

    def test_costs_and_drawdown(self):
        empty = engine.outcome(None, DAY, {}, {})
        result = engine.stats([event(30), empty, event(-10), event(0)])
        self.assertEqual(result["mean_net_bps"], -2.5)
        self.assertEqual(result["drawdown_bps"], 30)
        self.assertEqual(result["stress_bps"], -10)
        self.assertEqual(result["without_best_bps"], -10)
        missing = engine.stats([event(30), {"state": "MISSING_PRICE", "gross_bps": None}])
        self.assertIsNone(missing["mean_net_bps"])

    def test_sparse_and_missing_rejected_before_selection(self):
        no_signal = engine.outcome(None, DAY, {}, {})
        scores = {"sparse": engine.stats([event(1000)] * 4 + [no_signal] * 4),
                  "eligible": engine.stats([event(2)] * 5 + [no_signal] * 3),
                  "incomplete": engine.stats([event(500)] * 7 + [{"state": "MISSING_PRICE"}])}
        self.assertEqual(engine.choose(scores), "eligible")
        del scores["eligible"]
        self.assertIsNone(engine.choose(scores))

    def test_review(self):
        for samples, status in [([6]*5, "REJECTED_PERFORMANCE"),
                                ([18]*5, "REJECTED_SENSITIVITY"),
                                ([500, 0, 0, 0, 0], "REJECTED_SENSITIVITY"),
                                ([50]*5, "RESEARCH_ONLY_NEEDS_NEW_SESSIONS")]:
            scores = {"baseline": engine.stats([event(0)] * 5),
                      "test": engine.stats([event(n) for n in samples])}
            self.assertEqual(engine.review(scores, "test"), status)

    def test_order_and_holdout_separation(self):
        plan = json.loads(engine.DEFAULT_PLAN.read_text())
        calls = []
        def replay(root, sessions, rules):
            calls.append((sessions, list(rules)))
            scores = {k: engine.stats([event(30 if k == "trend" else 0)] * len(sessions))
                      for k in rules}
            if len(calls) == 2:
                scores["trend"] = engine.stats([event(-500)] * len(sessions))
            return {"scores": scores}
        with patch.object(engine, "replay", side_effect=replay):
            result = engine.run(None, plan)
        self.assertEqual(result["locked_candidate"], "trend")
        self.assertEqual(calls[1], (plan["validation"], ["baseline", "trend"]))
        self.assertEqual(result["decision"], "REJECTED_PERFORMANCE")
        plan["validation"][0] = plan["development"][0]
        with self.assertRaisesRegex(ValueError, "overlapping"):
            engine.run(None, plan)

    def test_option_coverage_never_borrows_stock_returns(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "option-observations.json").write_text(json.dumps([sample()]))
            report = engine.option_replay(root, engine.paper.Costs(3500, 10, 100))
        self.assertEqual(len(report["rules"]), 8)
        self.assertEqual(report["excluded"], {"missing_or_unverified_entry_clock": 1})
        self.assertTrue(all(v["simulated_net_cents"] is None for v in report["rules"].values()))

    def test_option_rule_honors_qualifiers_and_missing_exit(self):
        row = sample()
        row.update(quote_freshness="RECENT", timing_verified=True, ask_size=1,
                   quote_timestamp="2026-11-06T18:02:59Z", minimum_delay_minutes=0, multiplier=100)
        row["signal_inputs"].update(direction="UP", quote_source="synthetic", setup_qualified=True,
                                    execution_readiness="PAPER_VERIFIED", decision_at="2026-11-06T18:02:58Z",
                                    qualification_checks={"catalyst_confirmed": True})
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "option-observations.json").write_text(json.dumps([row]))
            r = engine.option_replay(root, engine.paper.Costs(3500, 10, 100))["rules"]
        self.assertEqual(r["catalyst"]["selected"], 1)
        self.assertEqual(r["catalyst"]["missing_exits"], 1)
        self.assertEqual(r["trend"]["selected"], 0)
        self.assertIsNone(r["catalyst"]["simulated_net_cents"])

    def test_schedule_reproduces_pinned_ids_without_price_access(self):
        plan = json.loads(engine.DEFAULT_PLAN.read_text())
        days = [date.fromisoformat(row["day"]) for group in ("development", "gap", "validation")
                for row in plan[group]]
        plan.pop("source_commit")
        self.assertEqual(engine.scheduled_plan(days), plan)
        with self.assertRaises(ValueError):
            engine.scheduled_plan(days[:-1] + [days[0]])

    def test_redacted_or_missing_packet_cannot_silently_reduce_sample(self):
        plan = json.loads(engine.DEFAULT_PLAN.read_text())
        with tempfile.TemporaryDirectory() as folder, self.assertRaises(FileNotFoundError):
            engine.run(Path(folder), plan)

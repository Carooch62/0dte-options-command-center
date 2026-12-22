import gzip
import hashlib
import json
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path

from research_desk.experiment import analyze, load_bars
from research_desk.history import reconcile
from research_desk.paper import Costs, simulate
from research_desk.test_audit import sample


class Files(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name)
        self.live = self.data / "option-observations.json"
        self.day = self.data / "archive" / "2026-11-06"
        self.day.mkdir(parents=True)
        self.archive = self.day / "option-observations.json.gz"

    def save(self, *rows):
        self.live.write_text(json.dumps(rows))

    def save_archive(self, *rows):
        self.archive.write_bytes(gzip.compress(json.dumps(rows).encode()))


class HistoryTests(Files):
    def test_overlap_and_extension(self):
        older = sample()
        newer = sample()
        older["markouts"] = {}
        self.save_archive(older)
        self.save(newer)
        payload, report = reconcile(self.data)
        self.assertEqual(report["repeated_observations"], 1)
        self.assertEqual(report["unique_followups"], 1)
        self.assertEqual(json.loads(payload)[0]["markouts"], newer["markouts"])
        self.save_archive(newer)
        self.save(older)
        self.assertEqual(payload, reconcile(self.data)[0])

    def test_conflicting_signal(self):
        self.save_archive(sample())
        self.save(dict(sample(), entry_ask=0.23))
        with self.assertRaisesRegex(ValueError, "conflicting signal"):
            reconcile(self.data)

    def test_conflicting_exit(self):
        self.save_archive(sample())
        row = sample()
        row["markouts"]["5"]["exit_bid"] = 0.21
        self.save(row)
        with self.assertRaisesRegex(ValueError, "conflicting follow-up"):
            reconcile(self.data)

    def test_wrong_day(self):
        self.save()
        self.save_archive(sample())
        self.day.rename(self.day.with_name("2026-11-05"))
        with self.assertRaisesRegex(ValueError, "date mismatch"):
            reconcile(self.data)

    def test_vendor_alias_cannot_duplicate_event(self):
        self.save_archive(sample())
        self.save(dict(sample(), contract_id="XYZ:2026-11-06:call:50"))
        with self.assertRaisesRegex(ValueError, "duplicate"):
            reconcile(self.data)


class StockTests(Files):
    def test_clock_windows_and_complete_pairing(self):
        # One 1% move just after 1 p.m. The complete control stock stays flat.
        focus = {i: (100 if i <= 780 else 101) for i in range(720, 901, 5)}
        flat = {i: 100 for i in focus}
        gap = dict(flat)
        del gap[735]
        results = analyze({"FOCUS": focus, "FLAT": flat, "GAP": gap})
        self.assertEqual([r["minutes"] for r in results], [5, 15, 30])
        for item in results:
            self.assertEqual(item["paired_symbols"], 2)
            self.assertEqual(item["excluded_symbols"], 1)
            self.assertAlmostEqual(item["mean_difference_bps"], 50 * item["minutes"] / 60, places=4)
            self.assertEqual(item["greater_than_control"], 1)

    def test_no_data(self):
        self.assertTrue(all("WITHHELD" in r["status"] for r in analyze({"A": {}})))

    def test_bar_revisions_and_stale_data(self):
        path = self.day / "scans"
        path.mkdir()
        def write(key, price, freshness):
            row = dict(price=price, ticker="ABC", price_freshness=freshness,
                       bar_timestamp="2026-11-06T17:55:00Z", bar_end="2026-11-06T18:00:00Z")
            packet = dict(generated_at="2026-11-06T18:02:00Z", market_session="OPEN",
                          candidate_state=[row], scan_id=key)
            name = hashlib.sha256(key.encode()).hexdigest()[:24] + ".json.gz"
            (path / name).write_bytes(gzip.compress(json.dumps(packet).encode()))
        write("a", 10, "RECENT")
        write("b", 12, "STALE")
        self.assertEqual(load_bars(self.day)[0]["ABC"][780], 10)
        write("b", 12, "RECENT")
        with self.assertRaisesRegex(ValueError, "conflicting closes"):
            load_bars(self.day)


class PaperTests(Files):
    def setUp(self):
        super().setUp()
        self.costs = Costs(3500, 10, 100)
        self.row = sample()
        self.row.update(quote_freshness="RECENT", timing_verified=True, ask_size=1,
                        quote_timestamp="2026-11-06T18:02:59Z", minimum_delay_minutes=0,
                        multiplier=100)
        self.row["signal_inputs"].update(quote_source="synthetic", setup_qualified=True,
                                         execution_readiness="PAPER_VERIFIED",
                                         decision_at="2026-11-06T18:02:58Z")
        self.row["markouts"]["15"] = dict(contract_id=self.row["contract_id"],
            quote_source="synthetic", quote_timestamp="2026-11-06T18:17:59Z",
            observed_at="2026-11-06T18:18:00Z", elapsed_minutes=15, timing_verified=True,
            exit_bid=0.21, exit_ask=0.23, bid_size=1)

    def test_costs_and_spread(self):
        self.save(self.row)
        # $21 exit bid less $17 entry ask, $2 slippage, $0.10 round trip.
        self.assertEqual(simulate(self.data, self.costs)["simulated_net_cents"], 190)
        self.assertEqual(simulate(self.data, Costs(1809, 10, 100))["selected"], 0)

    def test_block_ineligible_entry(self):
        for change in (dict(quote_timestamp="2026-11-06T18:03:01Z"), dict(ask_size=0),
                       dict(timing_verified=False), dict(multiplier=10), dict(minimum_delay_minutes=15)):
            self.save(dict(self.row, **change))
            self.assertEqual(simulate(self.data, self.costs)["selected"], 0)

    def test_no_backdating(self):
        self.row["signal_inputs"]["decision_at"] = "2026-11-06T18:03:00Z"
        self.save(self.row)
        self.assertEqual(simulate(self.data, self.costs)["skipped"], {"out_of_sequence": 1})

    def test_exit_quality(self):
        for change in (dict(quote_source="different"), dict(bid_size=0),
                       dict(contract_id="another"), dict(timing_verified=False)):
            row = deepcopy(self.row)
            row["markouts"]["15"].update(change)
            self.save(row)
            self.assertIsNone(simulate(self.data, self.costs)["simulated_net_cents"])

    def test_no_cherry_picking(self):
        other = deepcopy(self.row)
        other.update(scan_id="later", observed_at="2026-11-06T18:03:00.100Z")
        del self.row["markouts"]["15"]
        self.save(other, self.row)
        report = simulate(self.data, self.costs)
        self.assertEqual(report["selected"], 1)
        self.assertEqual(report["missing_exits"], 1)
        self.assertIsNone(report["simulated_net_cents"])

    def test_costs_must_be_explicit_nonnegative_integers(self):
        for values in ((0, 1, 1), (1, -1, 0), (1, 1, 0.5)):
            with self.assertRaises(ValueError):
                Costs(*values)


class DailyTests(Files):
    def test_date_mismatch_and_missing_stock_history(self):
        from datetime import date
        from unittest.mock import patch
        from research_desk.daily import build

        self.save(sample())
        current = {"market_date": "2026-11-09", "research_status": "WITHHOLD_NO_CONTRACT_DATA"}
        with patch("research_desk.session.inspect", return_value=current):
            with self.assertRaisesRegex(ValueError, "requested date"):
                build(self.data, date(2026, 11, 10))
            result = build(self.data, date(2026, 11, 9))
            self.assertFalse(result["option_history"]["includes_current_date"])
            self.assertEqual(result["stock_study"]["status"], "WITHHELD_NO_STOCK_ARCHIVE")
            current["market_date"] = "2026-11-05"
            with self.assertRaisesRegex(ValueError, "future option"):
                build(self.data, date(2026, 11, 5))

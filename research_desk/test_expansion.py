import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

from research_desk import briefing, strategies as s


class ExpansionTests(unittest.TestCase):
    def test_versioned_generation(self):
        original = s.generate()
        updated = s.generate(s.EXPANDED)
        self.assertEqual(len(original), 8)
        self.assertEqual(len(updated), 16)
        for name, rule in original.items():
            self.assertEqual(rule, updated[name])
        self.assertEqual(sum("continuation" in v for v in updated.values()), 8)
        with self.assertRaises(ValueError):
            s.generate("unknown")

    def test_continuation_requires_complete_agreement(self):
        for direction, sign in (("UP", 1), ("DOWN", -1)):
            row = dict(direction=direction, price=100 + sign, vwap=100,
                       move_5m=sign, recent_move=2 * sign)
            self.assertTrue(s.continuation(row))
            for change in ({"price": 100}, {"vwap": None}, {"move_5m": 0},
                           {"move_5m": -sign}, {"recent_move": -sign}):
                self.assertFalse(s.continuation(dict(row, **change)))
            self.assertNotIn("continuation", s.flags(row, None))
            self.assertIn("continuation", s.flags(row, None, expanded=True))

    def test_day_one_selection_from_completed_signal_only(self):
        day = date(2026, 11, 10)
        row = dict(direction="UP", price=10, vwap=9, move_5m=1, recent_move=1,
                   rank=2, price_freshness="RECENT", bar_end=s.anchor(day,0).isoformat(),
                   bar_timestamp="2026-11-10T12:55:00-05:00")
        candidates = {"XYZ": row, "ABC": dict(row, rank=1, recent_move=-1)}
        result = s.select(candidates,day,s.anchor(day,4),s.generate(s.EXPANDED))
        self.assertEqual(result["baseline"], ("ABC","UP"))
        self.assertEqual(result["continuation"], ("XYZ","UP"))
        self.assertIsNone(result["trend&continuation"])

    def test_november_dates_separate_from_december(self):
        old = json.loads(s.DEFAULT_PLAN.read_bytes())
        plan = json.loads(s.DEFAULT_PLAN.with_name("november-study.json").read_bytes())
        self.assertEqual(plan["version"], s.EXPANDED)
        self.assertLess(plan["validation"][-1]["day"], old["development"][0]["day"])
        self.assertEqual(plan["gap"], [{"day":"2026-11-19"}])
        self.assertEqual((len(plan["development"]),len(plan["validation"])),(8,5))


class BriefingTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.day = date(2026, 12, 24)
        self.market = self.folder / "market.json"
        self.options = self.folder / "option-observations.json"
        self.options.write_text("[]")
        self.market.write_text('{"session_close_at":"2026-12-24T18:00:00Z"}')
        check = patch("research_desk.briefing.session.inspect",
                      return_value={"market_date":self.day.isoformat()})
        check.start()
        self.addCleanup(check.stop)

    def test_skip_early_close(self):
        with patch("research_desk.briefing.strategies.replay") as replay:
            result = briefing.briefing(self.folder,self.day)
            self.assertEqual(result["stock_status"], "EARLY_CLOSE_NO_STUDY")
            self.assertIsNone(result["option_pnl"])
            replay.assert_not_called()

    def test_preserve_coverage_when_packet_missing(self):
        self.market.write_text('{"session_close_at":"2026-12-24T21:00:00Z"}')
        result = briefing.briefing(self.folder,self.day)
        self.assertEqual(result["stock_status"], "MISSING_SCHEDULED_PACKET")
        self.assertEqual(result["same_day_observations"],0)

    def test_wrong_date_and_future_options(self):
        with self.assertRaisesRegex(ValueError,"wrong report"):
            briefing.briefing(self.folder,date(2026,12,23))
        self.options.write_text('[{"market_date":"2026-12-28"}]')
        with self.assertRaisesRegex(ValueError,"future"):
            briefing.briefing(self.folder,self.day)

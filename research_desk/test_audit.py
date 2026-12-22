import json
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path

import duckdb

from research_desk.audit import audit, parse, summary


def sample():
    return {
        "scan_id": "fixture", "contract_id": "XYZ261106C00050000",
        "market_date": "2026-11-06", "observed_at": "2026-11-06T18:03:00Z",
        "ticker": "XYZ", "expiry": "2026-11-06", "side": "call", "strike": 50,
        "entry_bid": 0.15, "entry_ask": 0.17, "state": "TRIGGERED",
        "signal_inputs": {"bar_end": "2026-11-06T18:00:00Z"},
        "markouts": {"5": {"observed_at": "2026-11-06T18:09:00Z",
                           "elapsed_minutes": 6, "exit_bid": 0.16,
                           "timing_verified": False}},
    }


class AuditTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.src = Path(temp.name) / "data.json"
        self.dest = self.src.with_suffix(".duckdb")
        self.row = sample()
        self.save()

    def save(self):
        self.src.write_text(json.dumps([self.row]))

    def test_read_only_round_trip(self):
        original = self.src.read_bytes()
        first = audit(self.src, self.dest)
        self.assertEqual(original, self.src.read_bytes())
        self.assertEqual(first, audit(self.src))
        with duckdb.connect(str(self.dest), read_only=True) as db:
            self.assertEqual(first, summary(db))
            self.assertEqual(db.execute("SELECT count(*) FROM followups").fetchone(), (1,))
        self.assertEqual(first["source_bar_windows"][0]["bar_window"], "13:00-14:00 ET")
        self.assertEqual(first["complete_within_60s"], 0)
        five, fifteen, thirty = first["followups"]
        self.assertEqual(five["within_60s"], 1)
        self.assertEqual(five["source_reports_verified"], 0)
        self.assertEqual(fifteen["missing"], 1)
        self.assertEqual(thirty["missing"], 1)

    def test_no_overwrite(self):
        self.dest.write_bytes(b"untouched")
        with self.assertRaises(ValueError):
            audit(self.src, self.dest)
        self.assertEqual(self.dest.read_bytes(), b"untouched")
        with self.assertRaises(ValueError):
            audit(self.src, self.src)

    def test_empty_followups_and_unknown_source_bar(self):
        self.row["markouts"] = {}
        self.row["signal_inputs"] = {}
        self.save()
        result = audit(self.src)
        self.assertEqual(result["source_bar_windows"][0]["bar_window"], "unknown")
        self.assertEqual([r["missing"] for r in result["followups"]], [1, 1, 1])

    def test_summer_bar_and_exclusive_upper_boundary(self):
        self.row.update(market_date="2026-10-30", observed_at="2026-10-30T18:03:00Z",
                        markouts={})
        for hour, bucket in [(17, "13:00-14:00 ET"), (18, "other")]:
            self.row["signal_inputs"]["bar_end"] = f"2026-10-30T{hour}:00:00Z"
            self.save()
            self.assertEqual(audit(self.src)["source_bar_windows"][0]["bar_window"], bucket)

    def test_unrounded_elapsed_clock(self):
        self.row["markouts"]["5"]["observed_at"] = "2026-11-06T18:09:00.010Z"
        self.save()
        self.assertEqual(audit(self.src)["followups"][0]["late"], 1)

    def test_duplicate_rejected_even_with_new_scan_id(self):
        for name in ["fixture", "replay"]:
            other = dict(self.row, scan_id=name)
            with self.assertRaisesRegex(ValueError, "duplicate"):
                parse(json.dumps([self.row, other]))
        with self.assertRaisesRegex(ValueError, "duplicate"):
            parse('[{"markouts":{},"markouts":{}}]')

    def test_bad_signal_prevents_partial_output(self):
        for change in [{"observed_at": "2026-11-06T18:03:00"}, {"ticker": "BAD"},
                       {"entry_bid": 0.20}, {"entry_ask": float("nan")},
                       {"signal_inputs": {"bar_end": "2026-11-06T18:05:00Z"}},
                       {"market_date": "2026-11-05"}, {"markouts": {"10": {}}}]:
            with self.subTest(change=change):
                bad = dict(self.row, **change)
                self.src.write_text(json.dumps([self.row, bad]))
                with self.assertRaisesRegex(ValueError, "invalid observation"):
                    audit(self.src, self.dest)
                self.assertFalse(self.dest.exists())

    def test_bad_followup(self):
        for change in [{"exit_bid": -1}, {"exit_ask": 0.10}, {"timing_verified": "false"},
                       {"elapsed_minutes": 7}, {"observed_at": "2026-11-06T18:01:00Z"},
                       {"observed_at": "2026-11-07T18:09:00Z"}]:
            row = deepcopy(self.row)
            row["markouts"]["5"].update(change)
            with self.subTest(change=change), self.assertRaises(ValueError):
                parse(json.dumps([row]))

    def test_all_windows(self):
        for minute in (5, 15, 30):
            self.row["markouts"][str(minute)] = {
                "observed_at": f"2026-11-06T18:{minute + 3:02d}:00Z",
                "elapsed_minutes": minute, "exit_bid": 0,
            }
        self.save()
        self.assertEqual(audit(self.src)["complete_within_60s"], 1)

    def test_scanner_contract_identity(self):
        for suffix in ("50", "50.0", "50.000"):
            key = f"XYZ:2026-11-06:call:{suffix}"
            row = dict(self.row, contract_id=key)
            entries, _ = parse(json.dumps([row]))
            self.assertEqual(entries[0][1], key)
            with self.assertRaisesRegex(ValueError, "duplicate"):
                parse(json.dumps([self.row, row]))

    def test_scanner_identity_mismatch(self):
        for wrong in ("OTHER:2026-11-06:call:50", "XYZ:2026-11-07:call:50",
                      "XYZ:2026-11-06:put:50", "XYZ:2026-11-06:call:50.001",
                      "XYZ:2026-11-06:call:5e1", "2026-11-06:call:50"):
            with self.subTest(wrong=wrong), self.assertRaisesRegex(ValueError, "contract fields"):
                parse(json.dumps([dict(self.row, contract_id=wrong)]))

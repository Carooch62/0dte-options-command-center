import unittest
from copy import deepcopy

from research_desk.session import report


class SessionTests(unittest.TestCase):
    def setUp(self):
        coverage = dict(stocks_received=2, stocks_configured=3, chains_attempted=1,
                        chains_not_attempted=1, chains_with_contracts=0,
                        chain_status_counts={"SOURCE_FAILURE": 1}, chains_interrupted=0,
                        option_chain_deadline_expired=True, chains_deadline_not_started=1)
        receipt = dict(scan_id="scan", run_id="run", generated_at="2026-12-21T18:05:00Z",
                       coverage=coverage)
        self.receipts = [receipt]
        self.health = dict(scan_id="scan", run_id="run", stage="VALIDATED",
                           status="DEGRADED", coverage=coverage)
        self.candidate = dict(ticker="XYZ", chain_attempted=True, chain_status="SOURCE_FAILURE",
                              chain_errors=["nasdaq_options:ReadTimeout"], zero_dte=False)
        self.market = dict(market_date="2026-12-21", session_open_at="2026-12-21T14:30:00Z",
                           session_close_at="2026-12-21T21:00:00Z", workflow_run_id="run",
                           scan_id="scan", generated_at=receipt["generated_at"], coverage=coverage,
                           candidates=[self.candidate, {"ticker": "ABC", "chain_attempted": False}])
        self.coverage = coverage

    def run_report(self):
        return report(self.receipts, self.health, self.market)

    def test_failure_and_waiting_are_separate(self):
        self.receipts.extend([
            dict(scan_id="wait", run_id="wait", completed_at="2026-12-21T14:31:00Z",
                 status="WAITING_FOR_BAR"),
            dict(generated_at="2026-12-18T18:10:00Z")])
        result = self.run_report()
        self.assertEqual(result["research_status"], "WITHHOLD_NO_CONTRACT_DATA")
        self.assertEqual(result["scan_states"], {"ALL_SOURCE_FAILURE": 1})
        self.assertEqual(result["scans_at_13_et"], 1)
        self.assertEqual(result["waiting_for_bar"], 1)
        self.assertEqual(result["latest_only"]["nasdaq_read_timeouts"], 1)

    def test_differentiate_unverified_empty(self):
        self.coverage["chain_status_counts"] = {"EMPTY_UNVERIFIED": 1}
        self.candidate.update(chain_status="EMPTY_UNVERIFIED", chain_errors=[])
        result = self.run_report()
        self.assertEqual(result["scan_states"], {"NO_0DTE_ROWS_UNRESOLVED": 1})
        self.assertEqual(result["research_status"], "WITHHOLD_NO_CONTRACT_DATA")

    def test_partial_recovery_is_not_quote_validation(self):
        previous = deepcopy(self.receipts[0])
        previous.update(scan_id="earlier", run_id="earlier", generated_at="2026-12-21T17:59:00Z")
        self.receipts.append(previous)
        self.coverage.update(chains_with_contracts=1, chain_status_counts={"SUCCESS": 1})
        self.candidate.update(chain_status="SUCCESS", zero_dte=True, chain_errors=[])
        result = self.run_report()
        self.assertEqual(result["scans"], 2)
        self.assertEqual(result["scans_at_13_et_with_0dte"], 1)
        self.assertEqual(result["source_failures"], 1)
        self.assertEqual(result["research_status"], "REQUIRES_QUOTE_VALIDATION")

    def test_no_attempts(self):
        self.coverage.update(chains_attempted=0, chains_not_attempted=2, chain_status_counts={})
        self.candidate.update(chain_attempted=False)
        self.assertEqual(self.run_report()["scan_states"], {"NO_ATTEMPTS": 1})

    def test_mixed_packet(self):
        self.health["scan_id"] = "another"
        with self.assertRaisesRegex(ValueError, "mixed scan"):
            self.run_report()

    def test_missing_receipt(self):
        self.receipts.clear()
        with self.assertRaisesRegex(ValueError, "no coverage"):
            self.run_report()

    def test_duplicate_receipt(self):
        self.receipts *= 2
        with self.assertRaisesRegex(ValueError, "duplicate"):
            self.run_report()

    def test_bad_counter(self):
        for invalid in (True, -1, 2, 1.5, "1"):
            self.coverage["chains_attempted"] = invalid
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                self.run_report()

    def test_zero_data_cannot_claim_recovery(self):
        self.coverage["chains_with_contracts"] = 1
        with self.assertRaisesRegex(ValueError, "conflicts"):
            self.run_report()

    def test_declared_close_is_exclusive(self):
        self.market["session_close_at"] = self.market["generated_at"]
        with self.assertRaisesRegex(ValueError, "outside"):
            self.run_report()

    def test_unreported_candidate_mismatch(self):
        self.candidate["chain_status"] = "SUCCESS"
        with self.assertRaisesRegex(ValueError, "candidate status"):
            self.run_report()

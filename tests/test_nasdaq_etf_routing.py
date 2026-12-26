import unittest
from datetime import datetime
from unittest.mock import patch

import scanner


class NasdaqEtfRoutingTests(unittest.TestCase):
    def test_sector_etfs_use_etf_route_without_expanding_priority_universe(self):
        now = datetime(2026, 12, 15, 13, 0, tzinfo=scanner.ET)

        def nasdaq_response(url, *, params, headers):
            ticker = url.split("/")[-2]
            expected = "stocks" if ticker in ("AAPL", "AMD") else "etf"
            if params["assetclass"] != expected:
                return {"data": None}
            return {"data": {"table": {"rows": [{
                "expiryDate": now.date().isoformat(),
                "strike": "100",
                "c_Bid": "0.20",
                "c_Ask": "0.25",
            }]}}}

        with (
            patch.object(scanner, "datetime", wraps=datetime) as clock,
            patch.object(scanner, "request_json", side_effect=nasdaq_response) as request,
        ):
            clock.now.return_value = now
            tickers = (*scanner.CORE_TICKERS, "XLK", "XLU", "XLY", "AAPL", "AMD")
            for ticker in tickers:
                with self.subTest(ticker=ticker):
                    result = scanner.options(ticker)
                    self.assertEqual(result["status"], "SUCCESS")
                    self.assertEqual(len(result["contracts"]), 1)
                    self.assertFalse(result["contracts"][0]["greeks_verified"])
            self.assertEqual(request.call_count, len(tickers))
        self.assertEqual(scanner.CORE_TICKERS, ("SPY", "QQQ", "IWM", "SMH", "GLD", "XLF"))

    def test_later_expiry_does_not_verify_same_day_coverage(self):
        now = datetime(2026, 12, 15, 13, 0, tzinfo=scanner.ET)
        rows = [{"expiryDate": "2026-12-18", "strike": "100",
                 "p_Bid": "0.20", "p_Ask": "0.25"}]
        with (
            patch.object(scanner, "datetime", wraps=datetime) as clock,
            patch.object(scanner, "request_json", return_value={"data": {"table": {"rows": rows}}}),
        ):
            clock.now.return_value = now
            result = scanner.options("XLY")
        self.assertEqual(result["status"], "EMPTY_UNVERIFIED")
        self.assertEqual([c["dte"] for c in result["contracts"]], [3])

    def test_unavailable_chain_is_still_a_provider_failure(self):
        with (
            patch.object(scanner, "request_json", return_value={"data": None}),
            patch.object(scanner, "record_error"),
        ):
            result = scanner.options("XLK")
        self.assertEqual(result["status"], "SOURCE_FAILURE")
        self.assertEqual(result["contracts"], [])


class ScanUniverseTests(unittest.TestCase):
    def test_delisted_symbol_cannot_return_through_discovery(self):
        for ticker in ("AES", "CFLT"):
            self.assertNotIn(ticker, scanner.TICKERS)
            self.assertIn(ticker, scanner.INACTIVE_SCAN_TICKERS)
        discovered = ["AES", "CFLT", "AAPL", "TESTA", "AES", "CFLT", "TESTB", "TESTA"]
        expected = list(dict.fromkeys([*scanner.TICKERS, *scanner.CORE_TICKERS, "TESTA", "TESTB"]))
        self.assertEqual(scanner.scan_universe(discovered), expected)

    def test_filter_preserves_order_and_deduplicates_all_sources(self):
        with (
            patch.object(scanner, "TICKERS", ["TESTA", "AES", "CFLT", "TESTB", "TESTA"]),
            patch.object(scanner, "CORE_TICKERS", ("TESTB", "CFLT", "TESTC")),
        ):
            self.assertEqual(scanner.scan_universe(["TESTD", "AES", "CFLT", "TESTC"]),
                             ["TESTA", "TESTB", "TESTC", "TESTD"])

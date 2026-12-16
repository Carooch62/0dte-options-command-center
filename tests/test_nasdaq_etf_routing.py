import unittest
from datetime import datetime
from unittest.mock import patch

import scanner


class NasdaqEtfRoutingTests(unittest.TestCase):
    def test_sector_etfs_use_etf_route_without_expanding_priority_universe(self):
        now = datetime(2026, 12, 15, 13, 0, tzinfo=scanner.ET)

        def nasdaq_response(url, *, params, headers):
            ticker = url.split("/")[-2]
            expected = "stocks" if ticker == "AAPL" else "etf"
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
            for ticker in ("XLK", "XLU", "SPY", "AAPL"):
                with self.subTest(ticker=ticker):
                    result = scanner.options(ticker)
                    self.assertEqual(result["status"], "SUCCESS")
                    self.assertEqual(len(result["contracts"]), 1)
                    self.assertFalse(result["contracts"][0]["greeks_verified"])
            self.assertEqual(request.call_count, 4)
        self.assertEqual(scanner.CORE_TICKERS, ("SPY", "QQQ", "IWM", "SMH", "GLD", "XLF"))

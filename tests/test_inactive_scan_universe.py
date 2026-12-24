import unittest
from unittest.mock import patch

import scanner


class InactiveScanUniverseTests(unittest.TestCase):
    def test_suspended_merger_symbols_not_in_fixed_or_discovered_universe(self):
        for symbol in ("AES", "CFLT"):
            self.assertNotIn(symbol, scanner.TICKERS)
            self.assertIn(symbol, scanner.INACTIVE_SCAN_TICKERS)
        discovered = ["CFLT", "AAPL", "AES", "TESTA", "CFLT", "TESTB", "TESTA"]
        expected = list(dict.fromkeys([*scanner.TICKERS, *scanner.CORE_TICKERS, "TESTA", "TESTB"]))
        self.assertEqual(scanner.scan_universe(discovered), expected)

    def test_filter_guards_all_sources_and_preserves_order(self):
        with (
            patch.object(scanner, "TICKERS", ["TESTA", "CFLT", "TESTB", "AES", "TESTA"]),
            patch.object(scanner, "CORE_TICKERS", ("TESTB", "CFLT", "TESTC")),
        ):
            self.assertEqual(scanner.scan_universe(["TESTD", "AES", "CFLT", "TESTC"]),
                             ["TESTA", "TESTB", "TESTC", "TESTD"])

    def test_main_uses_filter_before_any_price_fetch(self):
        # Stop at the scanner's thread pool: no live requests or files are written.
        with (
            patch.object(scanner, "session_info", return_value={}),
            patch.object(scanner, "discover_tickers", return_value=(["CFLT", "AES", "TESTA"], {})),
            patch.object(scanner, "ThreadPoolExecutor") as executor,
        ):
            pool = executor.return_value.__enter__.return_value
            pool.map.side_effect = RuntimeError("stop at price-fetch boundary")
            with self.assertRaisesRegex(RuntimeError, "stop at price-fetch boundary"):
                scanner.main()
            pool.map.assert_called_once_with(scanner.scan_one, scanner.scan_universe(["CFLT", "AES", "TESTA"]))


if __name__ == "__main__":
    unittest.main()

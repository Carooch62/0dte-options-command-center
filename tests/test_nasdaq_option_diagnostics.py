import unittest
from datetime import datetime, timedelta
from unittest.mock import patch

import scanner


class NasdaqOptionDiagnosticsTests(unittest.TestCase):
    def test_routes_etfs_without_expanding_core_scan_priority(self):
        with patch.object(scanner, 'request_json', return_value={'data': None}) as request:
            for ticker in ('XLU', 'XLK', 'XLY', 'SPY', 'AAPL'):
                with self.subTest(ticker=ticker):
                    scanner.options(ticker)
                    self.assertEqual(request.call_args.kwargs['params']['assetclass'],
                                     'stocks' if ticker == 'AAPL' else 'etf')
        self.assertEqual(scanner.CORE_TICKERS, ('SPY', 'QQQ', 'IWM', 'SMH', 'GLD', 'XLF'))

    def test_failures_keep_existing_status_and_use_safe_diagnostics(self):
        cases = (
            ({'data': None, 'status': {'rCode': 400, 'bCodeMessage': 'raw'}}, None,
             'EMPTY_PROVIDER_TABLE'),
            ({'data': {'table': {'rows': []}}}, None, 'EMPTY_PROVIDER_TABLE'),
            ({'data': {'table': {'rows': 'raw'}}}, None, 'MALFORMED_PROVIDER_PAYLOAD'),
            ({'data': {'table': {'rows': ['raw']}}}, None, 'CHAIN_PARSE_ERROR'),
            (None, ValueError('raw'), 'MALFORMED_JSON'),
            (None, scanner.requests.exceptions.Timeout('raw'), 'PROVIDER_REQUEST_ERROR'),
        )
        for payload, error, reason in cases:
            with self.subTest(reason=reason):
                with patch.object(scanner, 'request_json', return_value=payload, side_effect=error):
                    result = scanner.options('XLU')
                self.assertEqual(result['status'], 'SOURCE_FAILURE')
                diag = result['provider_diagnostics'][-1]
                self.assertEqual(diag['reason'], reason)
                self.assertEqual(diag['assetclass'], 'etf')
                self.assertNotIn('raw', str(diag).replace('raw_rows', ''))
                if isinstance(payload, dict) and payload.get('status'):
                    self.assertEqual(diag['provider_code'], 400)

    def test_later_only_and_same_day_status_semantics(self):
        today = datetime(2026, 12, 3, 10, tzinfo=scanner.ET)
        base = {'strike': '100', 'c_Bid': '0.20', 'c_Ask': '0.25'}
        for days, status, reason in (
            (1, 'EMPTY_UNVERIFIED', 'LATER_EXPIRY_ONLY'),
            (0, 'SUCCESS', 'SAME_DAY_ROWS_RETAINED'),
            (32, 'EMPTY_UNVERIFIED', 'NO_RETAINED_CONTRACTS'),
        ):
            with self.subTest(days=days):
                row = {**base, 'expiryDate': (today.date() + timedelta(days=days)).isoformat()}
                with patch.object(scanner, 'datetime', wraps=datetime) as clock:
                    clock.now.return_value = today
                    with patch.object(scanner, 'request_json',
                                      return_value={'data': {'table': {'rows': [row]}}}):
                        result = scanner.options('XLK')
                self.assertEqual(result['status'], status)
                diag = result['provider_diagnostics'][-1]
                self.assertEqual(diag['reason'], reason)
                self.assertEqual(diag['raw_rows'], 1)
                self.assertEqual(diag['same_day_contracts'], int(days == 0))
                self.assertEqual(diag['later_contracts'], int(days == 1))
                if result['contracts']:
                    self.assertFalse(result['contracts'][0]['greeks_verified'])

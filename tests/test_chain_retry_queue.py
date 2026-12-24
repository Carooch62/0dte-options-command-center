"""Synthetic transport cases only. No market data or credentials are used."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

import requests
import scanner
from bounded_chains import worker


class ChainQueueTests(unittest.TestCase):
    def test_initial_timeout_returns_to_queue_and_preserves_attempt_budget(self):
        for kind in (requests.exceptions.ConnectTimeout, requests.exceptions.ReadTimeout):
            with self.subTest(kind=kind):
                session = Mock()
                session.get.side_effect = kind('fixture')
                with patch.object(scanner.HTTP_CLIENT, 'session', session, create=True), patch.object(scanner.time, 'sleep'):
                    first = scanner.options('XLK', defer_first_timeout=True)
                    self.assertEqual(session.get.call_count, 1)
                    self.assertEqual(first['status'], 'SOURCE_FAILURE')
                    self.assertEqual(first['contracts'], [])
                    self.assertTrue(first['retry_deferred'])
                    final = scanner.options('XLK', start_attempt=1)
                    self.assertEqual(session.get.call_count, 3)
                    self.assertFalse(final.get('retry_deferred'))
                    self.assertEqual(final['status'], 'SOURCE_FAILURE')
                    for call in session.get.call_args_list:
                        self.assertEqual(call.kwargs['timeout'], 8)
                        self.assertEqual(call.kwargs['params']['assetclass'], 'etf')

    def test_late_timeout_does_not_reset_the_budget(self):
        session = Mock()
        session.get.side_effect = [ValueError(), requests.exceptions.ReadTimeout(), requests.exceptions.ReadTimeout()]
        with patch.object(scanner.HTTP_CLIENT, 'session', session, create=True), patch.object(scanner.time, 'sleep'):
            result = scanner.options('SPY', defer_first_timeout=True)
        self.assertEqual(session.get.call_count, 3)
        self.assertFalse(result.get('retry_deferred'))
        self.assertEqual(result['status'], 'SOURCE_FAILURE')

    def test_default_stock_requests_and_rate_limits_still_back_off(self):
        for code in [None, 429, 503]:
            with self.subTest(code=code):
                session = Mock()
                response = Mock()
                response.json.return_value = {'ok': True}
                error = requests.exceptions.ReadTimeout() if code is None else requests.HTTPError(response=Mock(status_code=code))
                session.get.side_effect = [error, response]
                with patch.object(scanner.HTTP_CLIENT, 'session', session, create=True), patch.object(scanner.time, 'sleep') as sleep:
                    result = scanner.request_json('https://example.invalid', defer_first_timeout=code is not None)
                self.assertEqual(result, {'ok': True})
                sleep.assert_called_once()

    def test_all_symbols_get_a_turn_before_retry_and_only_timeouts_retry(self):
        with TemporaryDirectory() as path:
            folder = Path(path)
            symbols = ['T'+str(i) for i in range(18)]
            (folder/'tickers.json').write_text(json.dumps(symbols))
            calls, retries = [], []
            def fetch(ticker):
                calls.append(ticker)
                if ticker in ('T0','T3'):
                    return dict(status='SOURCE_FAILURE', contracts=[], retry_deferred=True)
                return dict(status='EMPTY_UNVERIFIED', contracts=[])
            def retry(ticker):
                self.assertCountEqual(calls, symbols)
                retries.append(ticker)
                index = symbols.index(ticker)
                # If killed here, the first failure must still be available.
                self.assertEqual(json.loads((folder/f'{index}.json').read_text())['status'], 'SOURCE_FAILURE')
                return dict(status='SUCCESS', contracts=[{'ticker':ticker}])
            worker(folder, fetch, retry=retry)
            self.assertCountEqual(retries, ['T0','T3'])
            for i,ticker in enumerate(symbols):
                record = json.loads((folder/f'{i}.json').read_text())
                self.assertEqual(record['contracts'], [{'ticker':ticker}] if ticker in retries else [])

    def test_deadline_during_retry_keeps_first_failure_and_other_success(self):
        import sys
        from bounded_chains import collect
        root = str(Path(__file__).resolve().parents[1])
        script = f"""
import sys, time
sys.path.insert(0, {root!r})
from pathlib import Path
from bounded_chains import worker

def first(t):
    if t == 'READY':
        return dict(status='SUCCESS', contracts=[dict(dte=0)])
    return dict(status='SOURCE_FAILURE', errors=['nasdaq_options:ReadTimeout'],
                contracts=[], retry_deferred=True)
def retry(t):
    time.sleep(20)
worker(Path(sys.argv[1]), first, retry=retry)
"""
        rows = [dict(ticker='SLOW'), dict(ticker='READY')]
        counts = collect(rows, lambda row, result: row.update(result),
                         [sys.executable, '-c', script], seconds=1.5)
        self.assertTrue(counts['expired'])
        self.assertEqual(counts['timeouts_without_retry_result'], 1)
        self.assertEqual(counts['completed'], 2)
        self.assertEqual(rows[0]['status'], 'SOURCE_FAILURE')
        self.assertEqual(rows[0]['contracts'], [])
        self.assertNotIn('retry_deferred', rows[0])
        self.assertEqual(rows[1]['contracts'], [{'dte': 0}])

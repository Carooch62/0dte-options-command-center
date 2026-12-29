import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from closing_capture import collect


class ClosingRetryPreservation(unittest.TestCase):
    day = '2026-12-24'
    close = '2026-12-24T18:00:00+00:00'

    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.file = self.root / 'closing-evidence' / (self.day + '.json')
        fixture = patch('closing_capture.session_info', return_value={
            'market_date': self.day, 'open_at': self.day+'T14:30:00+00:00',
            'close_at': self.close})
        fixture.start()
        self.addCleanup(fixture.stop)
        self.packet()

    def packet(self, scan='test-original', tickers=('A', 'B', 'C')):
        (self.root / 'market-dashboard.json').write_text(json.dumps({
            'scan_id': scan, 'generated_at': self.day+'T17:00:00+00:00',
            'candidates': [{'ticker': ticker} for ticker in tickers]}))

    def attempt(self, minute, final, changed=None):
        def scan(ticker, _):
            return {'ticker': ticker, 'price': 2 if ticker == changed else 1,
                    'price_source': 'fixture',
                    'bar_end': self.close if ticker in final else self.day+'T17:50:00+00:00'}
        now = datetime.fromisoformat(self.day+f'T18:{minute}:00+00:00')
        return collect(self.root, now=now, scan=scan, market_date=self.day)

    def test_initial_partial_then_fewer_and_duplicate(self):
        self.assertEqual(self.attempt('20', 'AB')['final_bars'], 2)
        original = self.file.read_bytes()
        self.assertEqual(self.attempt('35', 'A')['status'], 'RETRY_REJECTED')
        self.assertEqual(self.file.read_bytes(), original)
        receipt, = self.file.parent.glob(self.day+'-*.json')
        self.assertEqual(json.loads(receipt.read_text())['observation']['final_bars'], 1)
        self.assertEqual(self.attempt('36', 'ABC')['status'], 'ALREADY_ATTEMPTED')

    def test_equal_disjoint_final_rows_rejected(self):
        self.attempt('20', 'A')
        original = self.file.read_bytes()
        self.assertEqual(self.attempt('35', 'B')['status'], 'RETRY_REJECTED')
        self.assertEqual(self.file.read_bytes(), original)

    def test_improvement_keeps_original_and_complete_is_immutable(self):
        self.attempt('20', 'A')
        original = self.file.read_bytes()
        self.assertEqual(self.attempt('35', 'ABC')['status'], 'FINAL_BARS_CAPTURED')
        saved, = self.file.parent.glob(self.day+'-*.json')
        self.assertEqual(json.loads(saved.read_bytes()), json.loads(original))
        complete = self.file.read_bytes()
        self.assertEqual(self.attempt('50', '')['status'], 'ALREADY_CAPTURED')
        self.assertEqual(self.file.read_bytes(), complete)

    def test_improvement_cannot_revise_a_verified_row(self):
        self.attempt('20', 'A')
        original = self.file.read_bytes()
        self.assertEqual(self.attempt('35', 'ABC', changed='A')['reason'], 'VERIFIED_FINAL_ROW_CHANGED')
        self.assertEqual(self.file.read_bytes(), original)

    def test_source_and_cohort_mismatch_rejected(self):
        self.attempt('20', 'A')
        original = self.file.read_bytes()
        self.packet(scan='test-different')
        self.assertEqual(self.attempt('35', 'ABC')['reason'], 'ORIGINAL_SOURCE_OR_COHORT_UNAVAILABLE')
        self.packet(tickers=('A','B','D'))
        self.assertEqual(self.attempt('50', 'ABD')['reason'], 'ORIGINAL_SOURCE_OR_COHORT_UNAVAILABLE')
        self.assertEqual(self.file.read_bytes(), original)

    def test_wrong_saved_session_rejected(self):
        self.attempt('20', 'A')
        payload = json.loads(self.file.read_bytes())
        payload['session_close_at'] = self.day+'T17:50:00+00:00'
        self.file.write_text(json.dumps(payload))
        original = self.file.read_bytes()
        self.assertEqual(self.attempt('35', 'ABC')['reason'], 'SESSION_OR_COHORT_MISMATCH')
        self.assertEqual(self.file.read_bytes(), original)

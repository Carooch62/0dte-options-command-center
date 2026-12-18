import json
import unittest
from datetime import datetime
from unittest.mock import MagicMock, PropertyMock
import requests
from phase_probe import ET, probe

class ProbeTests(unittest.TestCase):
    def test_timeout_before_headers(self):
        session = MagicMock()
        session.get.side_effect = requests.ReadTimeout()
        r = probe(session, 'SPY')
        self.assertEqual((r['stage'], r['http_status'], r['usable']),
                         ('before_headers', None, False))
        session.get.assert_called_once()

    def test_failure_reading_body_after_headers(self):
        session = MagicMock()
        reply = session.get.return_value.__enter__.return_value
        reply.status_code = 200
        type(reply).content = PropertyMock(side_effect=requests.ConnectionError())
        r = probe(session, 'SPY')
        self.assertEqual((r['stage'], r['http_status'], r['usable']),
                         ('body_read', 200, False))

    def test_success_counts_only(self):
        session = MagicMock()
        reply = session.get.return_value.__enter__.return_value
        reply.status_code = 200
        row = {'expiryDate': datetime.now(ET).date().isoformat(),
               'strike': '100', 'c_Bid': '.24', 'c_Ask': '.25'}
        reply.content = json.dumps({'data': {'table': {'rows': [row]}}}).encode()
        r = probe(session, 'AAPL')
        self.assertEqual((r['stage'], r['parsed'], r['two_sided_0_7'], r['usable']),
                         ('complete', 1, 1, True))
        self.assertNotIn('bid', r)

if __name__ == '__main__':
    unittest.main()

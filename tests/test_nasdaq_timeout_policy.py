import unittest
from unittest.mock import Mock,patch

import requests
import scanner


class NasdaqTimeoutPolicy(unittest.TestCase):
    def test_bounded_experiment_releases_worker_after_first_timeout(self):
        for kind in (requests.exceptions.ReadTimeout, requests.exceptions.ConnectTimeout):
            with self.subTest(kind=kind):
                session=Mock()
                session.get.side_effect=kind('fixture')
                with patch.dict('os.environ',{'ISOLATED_NASDAQ_STOP_AFTER_TIMEOUT':'true'}), patch.object(scanner.HTTP_CLIENT,'session',session,create=True), patch.object(scanner.time,'sleep') as sleep:
                    result=scanner.options('SPY')
                self.assertEqual(session.get.call_count,1)
                self.assertEqual(session.get.call_args.kwargs['timeout'],8)
                sleep.assert_not_called()
                self.assertEqual(result['status'],'SOURCE_FAILURE')
                self.assertEqual(result['provider_diagnostics'][-1]['timeout_retry_policy'],'NO_RETRY_AFTER_TIMEOUT')
                self.assertEqual(result['contracts'],[])

    def test_default_can_recover_after_transient_timeout(self):
        session=Mock()
        answer=Mock()
        answer.json.return_value={'data':{'table':{'rows':[{'strike':1}]}}}
        session.get.side_effect=[requests.exceptions.ReadTimeout('fixture'),answer]
        with patch.object(scanner.HTTP_CLIENT,'session',session,create=True), patch.object(scanner.time,'sleep') as sleep:
            result=scanner.request_json('https://example.test')
        self.assertEqual(session.get.call_count,2)
        sleep.assert_called_once()
        self.assertEqual(result,answer.json.return_value)

    def test_experiment_does_not_change_other_retryable_errors(self):
        session=Mock()
        answer=Mock()
        answer.json.return_value={'ok':True}
        session.get.side_effect=[requests.exceptions.ConnectionError('fixture'),answer]
        with patch.object(scanner.HTTP_CLIENT,'session',session,create=True), patch.object(scanner.time,'sleep') as sleep:
            result=scanner.request_json('https://example.test',stop_after_timeout=True)
        self.assertEqual(result,{'ok':True})
        self.assertEqual(session.get.call_count,2)
        sleep.assert_called_once()

import os, unittest
from datetime import date
from unittest.mock import patch
from compare import compare_exact, normalize, quote, run, ts

class ComparisonTests(unittest.TestCase):
    expiry=date(2026,12,18)
    occ='SPY261218C00650000'
    reference_quote='2026-12-18T16:30:00Z'

    def test_matches_exact_expiry_and_two_sided(self):
        packet={'snapshots':{self.occ:{'latestQuote':{'bp':.25,'ap':.29,'t':self.reference_quote}},
                            'SPY261219C00650000':{}, 'AAPL261218C00650000':{}}}
        result=normalize('alpaca_indicative',packet,'SPY',self.expiry)
        self.assertEqual(set(result),{self.occ})
        self.assertEqual(result[self.occ][:2],(.25,.29))

    def test_tradier_distinct_bid_ask_times(self):
        packet={'options':{'option':{'symbol':self.occ,'bid':.27,'ask':.30,
                                      'bid_date':1797611397,'ask_date':1797611400}}}
        values=normalize('tradier_sandbox',packet,'SPY',self.expiry)
        self.assertEqual(values[self.occ][:2],(.27,.30))
        self.assertEqual((values[self.occ][3]-values[self.occ][2]).total_seconds(),3)

    def test_timestamp_skew_cannot_count_as_price_error(self):
        current=quote(.25,.29,self.reference_quote,self.reference_quote)
        old=quote(.22,.31,'2026-12-18T16:15:00Z','2026-12-18T16:15:00Z')
        self.assertEqual(compare_exact({self.occ:old},{self.occ:current})['paired'],0)
        self.assertEqual(compare_exact({self.occ:current},{self.occ:current})['median_ask_error'],0)

    def test_bad_prices_not_two_sided(self):
        self.assertIsNone(quote(float('nan'), .20, None, None))
        self.assertIsNone(quote(.30, .20, None, None))
        self.assertEqual(ts(1797611400000),ts(1797611400))

    def test_both_provider_calls_use_non_live_sources_and_record_accuracy(self):
        t=self.reference_quote
        ref={self.occ:quote(.25,.29,t,t)}
        alpaca={'snapshots':{self.occ:{'latestQuote':{'bp':.25,'ap':.29,'t':t}}}}
        tradier={'options':{'option':[{'symbol':self.occ,'bid':.25,'ask':.29,'bid_date':t,'ask_date':t}]}}
        with patch.dict(os.environ,{'APCA_API_KEY_ID':'fixture','APCA_API_SECRET_KEY':'fixture',
                                   'TRADIER_SANDBOX_TOKEN':'fixture'}, clear=True):
            for source, payload in (('alpaca_indicative',alpaca), ('tradier_sandbox',tradier)):
                with patch('compare.read',return_value=payload) as request:
                    result=run(source,'SPY',self.expiry,ref)
                    self.assertEqual(result['accuracy']['paired'],1)
                    self.assertFalse(result['provider_data_is_verified_live'])
                    self.assertEqual(result['status'],'ok')
                    url, params, _ = request.call_args.args
                    self.assertTrue(params.get('feed')=='indicative' or 'sandbox.tradier.com' in url)

    def test_missing_credentials_not_scored(self):
        with patch.dict(os.environ,{},clear=True), patch('compare.read') as read:
            for provider in ('alpaca_indicative','tradier_sandbox'):
                self.assertEqual(run(provider,'SPY',self.expiry)['status'],'missing_test_credentials')
            read.assert_not_called()

if __name__=='__main__':
    unittest.main()

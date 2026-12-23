import unittest
from datetime import date
from decimal import Decimal
from unittest.mock import Mock
from discovery import discover

class DiscoveryTests(unittest.TestCase):
    date0=date(2026,12,18)

    def test_strips_unverified_data_and_filters_exact_identity(self):
        read=Mock(return_value={'snapshots':{
            'SPY261218C00650000':{'latestQuote':{'bp':.10,'ap':.11},'greeks':{'delta':.40}},
            'SPY261218P00650000':{},'AAPL261218C00650000':{},'SPY261225C00650000':{}}})
        d=discover('SPY',self.date0,self.date0,'call',20,read)
        self.assertTrue(d['research_only'])
        self.assertEqual(len(d['contracts']),1)
        self.assertEqual(set(d['contracts'][0]),{'occ_symbol','ticker','expiry','side','strike'})
        self.assertEqual(d['quote_verification'],'robinhood_on_demand_required')
        read.assert_called_once_with(None)

    def test_pagination_deduplicates_and_marks_cap(self):
        read=Mock(side_effect=[{'snapshots':{'SPY261218C00650000':{}},'next_page_token':'next'},
              {'snapshots':{'SPY261218C00650000':{},'SPY261218C00660000':{}}}])
        d=discover('SPY',self.date0,self.date0,'call',1,read)
        self.assertEqual(d['identified'],2)
        self.assertFalse(d['complete'])
        self.assertEqual(len(d['contracts']),1)

    def test_sample_is_identity_only(self):
        read=lambda _: {'snapshots':{'SPY261218C00640000':{},'SPY261218C00651000':{}}}
        result=discover('SPY',self.date0,self.date0,'call',1,read,Decimal('650'))
        self.assertEqual(result['contracts'][0]['occ_symbol'],'SPY261218C00651000')
        self.assertNotIn('rank',result['contracts'][0])

    def test_empty_is_distinct_from_invalid_schema(self):
        self.assertEqual(discover('SPY',self.date0,self.date0,'call',20,lambda _: {'snapshots':{}})['identified'],0)
        with self.assertRaises(ValueError):
            discover('SPY',self.date0,self.date0,'call',20,lambda _: {'error':'unavailable'})

    def filtered(self, fetch):
        return discover('FIX', self.date0, self.date0, 'put', 20, fetch,
                        Decimal('10'), near_fraction=Decimal('.03'))

    def test_empty_explains_only_the_observed_filter_stage(self):
        for symbol, reason in [
            (None, 'NO_SNAPSHOTS_RETURNED'),
            ('FIX261225P00010000', 'NO_VALID_IDENTITY_IN_WINDOW'),
            ('FIX261218C00010000', 'NO_VALID_IDENTITY_IN_WINDOW'),
            ('bad', 'NO_VALID_IDENTITY_IN_WINDOW'),
            ('FIX261218P00010301', 'OUTSIDE_STRIKE_BAND'),
            ('FIX261218P00009699', 'OUTSIDE_STRIKE_BAND'),
        ]:
            with self.subTest(symbol=symbol):
                snapshots = {symbol: {'sensitive':'ignore'}} if symbol else {}
                x = self.filtered(lambda _: {'snapshots': snapshots})
                self.assertEqual(x['empty_reason'], reason)
                self.assertTrue(x['complete'])
                self.assertEqual(x['contracts'], [])
                self.assertEqual(x['identified'], 0)
                self.assertNotIn('sensitive', str(x))
                if symbol:
                    self.assertNotIn(symbol, str(x))

    def test_later_page_and_inclusive_edges(self):
        fetch = Mock(side_effect=[
            {'snapshots': {'FIX261218P00009000':{}}, 'next_page_token':'b'},
            {'snapshots': {'FIX261218P00009700':{}, 'FIX261218P00010300':{}}}])
        x = self.filtered(fetch)
        self.assertEqual(x['identified'], 2)
        self.assertNotIn('empty_reason', x)
        self.assertEqual(fetch.call_count, 2)

    def test_limit_does_not_claim_empty_coverage(self):
        fetch = Mock(side_effect=[{'snapshots':{},'next_page_token':str(i)} for i in range(4)])
        x = self.filtered(fetch)
        self.assertFalse(x['complete'])
        self.assertEqual(x['empty_reason'], 'INCOMPLETE_PAGES')

    def test_bad_token_is_a_failure(self):
        for token in [False, 0, [], {}, '  ']:
            with self.subTest(token=token), self.assertRaises(ValueError):
                self.filtered(lambda _: {'snapshots':{},'next_page_token':token})

if __name__=='__main__':
    unittest.main()

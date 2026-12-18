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

if __name__=='__main__':
    unittest.main()

import unittest
from datetime import datetime, timezone
from schema_normalizer import normalize

NOW=datetime(2026,12,1,15,5,tzinfo=timezone.utc)

def check(published,retrieved):
    return normalize({'market_session':'OPEN','candidates':[{
        'ticker':'TEST','direction':'UP','bar_end':'2026-12-01T15:00:00Z',
        'news_items':[{'title':'TEST wins contract','age_hours':1,'source':'Yahoo Finance search',
                       'url':'https://example.com/story','published_at':published,'retrieved_at':retrieved}]
    }]},NOW)['candidates'][0]['catalyst_evidence']

class CatalystEvidenceTests(unittest.TestCase):
    def test_point_in_time_headline_is_still_not_directional_validation(self):
        e=check('2026-12-01T14:50:00Z','2026-12-01T15:01:00Z')
        self.assertEqual(e['evidence'][0]['chronology'],'PUBLISHED_BEFORE_BAR_RETRIEVED_BY_SCAN')
        self.assertEqual(e['evidence'][0]['known_at_bar'],'UNVERIFIED')
        self.assertEqual(e['direction_status'],'UNVERIFIED')
        self.assertEqual(e['primary_event_status'],'UNVERIFIED')
        self.assertEqual(e['eligibility_effect'],'NONE')

    def test_after_bar_future_missing_and_naive_timestamps_do_not_backfill(self):
        for published,retrieved in [
            ('2026-12-01T15:01:00Z','2026-12-01T15:02:00Z'),
            ('2026-12-01T14:50:00Z','2026-12-01T15:06:00Z'),
            ('2026-12-01T14:50:00Z',None),
            ('2026-12-01T14:50:00','2026-12-01T15:01:00Z'),
            ('2026-12-01T14:50:00Z','2026-12-01T14:49:00Z')]:
            with self.subTest(published=published,retrieved=retrieved):
                self.assertEqual(check(published,retrieved)['evidence'][0]['chronology'],'UNVERIFIED')

    def test_retrieval_before_bar_is_required_for_bar_knowledge(self):
        e=check('2026-12-01T14:50:00Z','2026-12-01T14:55:00Z')
        self.assertEqual(e['evidence'][0]['known_at_bar'],'VERIFIED')
        self.assertEqual(e['direction_status'],'UNVERIFIED')

if __name__=='__main__':unittest.main()

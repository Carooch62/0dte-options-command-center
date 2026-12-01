"""Chronological stock-only shadow validation, never trade acceptance."""
import unittest
from pattern_validation import build_report


def snapshot(at, rows, session='OPEN'):
    return {'generated_at':at,'market_date':'2026-12-01','market_session':session,
            'candidate_state':rows}


def stock(ticker, price, bar, direction='UP', state='WATCH', structure=True, qualified=True):
    return {'ticker':ticker,'price':price,'bar_end':bar,'direction':direction,
            'execution_state':state,'setup_qualified':qualified,
            'pattern_research':{'status':'READY','directional_structure':structure}}


class PatternValidationTests(unittest.TestCase):
    def test_original_flag_and_later_stock_price_are_kept_separate(self):
        entry=snapshot('2026-12-01T15:00:30Z',[
            stock('AAA',10,'2026-12-01T15:00:00Z'),
            stock('BBB',20,'2026-12-01T15:00:00Z','DOWN','TRIGGERED',False)])
        five=snapshot('2026-12-01T15:05:30Z',[
            stock('AAA',10.1,'2026-12-01T15:05:00Z',structure=False,qualified=False),
            stock('BBB',19.8,'2026-12-01T15:05:00Z','DOWN','PASS',True,False)])
        ten=snapshot('2026-12-01T15:10:30Z',[
            stock('AAA',9.9,'2026-12-01T15:10:00Z',qualified=False),
            stock('BBB',20.2,'2026-12-01T15:10:00Z','DOWN',qualified=False)])
        report=build_report([ten,entry,five,entry])
        self.assertEqual(report['deduplicated_setup_events'],2)
        self.assertEqual(report['cohorts']['WATCH_OR_OTHER/OBSERVED']['horizons']['5'],
                         {'observed':1,'favorable':1,'unfavorable':0,'flat':0})
        self.assertEqual(report['cohorts']['TRIGGERED/NOT_OBSERVED']['horizons']['10']['unfavorable'],1)
        self.assertEqual(report['cohorts']['WATCH_OR_OTHER/OBSERVED']['horizons']['15']['observed'],0)
        self.assertEqual(report['eligibility_effect'],'NONE')
        self.assertEqual(report['catalyst_direction_status'],'UNVERIFIED')

    def test_off_hours_stale_bars_and_out_of_window_followups_are_withheld(self):
        entry=snapshot('2026-12-01T15:00:30Z',[stock('AAA',10,'2026-12-01T15:00:00Z')])
        late=snapshot('2026-12-01T15:20:30Z',[stock('AAA',12,'2026-12-01T15:20:00Z',qualified=False)])
        stale=snapshot('2026-12-01T15:05:30Z',[stock('AAA',11,'2026-12-01T14:55:00Z',qualified=False)])
        off=snapshot('2026-12-01T15:05:30Z',[stock('AAA',11,'2026-12-01T15:05:00Z',qualified=False)],'AFTER HOURS')
        report=build_report([entry,late,stale,off])
        self.assertEqual(report['source_scan_count'],3)
        self.assertEqual(report['cohorts']['WATCH_OR_OTHER/OBSERVED']['horizons']['5']['observed'],0)
        self.assertEqual(build_report([snapshot('2026-12-01T22:00:00Z',[stock('AAA',10,'2026-12-01T22:00:00Z')])])['deduplicated_setup_events'],0)

    def test_no_price_or_invalid_pattern_is_a_missing_observation(self):
        entry=snapshot('2026-12-01T15:00:30Z',[stock('AAA',10,'2026-12-01T15:00:00Z',structure=None)])
        missing=snapshot('2026-12-01T15:05:30Z',[stock('AAA',0,'2026-12-01T15:05:00Z',qualified=False)])
        report=build_report([entry,missing])
        self.assertEqual(report['cohorts']['WATCH_OR_OTHER/UNKNOWN']['horizons']['5']['observed'],0)
        self.assertEqual(report['pattern_status'],'SHADOW_HYPOTHESIS_NOT_VALIDATED')


if __name__ == '__main__':unittest.main()

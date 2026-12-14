import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from news_research import select_news

class NewsPriorityTest(unittest.TestCase):
    def test_same_budget_with_fresh_crossing_only_and_production_parity(self):
        now = datetime(2026, 12, 14, 16, 36, tzinfo=timezone.utc)
        stock = dict(ticker='CROSS', price=101, direction='UP', move_5m=.35, recent_move=.5,
                     volume_ratio=1.6, volume_acceleration=1.3, bar_complete=True,
                     bar_end=(now-timedelta(minutes=1)).isoformat())
        rows = [dict(ticker=f'T{i}') for i in range(55)] + [stock]
        old = dict(ticker='CROSS',price=99,trigger_price=100,direction='UP',move_5m=.1,volume_acceleration=1,
                   bar_end=(now-timedelta(minutes=6)).isoformat())
        with TemporaryDirectory() as folder:
            history=Path(folder)/'scan-history.json'
            def save(minutes):
                history.write_text(json.dumps([{'generated_at':(now-timedelta(minutes=minutes)).isoformat(),'candidate_state':[old]}]))
            def select(xs=rows,session='OPEN'):
                return select_news(xs, now, folder, test_priority=True, session=session)
            save(5)
            original,report=select_news(rows,now,folder)
            self.assertEqual(original,rows[:50])
            self.assertEqual(report['policy'],'production-top50')
            chosen,report=select()
            self.assertEqual([r['ticker'] for r in chosen],['CROSS']+[r['ticker'] for r in rows[:49]])
            self.assertEqual(report['priority_selected'],['CROSS'])
            self.assertEqual(len(chosen),50)
            for xs, session in [(rows,'CLOSED'), (rows[:-1]+[dict(stock, bar_complete=False)],'OPEN'),
                                (rows[:-1]+[dict(stock, price=99)],'OPEN'),
                                (rows[:-1]+[dict(stock, bar_end=old['bar_end'])],'OPEN')]:
                self.assertEqual(select(xs,session)[0], rows[:50])
            save(16)
            self.assertEqual(select()[0], rows[:50])

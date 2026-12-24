import json
import unittest
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import shadow_qualification as sh


class Comparison(unittest.TestCase):
    def setUp(self):
        self.t = sh.instant('2026-12-24T17:30:00Z')
        self.at = lambda minutes: (self.t + timedelta(minutes=minutes)).isoformat()
        self.checks = dict(current_session_data=True, direction_confirmed=True, momentum_confirmed=True,
                           acceleration_confirmed=True, catalyst_confirmed=False)
        self.row = dict(ticker='DEMO', bar_complete=True, trigger_crossed=True, bar_end=self.at(0),
                        execution_state='TRIGGERED', direction='DOWN', setup_qualified=False,
                        qualification_reasons=['Company-specific catalyst not confirmed'],
                        qualification_checks=self.checks)
        self.scan = dict(scan_id='test-123', generated_at=self.at(1), dashboard_generated_at=self.at(2),
                         market_session='OPEN', session_open_at=self.at(-180), session_close_at=self.at(30),
                         candidates=[self.row])
        self.event = dict(ticker='DEMO', direction='DOWN', primary_verified=True, direction_verified=True,
                          exposure='Verified supply interruption', kind='sector', primary_url='https://example.org/notice',
                          published_at=self.at(-10), received_at=self.at(-7), reviewed_at=self.at(-1), expires_at=self.at(30))
        self.bars = [dict(begins_at=self.at(i*5), close_price=str(100-i), volume=10, session='reg') for i in range(5)]
        self.history = [dict(symbol='DEMO', bars=self.bars, bounds='regular', interval='5minute')]

    def freeze(self, events=()):
        return sh.freeze(self.scan, sh.instant(self.at(2)), events)

    def test_one_baseline_across_extensions(self):
        self.checks.update(catalyst_confirmed=True, acceleration_confirmed=False)
        self.row.update(setup_qualified=True, qualification_reasons=[])
        scores = sh.score(self.freeze([self.event]), self.at(3), self.history)
        report = sh.summarize(scores)
        for name in ['strict', 'strict_or_momentum', 'strict_or_event']:
            self.assertEqual(report[name]['selected'], 1)
        self.assertEqual(report['momentum_extra']['selected'], 0)
        self.assertIsNone(report['event_extra'][5]['mean_bps'])
        with self.assertRaises(ValueError):
            sh.summarize(scores + scores)

    def test_only_the_missing_catalyst_can_be_waived(self):
        self.assertTrue(self.freeze()['entries'][0]['momentum_extra'])
        self.checks['momentum_confirmed'] = False
        self.assertFalse(self.freeze()['entries'][0]['momentum_extra'])
        self.assertTrue(self.freeze([self.event])['entries'][0]['event_extra'])
        self.row['qualification_reasons'].append('Other failure')
        self.assertFalse(self.freeze([self.event])['entries'])

    def test_event_requires_independent_timely_directional_evidence(self):
        for changes in [dict(ticker='OTHER'), dict(direction='UP'), dict(kind='company'),
                        dict(primary_verified=False), dict(direction_verified=False), dict(exposure=''),
                        dict(primary_url=''), dict(received_at=self.at(2)), dict(reviewed_at=self.at(2)),
                        dict(expires_at=self.at(1)), dict(reviewed_at='2026-12-24T12:30:00')]:
            self.assertFalse(self.freeze([{**self.event, **changes}])['entries'][0]['event_extra'])
        both = self.freeze([self.event, self.event])
        self.assertEqual(len(both['entries'][0]['event_proofs']), 1)
        self.assertEqual(len(sh.score(both, self.at(3), self.history)), 1)
        self.assertNotIn('example.org', json.dumps(both))

    def test_rejects_non_test_stale_and_ambiguous_scans(self):
        with self.assertRaises(ValueError):
            sh.freeze(self.scan, sh.instant(self.at(10)))
        self.scan['scan_id'] = 'main-123'
        with self.assertRaises(ValueError):
            self.freeze()
        self.scan['scan_id'] = 'test-123'
        self.scan['candidates'].append(self.row)
        with self.assertRaises(ValueError):
            self.freeze()

    def test_missing_crossing_and_incomplete_bars(self):
        for patch_row in [dict(trigger_crossed=False), dict(bar_complete=False), dict(execution_state='WATCH'),
                          dict(bar_end=self.at(-10)), dict(bar_end=self.at(5))]:
            self.scan['candidates'] = [{**self.row, **patch_row}]
            self.assertEqual(self.freeze()['entries'], [])

    def test_delayed_publication_and_early_close(self):
        item = self.freeze()
        with self.assertRaises(ValueError):
            sh.score(item, self.at(1), self.history)
        row = sh.score(item, self.at(5), self.history)[0]
        self.assertEqual(row['entry_end'], self.at(10))
        self.assertAlmostEqual(row['directional_bps'][5], 10000/99)
        self.assertEqual(sh.score(item, self.at(9), self.history)[0]['directional_bps'][5], 'STALE_PUBLICATION')
        self.scan['session_close_at'] = self.at(10)
        out = sh.score(self.freeze(), self.at(3), self.history)[0]['directional_bps']
        self.assertAlmostEqual(out[5], 100)
        self.assertEqual(out[10], 'OUTSIDE_SESSION')

    def test_no_interpolation_and_no_substitution(self):
        self.bars[1]['interpolated'] = True
        self.bars[2]['volume'] = 0
        result = sh.score(self.freeze(), self.at(3), self.history)
        report = sh.summarize(result)['momentum_extra']
        self.assertEqual(report[5]['observed'], 0)
        self.assertEqual(report[10]['missing'], 1)
        self.assertEqual(report[15]['favorable'], 1)
        self.bars.append(self.bars[0])
        with self.assertRaises(ValueError):
            sh.score(self.freeze(), self.at(3), self.history)

    def test_idempotent_freeze_and_late_evidence(self):
        with TemporaryDirectory() as folder, patch.object(sh, 'datetime', wraps=sh.datetime) as clock:
            clock.now.return_value = sh.instant(self.at(2))
            path = Path(folder) / 'shadow-qualification.json'
            sh.record(folder, self.scan)
            before = path.read_bytes()
            (Path(folder) / 'shadow-event-reviews.json').write_text(json.dumps([self.event]))
            sh.record(folder, self.scan)
            self.assertEqual(path.read_bytes(), before)
            self.row['direction'] = 'UP'
            with self.assertRaises(ValueError):
                sh.record(folder, self.scan)
            self.assertEqual(path.read_bytes(), before)

    def test_require_publication_for_each_scan_even_with_no_selection(self):
        a = self.freeze()
        self.scan.update(scan_id='test-124', candidates=[])
        b = self.freeze()
        times = {'test-123': self.at(3), 'test-124': self.at(4)}
        result = sh.replay([a, b], times, self.history)
        self.assertEqual(result['scans'], 2)
        self.assertEqual(result['event_review_candidates'], 1)
        with self.assertRaises(ValueError):
            sh.replay([a, b], {'test-123': self.at(3)}, self.history)
        with self.assertRaises(ValueError):
            sh.replay([b, b], times, self.history)

class HoldingWindows(unittest.TestCase):
    @staticmethod
    def row(number, values):
        return dict(scan_id='test-' + str(number), ticker='DEMO', strict=False,
                    momentum_extra=True, event_extra=False, directional_bps=dict(zip(sh.WINDOWS, values)))

    def test_same_rows_at_all_exits_and_equal_prices_stay_ties(self):
        rows = [self.row(1, (10, 5, 11)), self.row(2, (-5, -10, -5)),
                self.row(3, (200, 210, 'OUTSIDE_SESSION')), self.row(4, (1, 'MISSING_BAR', -1))]
        group = sh.summarize(rows)['momentum_extra']
        self.assertEqual(group[5]['observed'], 4)
        self.assertEqual(group['matched']['observed'], 2)
        self.assertEqual(group['matched']['excluded'], 2)
        self.assertEqual(group['matched']['windows'][5]['positive'], 1)
        self.assertEqual(group['matched']['windows'][5]['mean_bps'], 2.5)
        self.assertEqual(group['matched']['pairs']['5_vs_10']['earlier_higher'], 2)
        self.assertEqual(group['matched']['pairs']['5_vs_15'],
                         dict(earlier_higher=0, later_higher=1, tied=1,
                              mean_difference_bps=-0.5, median_difference_bps=-0.5))
        self.assertEqual(group['matched']['pairs']['10_vs_15']['later_higher'], 2)

    def test_incomplete_groups_have_no_estimated_advantage(self):
        group = sh.summarize([self.row(1, (12, 10, 'STALE_PUBLICATION'))])
        for key in ('strict', 'momentum_extra'):
            matched = group[key]['matched']
            self.assertEqual(matched['observed'], 0)
            self.assertIsNone(matched['windows'][5]['mean_bps'])
            self.assertIsNone(matched['pairs']['5_vs_15']['mean_difference_bps'])

from pathlib import Path
import subprocess
import sys
import time
import unittest

from bounded_chains import collect

PYTHONPATH=str(Path(__file__).resolve().parents[1])

def fixture(body):
    return [sys.executable,'-c',f"import sys; sys.path.insert(0,{PYTHONPATH!r}); from bounded_chains import worker; from pathlib import Path; import time\n"+body+"\nworker(Path(sys.argv[1]),fetch)"]

def enrich(row,result):
    row.update(chain_attempted=True,chain_status=result['status'],options=result['contracts'])

def rows(tickers):
    return [dict(ticker=t,chain_attempted=False,chain_status='NOT_SCANNED',options=[]) for t in tickers]

class BoundedChains(unittest.TestCase):
    def test_completed_and_slow_stay_distinct_with_real_kill(self):
        cohort=rows(['QUICK']+['SLOW']*8)
        command=fixture("def fetch(t):\n if t=='SLOW': time.sleep(20)\n return {'status':'SUCCESS','contracts':[{'dte':0}]}")
        start=time.monotonic()
        result=collect(cohort,enrich,command,seconds=1.5)
        self.assertLess(time.monotonic()-start,5)
        self.assertEqual(result,dict(expired=True,limit_seconds=1.5,selected=9,completed=1,interrupted=4,not_started=4))
        self.assertEqual(cohort[0]['options'],[{'dte':0}])
        self.assertEqual(sum(row['chain_status']=='SOURCE_FAILURE' and row['chain_attempted'] for row in cohort),4)
        self.assertEqual(sum(row['chain_status']=='NOT_SCANNED' and not row['chain_attempted'] for row in cohort),4)
        self.assertNotIn('EMPTY_UNVERIFIED',[row['chain_status'] for row in cohort])
        self.assertTrue(all(not row['options'] for row in cohort[1:]))

    def test_normal_status_preserved(self):
        cohort=rows(['GOOD','EMPTY','ERROR'])
        result=collect(cohort,enrich,fixture("def fetch(t): return {'status':{'GOOD':'SUCCESS','EMPTY':'EMPTY_UNVERIFIED','ERROR':'SOURCE_FAILURE'}[t],'contracts':[]}"),seconds=4)
        self.assertFalse(result['expired'])
        self.assertEqual(result['completed'],3)
        self.assertEqual([row['chain_status'] for row in cohort],['SUCCESS','EMPTY_UNVERIFIED','SOURCE_FAILURE'])

    def test_unexpected_exit_does_not_become_degraded_success(self):
        with self.assertRaises(subprocess.CalledProcessError):
            collect(rows(['ONE']),enrich,[sys.executable,'-c','import sys;sys.exit(2)'],seconds=4)

    def test_all_completed_before_deadline_or_failures_do_not_count_as_unstarted(self):
        cohort=rows(['A'])
        with self.assertRaisesRegex(ValueError,'without a selected result'):
            collect(cohort,enrich,[sys.executable,'-c','pass'],seconds=4)
        self.assertEqual(cohort[0]['chain_status'],'NOT_SCANNED')

    def test_pipeline_degrades_even_if_only_unstarted_chains_were_cut(self):
        import json
        import tempfile
        from pipeline import validate

        with tempfile.TemporaryDirectory() as folder:
            stage=Path(folder)
            data=stage/'data'
            data.mkdir()
            deadline={'expired':True,'not_started':4,'completed':1,'interrupted':0}
            files={
                'market.json':{'candidates':[{'chain_attempted':True}],'universe_size':1,'scan_id':'test-unit',
                               'coverage':{'chains_attempted':1,'chain_status_counts':{'SUCCESS':1}},
                               'option_expansion':{'chain_deadline':deadline}},
                'market-dashboard.json':{'schema_version':7,'candidates':[{'execution_state':'PASS'}]},
                'later-expiry-shadow.json':dict(mode='SHADOW_RESEARCH_ONLY',ranking_effect='NONE',
                                               eligibility_effect='NONE',scoring_effect='NONE',alert_effect='NONE'),
                'pattern-validation.json':dict(format='pattern-validation-v1',mode='SHADOW_RESEARCH_ONLY',
                                               ranking_effect='NONE',eligibility_effect='NONE',alert_effect='NONE'),
            }
            for p,payload in files.items():
                (data/p).write_text(json.dumps(payload))
            result=validate(stage)
            self.assertEqual(result['status'],'DEGRADED')
            self.assertEqual(result['option_chain_deadline'],deadline)
            files['market.json']['option_expansion']['chain_deadline']['expired']=False
            (data/'market.json').write_text(json.dumps(files['market.json']))
            self.assertEqual(validate(stage)['status'],'SUCCESS')

    def test_optional_shadow_cannot_restart_provider_queue_after_deadline(self):
        from later_expiry_shadow import rotation_candidates
        candidates=[{'ticker':'ONE','setup_qualified':True,'chain_attempted':False}]
        self.assertEqual(rotation_candidates(candidates,'test-1'),candidates)
        self.assertEqual(rotation_candidates(candidates,'test-1',deadline_expired=True),[])

    def test_opt_in_scan_step_uses_deadline_and_does_not_retry_unstarted_core(self):
        import json
        import os
        import tempfile
        from unittest.mock import patch
        import scanner
        import option_expander
        import core_0dte

        def bounded(cohort, _enrich, _command):
            for row in cohort:
                row['chain_stop_reason']='OPTION_DEADLINE_NOT_STARTED'
            return dict(expired=True,limit_seconds=90,selected=len(cohort),completed=0,
                        interrupted=0,not_started=len(cohort))

        original=Path.cwd()
        with tempfile.TemporaryDirectory() as folder:
            try:
                os.chdir(folder)
                Path('data').mkdir()
                path=Path('data/market.json')
                path.write_text(json.dumps({'candidates':rows(['SPY','EXTRA']),'universe_size':2}))
                with patch.dict(os.environ,{'SCANNER_BOUNDED_OPTION_CHAINS':'true'}), patch.object(option_expander,'collect',side_effect=bounded) as collector, patch.object(scanner,'scan_options') as legacy:
                    option_expander.main()
                    core_0dte.main()
                collector.assert_called_once()
                legacy.assert_called_once_with([])
                result=json.loads(path.read_text())
                self.assertEqual(result['coverage']['chains_attempted'],0)
                self.assertEqual(result['coverage']['chains_deadline_not_started'],2)
                self.assertTrue(result['coverage']['option_chain_deadline_expired'])
                self.assertIn('SPY',result['core_missing'])
            finally:
                os.chdir(original)

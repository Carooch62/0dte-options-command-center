import json, sys, tempfile, unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from isolated_option_route import enabled, defer_market, run_stage, ROUTE
from later_expiry_shadow import build_artifact

def raw():
    return dict(scan_id="test-42", candidates=[dict(ticker="FIX", chain_status="NOT_SCANNED",
        chain_attempted=False, options=[], preferred_contracts=[], usable_contracts=[], zero_dte=False)])

class RouteTest(unittest.TestCase):
    def test_default_only_for_verified_test_request(self):
        self.assertTrue(enabled({"ISOLATED_TEST":"true","SCAN_REQUEST_ID":"test-42"}))
        for env in ({}, {"ISOLATED_TEST":"true","SCAN_REQUEST_ID":"scheduled-42"},
            {"ISOLATED_TEST":"false","SCAN_REQUEST_ID":"test-42","ISOLATED_OPTION_ROUTE":"alpaca_on_demand"},
            {"ISOLATED_TEST":"true","SCAN_REQUEST_ID":"test-42","ISOLATED_OPTION_ROUTE":"nasdaq_diagnostic"}):
            self.assertFalse(enabled(env))
    def test_deferred_is_not_failure_or_verified_quote(self):
        r=defer_market(raw(), ["SPY","QQQ"])
        self.assertEqual(r["option_route"],ROUTE)
        x=r["candidates"][0]
        self.assertEqual(x["chain_status"],"NOT_SCANNED")
        self.assertFalse(x["chain_attempted"])
        self.assertEqual(x["option_route"],ROUTE)
        self.assertEqual(x["chain_stop_reason"],"DEFERRED_TO_ALPACA_ON_DEMAND")
        self.assertEqual(r["core_0dte_scanned"],[])
        self.assertEqual(r["core_missing"],["QQQ","SPY"])
        self.assertEqual(r["option_expansion"]["additional_attempted"],0)
    def test_refuse_production_and_already_fetched_quotes(self):
        r=raw();r["scan_id"]="scheduled-42"
        with self.assertRaises(ValueError): defer_market(r,[])
        r=raw();r["candidates"][0]["chain_attempted"]=True
        with self.assertRaises(ValueError): defer_market(r,[])
        r=raw();r["candidates"][0]["options"]=[{"ask":.2}]
        with self.assertRaises(ValueError): defer_market(r,[])
    def test_three_deferred_stages_make_no_provider_requests(self):
        def no_fetch(*args): self.fail("Nasdaq request made")
        def coverage(r): r["coverage"]={"chains_attempted":0};return r
        mock=SimpleNamespace(CORE_TICKERS=["SPY"],coverage=coverage,scan_options=no_fetch,options=no_fetch)
        with tempfile.TemporaryDirectory() as folder, patch.dict(sys.modules, {"scanner":mock}):
            stage=Path(folder);(stage/"data").mkdir()
            p=stage/"data/market.json";p.write_text(json.dumps(raw()))
            run_stage(stage,"option_expander.py");run_stage(stage,"core_0dte.py")
            data=json.loads(p.read_text())
            (stage/"data/market-dashboard.json").write_text(json.dumps(data))
            run_stage(stage,"later_expiry_shadow.py")
            self.assertEqual(data["coverage"]["chains_attempted"],0)
            shadow=json.loads((stage/"data/later-expiry-shadow.json").read_text())
            self.assertEqual(shadow["collection_status"],"DEFERRED_TO_ALPACA_ON_DEMAND")
            self.assertEqual(shadow["candidates"],[])
            self.assertEqual(shadow["ranking_effect"],"NONE")

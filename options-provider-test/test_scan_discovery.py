import copy, unittest
from datetime import datetime, timedelta, timezone
from scan_discovery import build

NOW = datetime(2026,12,18,18,0,50,tzinfo=timezone.utc)
REV = "sha256:"+"a"*64
COMMIT = "b"*40
def sample():
    t = {"scan_id":"test-42","generated_at":"2026-12-18T18:00:30+00:00","market_session":"OPEN"}
    health = {**t,"session_open_at":"2026-12-18T14:30:00+00:00","session_close_at":"2026-12-18T21:00:00+00:00"}
    stock = dict(ticker="FIX", direction="DOWN", price=100, setup_qualified=True, bar_complete=True,
                 bar_end="2026-12-18T18:00:00+00:00", chain_status="SOURCE_FAILURE",execution_state="TRIGGERED")
    batch = {**t,"environment":"isolated_test","trigger_stops":{"rows":[dict(ticker="FIX",passed=True,published=0,screened=0)]}}
    return dict(format="isolated-quote-publication-v1",health=health,batch=batch), {**t,"candidates":[stock]}

class BindTest(unittest.TestCase):
    def test_same_day_identity_only(self):
        a,b=sample()
        def fetch(ticker,side,start,end,token):
            self.assertEqual((ticker,side),("FIX","put"))
            self.assertEqual(start,end)
            return {"snapshots":{"FIX261218P00100000":{"latestQuote":{"ap":.30},"greeks":{"delta":-.4}}}}
        x=build(a,b,REV,COMMIT,"FIX","today",fetch,lambda:NOW)
        self.assertEqual(x["scan"]["revision"],REV)
        self.assertEqual(set(x["contracts"][0]),{"ticker","side","expiry","strike","occ_symbol"})
    def test_refuses_unmatched_and_non_trigger_before_fetch(self):
        for change in ({"scan_id":"test-43"}, {"market_session":"CLOSED"}):
            a,b=sample()
            with self.assertRaises(ValueError):
                build(a,{**b,**change},REV,COMMIT,"FIX","week",lambda *args:self.fail(),lambda:NOW)
        a,b=sample()
        b["candidates"][0]["setup_qualified"]=False
        with self.assertRaises(ValueError):
            build(a,b,REV,COMMIT,"FIX","week",lambda *args:self.fail(),lambda:NOW)
    def test_far_strikes_do_not_consume_nearby_budget(self):
        a,b=sample()
        def fetch(*args):
            rows={f"FIX261218P{strike*1000:08d}":{} for strike in range(20,90)}
            rows["FIX261218P00100000"]={}
            return {"snapshots":rows}
        x=build(a,b,REV,COMMIT,"FIX","today",fetch,lambda:NOW)
        self.assertTrue(x["complete"])
        self.assertEqual(x["identified"],1)
    def test_unfinished_pages_never_claim_complete(self):
        a,b=sample()
        i=iter(range(4))
        x=build(a,b,REV,COMMIT,"FIX","today",lambda *args:{"snapshots":{},"next_page_token":str(next(i))},lambda:NOW)
        self.assertFalse(x["complete"])
    def test_expiration_mid_request_refused(self):
        a,b=sample()
        times=iter([NOW,NOW,NOW+timedelta(minutes=8)])
        with self.assertRaises(ValueError):
            build(a,b,REV,COMMIT,"FIX","week",lambda *args:{"snapshots":{}},lambda:next(times))
if __name__=="__main__":
    unittest.main()

class RouteBindingTest(unittest.TestCase):
    def test_only_explicit_isolated_deferral_can_replace_nasdaq_failure(self):
        a,b=sample();b["option_route"]="ALPACA_ON_DEMAND"
        row=b["candidates"][0]
        row.update(option_route="ALPACA_ON_DEMAND",chain_status="NOT_SCANNED",chain_attempted=False,
                   chain_stop_reason="DEFERRED_TO_ALPACA_ON_DEMAND",options=[])
        v=build(a,b,REV,COMMIT,"FIX","today",lambda *args:{"snapshots":{"FIX261218P00100000":{}}},lambda:NOW)
        self.assertEqual(v["identified"],1)
        for change in ({"option_route":None},{"chain_attempted":True},{"options":[{"ask":.2}]},
                       {"chain_stop_reason":"OTHER"},{"chain_status":"EMPTY_UNVERIFIED"},{"setup_qualified":False}):
            c=copy.deepcopy(b);c["candidates"][0].update(change)
            with self.assertRaises(ValueError):
                build(a,c,REV,COMMIT,"FIX","today",lambda *args:self.fail(),lambda:NOW)

class Technical(unittest.TestCase):
    def setUp(self):
        self.a,self.b=sample()
        self.b["option_route"]="ALPACA_ON_DEMAND"
        self.row=self.b["candidates"][0]
        self.row.update(option_route="ALPACA_ON_DEMAND",chain_status="NOT_SCANNED",chain_attempted=False,
            chain_stop_reason="DEFERRED_TO_ALPACA_ON_DEMAND",options=[],trigger_crossed=True,
            qualification_checks={"current_session_data":True,"direction_confirmed":True},setup_qualified=False)
        self.a["batch"]["trigger_stops"]["rows"][0]["passed"]=False
        self.calls=0
    def fetch(self,*args):
        self.calls+=1
        return {"snapshots":{"FIX261218P00100000":{"latestQuote":{"ap":.30},"greeks":{"delta":-.4}}}}
    def run_it(self,purpose="technical_transfer_only",clock=lambda:NOW):
        return build(self.a,self.b,REV,COMMIT,"FIX","today",self.fetch,clock,purpose)
    def test_technical_format_distinct_and_unpriced(self):
        x=self.run_it()
        self.assertEqual(x["format"],"alpaca-technical-discovery-v1")
        self.assertEqual(x["scan"]["purpose"],"technical_transfer_only")
        self.assertEqual(set(x["contracts"][0]),{"ticker","side","expiry","strike","occ_symbol"})
        self.assertFalse(self.row["setup_qualified"])
        self.assertEqual(self.calls,1)
    def test_strict_rejects_unqualified(self):
        with self.assertRaises(ValueError):self.run_it("strict")
        self.assertEqual(self.calls,0)
    def test_non_crossing_route_or_stale_invalid(self):
        original=copy.deepcopy(self.row)
        for change in [{"trigger_crossed":False},{"bar_complete":False},{"direction":"FLAT"},
                       {"qualification_checks":{"current_session_data":False,"direction_confirmed":True}},
                       {"option_route":None},{"chain_status":"SOURCE_FAILURE"},{"chain_attempted":True},
                       {"setup_qualified":True},{"price":0}]:
            self.row.clear();self.row.update(original,**change)
            with self.subTest(change=change),self.assertRaises(ValueError):self.run_it()
        self.assertEqual(self.calls,0)
    def test_unknown_purpose_raises_before_fetch(self):
        with self.assertRaises(ValueError):self.run_it("bogus")
        self.assertEqual(self.calls,0)
    def test_deadline(self):
        with self.assertRaises(ValueError):self.run_it(clock=lambda:NOW+timedelta(minutes=8))
        self.assertEqual(self.calls,0)
    def test_no_credit_from_duplicate_row(self):
        self.b["candidates"].append(copy.deepcopy(self.row))
        with self.assertRaises(ValueError):self.run_it()
        self.assertEqual(self.calls,0)

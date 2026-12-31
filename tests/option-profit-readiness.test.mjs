import test from 'node:test';
import assert from 'node:assert/strict';
import {audit,measuredOutcome} from '../scripts/option-profit-readiness.mjs';

const id='TEST261208P00010000';
const entry={contract_id:id,bid:.19,ask:.20,ask_size:1,quote_at:'2026-12-08T16:49:59Z',received_at:'2026-12-08T16:49:59.800Z',timing_verified:true};
const exit={contract_id:id,bid:.22,ask:.23,bid_size:1,quote_at:'2026-12-08T17:05:00.200Z',received_at:'2026-12-08T17:05:00.800Z',timing_verified:true};
const row={market_date:'2026-12-08',contract_id:id,expiry:'2026-12-08',session_open_at:'2026-12-08T14:30:00Z',session_close_at:'2026-12-08T21:00:00Z',standard_contract:true,contract_multiplier:100,round_trip_fees_per_contract:1,decision_at:'2026-12-08T16:50:00Z',entry_quote:entry,markouts:{15:exit}};
test('uses entry ask and exact 15-minute exit bid, net of both sides of cost',()=>{
 assert.deepEqual(measuredOutcome(row,15),{status:'MEASURED_QUOTE_OUTCOME',net_per_contract:1,profitable:true});
 assert.equal(measuredOutcome({...row,round_trip_fees_per_contract:2},15).profitable,false);
 assert.equal(measuredOutcome({...row,round_trip_fees_per_contract:3},15).net_per_contract,-1);
 assert.equal(audit([row]).horizons[5].measured,0);
});
test('missing historical clocks, mismatched identity, stale and late receipts never count',()=>{
 assert.equal(measuredOutcome({...row,entry_quote:undefined},15).status,'MISSING_TIMED_ENTRY');
 assert.equal(measuredOutcome({...row,entry_quote:{...entry,received_at:'2026-12-08T16:50:01Z'}},15).status,'MISSING_TIMED_ENTRY');
 for(const bad of [{contract_id:'OTHER'},{timing_verified:false},{bid_size:0},{bid:.24},{quote_at:'2026-12-08T17:04:59Z'},{received_at:'2026-12-08T17:06:01Z'}])
  assert.equal(measuredOutcome({...row,markouts:{15:{...exit,...bad}}},15).status,'MISSING_TIMED_EXIT');
 assert.equal(measuredOutcome({...row,round_trip_fees_per_contract:undefined},15).status,'MISSING_COST_OR_MULTIPLIER');
 assert.equal(measuredOutcome({...row,contract_multiplier:10},15).status,'MISSING_COST_OR_MULTIPLIER');
 assert.equal(measuredOutcome({...row,session_close_at:'2026-12-08T17:05:00Z'},15).status,'INVALID_SESSION_OR_EXPIRATION');
 assert.equal(measuredOutcome({...row,expiry:'2026-12-07'},15).status,'INVALID_SESSION_OR_EXPIRATION');
});
test('legacy observations are counted without presenting them as losses or wins',()=>{
 const old={market_date:'2026-12-07',entry_ask:.25,quote_timestamp:null,markouts:{15:{exit_bid:.31,timing_verified:false,fees_included:false}}};
 const a=audit([old,row]);assert.equal(a.horizons[15].retained_marks,2);assert.equal(a.horizons[15].measured,1);assert.equal(a.horizons[15].positive,1);
});

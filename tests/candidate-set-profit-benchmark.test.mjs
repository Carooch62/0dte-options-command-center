import test from 'node:test';
import assert from 'node:assert/strict';
import {freezeCandidateSet,compareCandidateSets} from '../scripts/candidate-set-profit-benchmark.mjs';
const day='2026-12-09', stamp=(d,t)=>d+'T'+t+'Z';
function input(d=day){
 const candidates=[10,11].map((strike,i)=>{
  const contract_id='TEST:'+d+':call:'+strike;
  return {contract_id,expiry:d,strike,trade_by:stamp(d,'20:59:00'),features:{score:2-i},
   proposed_rank:i+1,baseline_rank:2-i,entry_quote:{contract_id,bid:i?.09:.19,ask:i?.10:.20,ask_size:1,quote_at:stamp(d,'15:59:59'),received_at:stamp(d,'15:59:59'),timing_verified:true},
   standard_contract:true,contract_multiplier:100,round_trip_fees_per_contract:1};
 });
 return {cohort:'ISOLATED_CANDIDATE_SET',trigger_id:'trigger-'+d,scan_id:'scan-'+d,scan_revision:'a'.repeat(40),build_sha:'b'.repeat(40),
 rank_version:'test-v1',ticker:'TEST',side:'call',stock_state:'TRIGGERED',setup_qualified:true,market_date:d,session_open_at:stamp(d,'14:30:00'),session_close_at:stamp(d,'21:00:00'),
 decision_at:stamp(d,'16:00:00'),policy:{ask_max:.30},expected_contract_ids:candidates.map(c=>c.contract_id),candidates};
}
const freeze=(g=input())=>freezeCandidateSet(g,Date.parse(stamp(g.market_date,'16:00:15')));
function results(g){
 return g.candidates.map((c,i)=>({capture_id:g.capture_id,contract_id:c.contract_id,markouts:{15:{contract_id:c.contract_id,bid:i?.09:.24,ask:i?.10:.25,bid_size:1,quote_at:stamp(g.market_date,'16:15:00'),received_at:stamp(g.market_date,'16:15:01'),timing_verified:true}}}));
}
const report=(captures,outcomes,extra={})=>compareCandidateSets({captures,outcomes,development_sessions:['2026-12-08'],holdout_sessions:[day,'2026-12-10'],...extra},Date.parse('2026-12-11T21:00:00Z'));
test('full set freeze rejects missing alternatives, duplicate ranks, stale freeze and replay',()=>{
 let x=input();x.candidates.pop();assert.throws(()=>freeze(x),/Incomplete/);
 x=input();x.candidates[1].proposed_rank=1;assert.throws(()=>freeze(x),/duplicate proposed_rank/);
 x=input();x.candidates[1].contract_id=x.candidates[0].contract_id;assert.throws(()=>freeze(x),/identity/);
 x=input();x.cohort='PINNED_REPLAY';assert.throws(()=>freeze(x),/provenance/);
 assert.throws(()=>freezeCandidateSet(input(),Date.parse(stamp(day,'16:01:01'))),/one minute/);
});
test('paired 15-minute results use all three frozen picks on same trigger, not development or other horizons',()=>{
 const g=freeze(),dev=freeze(input('2026-12-08'));
 const r=report([dev,g],[...results(dev),...results(g)]);
 assert.equal(r.horizons[15].eligible_candidates,2);
 assert.equal(r.horizons[15].complete_candidate_triggers,1);
 assert.equal(r.horizons[15].paired_triggers,1);
 assert.equal(r.horizons[15].methods.proposed.mean_net,3);
 assert.equal(r.horizons[15].methods.first_qualifying.mean_net,-2);
 assert.equal(r.horizons[15].methods.cost_liquidity.mean_net,-2);
 assert.equal(r.horizons[15].paired_net_difference.vs_first.mean_net,5);
 assert.equal(r.horizons[5].paired_triggers,0);
 assert.deepEqual(r.holdout_sessions_without_capture,['2026-12-10']);
});
test('missing, uncosted or invalid outcomes are not losses and no cherry-picked comparison',()=>{
 let g=freeze(),o=results(g);o.pop();
 let r=report([g],o).horizons[15];assert.equal(r.measured_candidates,1);assert.equal(r.paired_triggers,0);assert.equal(r.methods.proposed.mean_net,null);
 let x=input();x.candidates[1].round_trip_fees_per_contract=null;g=freeze(x);r=report([g],results(g)).horizons[15];
 assert.equal(r.missing.MISSING_COST_OR_MULTIPLIER,1);assert.equal(r.paired_triggers,0);
 x=input();x.candidates[1].entry_quote=null;g=freeze(x);r=report([g],results(g)).horizons[15];assert.equal(r.comparison_missing['cost_liquidity:MISSING_BASELINE_INPUT'],1);
});
test('rejects duplicate groups, duplicate outcomes, tampering, nonchronological split and unknown outcomes',()=>{
 const g=freeze(),o=results(g);
 assert.throws(()=>report([g,g],o),/Duplicate capture/);
 assert.throws(()=>report([g],[o[0],o[0]]),/Duplicate candidate outcome/);
 assert.throws(()=>report([{...g,trigger_id:'changed'}],o),/Modified/);
 assert.throws(()=>report([g],o,{development_sessions:[day]}),/Holdout/);
 assert.throws(()=>report([g],[{...o[0],contract_id:'OTHER'}]),/Unknown outcome/);
});
test('session date, invalid expiry, exact deadlines and post-freeze clocks fail closed',()=>{
 let x=input();x.session_open_at=stamp('2026-12-08','14:30:00');assert.throws(()=>freeze(x),/session/);
 x=input();x.candidates[0].expiry='2026-02-30';assert.throws(()=>freeze(x),/expiry/);
 x=input();x.candidates[0].trade_by=stamp(day,'16:15:01');const g=freeze(x);
 const r=report([g],results(g)).horizons[15];assert.equal(r.missing.MISSING_TIMED_EXIT,1);assert.equal(r.paired_triggers,0);
});
test('empty holdout never creates profitability or a release pass',()=>{
 const r=report([],[]);assert.equal(r.horizons[15].comparison_coverage,null);assert.equal(r.horizons[15].methods.proposed.positive,null);assert.equal(r.release,'SHADOW_ONLY');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {enumeratePublishedPool,freezePublishedPool,selectCandidateMarkouts} from '../scripts/candidate-set-capture.mjs';
import {compareCandidateSets} from '../scripts/candidate-set-profit-benchmark.mjs';
const d='2026-12-11',t=s=>d+'T'+s+'Z',id=k=>'TEST:'+d+':call:'+k;
function source(){
 const options=[10,11,12].map(strike=>({strike,expiry:d,side:'call',ask:.20,volume:30,dte:0,quote_valid:true,near_atm:true,usable_spread:true,delta_ok:true,greeks_verified:true,delta:.4,contract_score:80}));
 options[2]={...options[2],delta_ok:false,greeks_verified:false,delta:0};
 const health={scan_id:'test-fixture',market_session:'OPEN',generated_at:t('15:59:30'),session_open_at:t('14:30:00'),session_close_at:t('21:00:00')};
 const snapshot={...health,candidates:[{ticker:'TEST',direction:'UP',setup_qualified:true,bar_complete:true,bar_end:t('15:59:00'),execution_state:'TRIGGERED',options,expiry_groups:{today:{options:[{...options[0]}]}}}]};
 return {snapshot,health,scan_revision:'a'.repeat(40),ticker:'TEST'};
}
function q(k,at,rec,bid=.19,ask=.20){
 return {contract_id:'TEST '+k+' call '+d,source:'Robinhood Quotes',quote_check:'QUOTE_CHECK_PASSED',multiplier:100,observed_at:t(at),received_at:t(rec),bid,ask,bid_size:1,ask_size:1};
}
function input(){
 return {...source(),build_sha:'b'.repeat(40),rank_version:'fixture-v1',trigger_id:'fixture',decision_at:t('16:00:00'),
  ranked:[10,11,12].map((k,i)=>({contract_id:id(k),proposed_rank:i+1,baseline_rank:i+1,trade_by:i===2?null:t('20:59:00'),private_delta_verified:i!==2,round_trip_fees_per_contract:1})),
  history:[q(10,'15:59:40','15:59:41'),q(11,'15:59:40','15:59:42')]};
}
const freeze=x=>freezePublishedPool(x??input(),Date.parse(t('16:00:10')));
test('enumerates every published screen candidate before quote caps, deduplicates identical copies, retains pending delta',()=>{
 const p=enumeratePublishedPool(source());assert.equal(p.candidates.length,3);assert.equal(p.candidates[2].delta_status,'PENDING_PRIVATE_DELTA');
 assert.deepEqual(p.expected_contract_ids,[id(10),id(11),id(12)]);
});
test('rejects conflicting duplicate source, mismatched scans and incomplete rank input',()=>{
 let x=source();x.snapshot.candidates[0].expiry_groups.today.options[0].ask=.25;assert.throws(()=>enumeratePublishedPool(x),/Conflicting duplicate/);
 x=source();x.health={...x.health,scan_id:'test-other'};assert.throws(()=>enumeratePublishedPool(x),/matched isolated/);
 x=input();x.ranked.pop();assert.throws(()=>freeze(x),/Ranks must cover/);
});
test('missing exact metadata and quotes preserve alternative and block its outcome',()=>{
 const {frozen,diagnostics}=freeze();assert.equal(frozen.candidates.length,3);assert.equal(frozen.candidates[2].entry_quote,null);assert.equal(frozen.candidates[2].trade_by,null);
 assert.equal(diagnostics[id(12)],'MISSING_CONTRACT_DEADLINE');
 const m=selectCandidateMarkouts(frozen,[],Date.parse(t('16:20:00')));
 assert.equal(m.outcomes.length,3);assert.equal(m.diagnostics[id(12)][15],'MISSING_CONTRACT_DEADLINE');
 const r=compareCandidateSets({captures:[frozen],outcomes:m.outcomes,development_sessions:['2026-12-10'],holdout_sessions:[d]},Date.parse(t('16:20:00')));
 assert.equal(r.horizons[15].missing.MISSING_CONTRACT_DEADLINE,1);assert.equal(r.horizons[15].paired_triggers,0);
});
test('first eligible receipt wins regardless of later higher bid; separate horizons and exact identities',()=>{
 const {frozen}=freeze();
 const h=[q(10,'16:15:20','16:15:21',.40,.41),q(10,'16:15:01','16:15:02',.22,.23),q(11,'16:05:01','16:05:02',.25,.26),q(10,'16:14:59','16:15:00',.50,.51)];
 const r=selectCandidateMarkouts(frozen,h,Date.parse(t('16:20:00')));
 assert.equal(r.outcomes[0].markouts[15].bid,.22);assert.equal(r.outcomes[1].markouts[5].bid,.25);
 assert.equal(r.outcomes[0].markouts[5],undefined);assert.equal(r.outcomes[1].markouts[15],undefined);
});
test('conflicting first receipts, future clocks, stale provider timestamps and wrong source fail closed',()=>{
 const {frozen}=freeze(),h=[q(10,'16:15:01','16:15:02',.22,.23),q(10,'16:15:01','16:15:02',.23,.24),q(10,'16:15:10','16:15:11',.30,.31),
 q(11,'16:15:05','16:15:06'),{...q(11,'16:15:00','16:15:01'),source:'OTHER'}];
 const r=selectCandidateMarkouts(frozen,h,Date.parse(t('16:15:04')));
 assert.equal(r.diagnostics[id(10)][15],'CONFLICTING_FIRST_RECEIPT');assert.equal(r.outcomes[0].markouts[15],undefined);
 assert.equal(r.diagnostics[id(11)][15],'OPEN');
});
test('missing private delta does not become verified from a passing book',()=>{
 const x=input();x.ranked[0].private_delta_verified=false;
 const r=freeze(x);assert.equal(r.frozen.candidates[0].entry_quote,null);assert.equal(r.diagnostics[id(10)],'PRIVATE_DELTA_UNVERIFIED');
});

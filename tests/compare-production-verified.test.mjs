import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {compareProductionAndVerified,loadProductionReference} from '../scripts/compare-production-verified.mjs';

const now='2026-12-09T15:05:05Z',expiry='2026-12-09', id='b0a5182b-f4b0-4541-be93-c9255cd1f81b';
const testOption={contract_id:'SPY:2026-12-09:call:690',strike:690,expiry,side:'call',ask:.22,bid:.20,dte:0,
 quote_valid:true,near_atm:true,usable_spread:true,volume:30,delta_ok:false,greeks_verified:false,delta:0};
const fixture={
 scan_id:'fixture',generated_at:'2026-12-09T15:05:00Z',market_session:'OPEN',session_open_at:'2026-12-09T14:30:00Z',session_close_at:'2026-12-09T21:00:00Z',
 candidates:[{ticker:'SPY',direction:'UP',execution_state:'TRIGGERED',bar_end:'2026-12-09T15:05:00Z',bar_complete:true,setup_qualified:true,
  qualification_checks:{current_session_data:true,direction_confirmed:true,momentum_confirmed:true,catalyst_confirmed:true},qualification_reasons:[],options:[testOption]}]};
const reference={
 snapshotUsable:(s,t)=>s.market_session==='OPEN'&&Date.parse(s.generated_at)<=t&&t-Date.parse(s.generated_at)<=8*60_000,
 expirationView:r=>r,contractShortlist:()=>[],publicOptionSuggestions:(r,s,min,max)=>r.options.filter(o=>o.ask>=min&&o.ask<=max).map(option=>({option,ask:option.ask})),
 topContractReview:(row,s,strict,suggested)=>suggested[0]&&{...suggested[0],triggered:row.setup_qualified,publicOnly:true}};
function quotes(changes={}){
 return {format:'robinhood-research-v1',coverage_mode:'observations_only',retrieved_at:now,accounts:[],bars:[],
  observations:[{instrument:{id,chain_symbol:'SPY',strike_price:690,type:'call',expiration_date:expiry,trade_value_multiplier:100,
  state:'active',tradability:'tradable',sellout_datetime:'2026-12-09T20:40:00Z'},
  quote:{instrument_id:id,bid_price:.20,ask_price:.22,bid_size:2,ask_size:3,updated_at:'2026-12-09T15:05:03Z',delta:.40,theta:-.02,...changes},received_at:now}]};
}
const base={reference,snapshot:fixture,filters:{ask_min:.10,ask_max:1,expiry_window:'today',prefer_low_theta:false,theta_limit_pct:null},as_of:now};
test('separates the displayed replay and exact verified test quote without scoring or leaking IDs',()=>{
 const a=compareProductionAndVerified({...base,quotePack:quotes()});
 const x=a.rows[0];
 assert.equal(x.production_pick_verification,'EXACT_VERIFIED_RESEARCH_MATCH');
 assert.equal(x.production_replay.label,'UNVERIFIED_SUGGESTION');
 assert.equal(x.same_top_contract,true);assert.equal(a.accepted_live_sessions,0);assert.equal(a.ranking_effect,'NONE');
 assert.ok(!JSON.stringify(a).includes(id));
});
test('missing, stale or out-of-band broker quotes are not replaced by the public quote',()=>{
 const cases=[
  [null,'NO_EXACT_BROKER_MATCH'],[quotes({updated_at:'2026-12-09T15:03:06Z'}),'BROKER_QUOTE_CHECK_FAILED'],
  [quotes({ask_price:1.01,bid_price:.99}),'TEST_SETUP_PRICE_DELTA_OR_SPREAD_FAILED'],
  [quotes({bid_size:0}),'MISSING_THETA_OR_DEPTH'],[quotes({theta:null}),'MISSING_THETA_OR_DEPTH']];
 for(const [quotePack,status] of cases){
  const a=compareProductionAndVerified({...base,quotePack});
  assert.equal(a.rows[0].production_pick_verification,status);
  assert.equal(a.rows[0].verified_test,null);
 }
});
test('does not promote non-trigger public rows or confuse the dashboard ask limit with the QA band',()=>{
 const changed=(o,opts)=>({...fixture,candidates:[{...fixture.candidates[0],...o,options:[{...testOption,...opts}]}]});
 const w=compareProductionAndVerified({...base,snapshot:changed({execution_state:'SECOND-WAVE'},{}),quotePack:quotes()});
 assert.equal(w.rows[0].production_pick_verification,'PUBLIC_WATCH_ONLY');
 const p=compareProductionAndVerified({...base,snapshot:changed({},{ask:1.01}),filters:{...base.filters,ask_max:1.50},quotePack:quotes()});
 assert.equal(p.rows[0].production_pick_verification,'OUTSIDE_TEST_DISPLAYED_ASK_BAND');
});
test('rejects account and bar payloads, future snapshots, and an implicit filter profile',()=>{
 assert.throws(()=>compareProductionAndVerified({...base,quotePack:{...quotes(),accounts:[{}]}}),/quote-only/);
 assert.throws(()=>compareProductionAndVerified({...base,quotePack:{...quotes(),bars:[{}]}}),/quote-only/);
 assert.throws(()=>compareProductionAndVerified({...base,as_of:'2026-12-09T14:00:00Z'}),/pinned OPEN/);
 assert.throws(()=>compareProductionAndVerified({...base,filters:{}}),/explicit/);
});
test('refuses modified production code before importing anything',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'bad-prod-code-'));
 try{
  for(const f of ['dashboard-logic.js','production-option-suggestions.js'])await writeFile(join(dir,f),'throw new Error("Do not execute");');
  await assert.rejects(loadProductionReference(dir),/reference hash mismatch/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('a wider isolated QA band never replaces the production dashboard filter',()=>{
 const snapshot={...fixture,candidates:[{...fixture.candidates[0],options:[{...testOption,ask:.86,bid:.84}]}]};
 const quotePack=quotes({ask_price:.86,bid_price:.84});
 const wide=compareProductionAndVerified({...base,snapshot,quotePack});
 assert.deepEqual(wide.qa_ask_range,{ask_min:.1,ask_max:1});
 assert.equal(wide.rows[0].production_pick_verification,'EXACT_VERIFIED_RESEARCH_MATCH');
 const narrow=compareProductionAndVerified({...base,snapshot,quotePack,filters:{...base.filters,ask_max:.30}});
 assert.equal(narrow.rows[0].production_replay,null);
 assert.equal(narrow.rows[0].verified_test.broker_ask,.86);
 assert.equal(narrow.accepted_live_sessions,0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateProductionSuggestion as evaluate} from '../production-suggestion-evaluator.js';

const now=Date.parse('2026-12-30T17:00:00Z');
const id1='11111111-1111-4111-8111-111111111111',id2='22222222-2222-4222-8222-222222222222';
const occ=k=>'AMD261230C'+String(k*1000).padStart(8,'0');
function fixture(){
 const row={ticker:'AMD',price:100,direction:'UP',bar_complete:true,bar_end:'2026-12-30T16:55:00Z',
   trigger_crossed:true,setup_qualified:true,execution_state:'TRIGGERED',
   qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:true,acceleration_confirmed:false},qualification_reasons:[]};
 const snapshot={scan_id:'scheduled-12345',generated_at:'2026-12-30T16:58:00Z',market_date:'2026-12-30',market_session:'OPEN',
   session_open_at:'2026-12-30T14:30:00Z',session_close_at:'2026-12-30T21:00:00Z',candidates:[row]};
 const contracts=[99,100].map(strike=>({ticker:'AMD',expiry:'2026-12-30',side:'call',strike,occ_symbol:occ(strike)}));
 const discovery={source:'alpaca_contracts',complete:true,scan_id:snapshot.scan_id,generated_at:snapshot.generated_at,
  ticker:'AMD',direction:'UP',mode:'today',discovered_at:'2026-12-30T16:59:10Z',contracts};
 const observations=contracts.map((c,n)=>{const id=n?id2:id1;return {
  scan_id:snapshot.scan_id,session_status:'open',received_at:'2026-12-30T16:59:58Z',
  instrument:{id,chain_symbol:'AMD',expiration_date:c.expiry,type:c.side,strike_price:c.strike,state:'active',tradability:'tradable',
   trade_value_multiplier:'100',sellout_datetime:'2026-12-30T20:59:00Z'},
  quote:{instrument_id:id,updated_at:n?'2026-12-30T16:59:50Z':'2026-12-30T16:59:40Z',
   bid_price:n?.49:.48,ask_price:n?.50:.50,bid_size:10,ask_size:11,delta:n?.42:.40,theta:-.02,volume:100}
 };});
 const pack={format:'robinhood-research-v1',coverage_mode:'observations_only',retrieved_at:'2026-12-30T16:59:58Z',accounts:[],bars:[],observations};
 return {snapshot,ticker:'AMD',mode:'today',range:{ask_min:.1,ask_max:1},theta:{mode:'prefer'},discovery,pack};
}
const run=x=>evaluate(x,now);

test('direct evaluator rejects malformed provider scalars and non-decimal numerics',()=>{
 for(const [field,value] of [
  ['instrument_id',[id1]],['volume','0x64'],['volume','100'],['bid_size',1.5],
  ['ask_price','0x1'],['bid_price',' 0.48 '],['delta','4e-1'],['theta',null],
  ['gamma',{}],['open_interest','0x10']
 ]){
  const x=fixture();x.pack.observations[0].quote[field]=value;
  const r=run(x);assert.equal(r.status,'QUOTE_COVERAGE_INCOMPLETE',field);assert.equal(r.suggestion,null);
 }
 const x=fixture();for(const o of x.pack.observations)for(const k of ['bid_price','ask_price','delta','theta'])o.quote[k]=String(o.quote[k]);
 assert.equal(run(x).status,'SUGGESTION_FOR_REVIEW');
});

test('ranks complete, fresh exact quotes for this stock only and preserves clocks',()=>{
 const r=run(fixture());assert.equal(r.status,'SUGGESTION_FOR_REVIEW');assert.equal(r.suggestion.contract_id,occ(100));
 assert.equal(r.checked,2);assert.equal(r.matching,2);assert.equal(r.profit_probability,null);
 assert.equal(r.valid_until,Date.parse('2026-12-30T17:00:40Z'));
});
test('missing quote or duplicate quote cannot rank a partial cohort',()=>{
 for(const mutate of [x=>x.pack.observations.pop(),x=>x.pack.observations[1]=x.pack.observations[0]]){
  const x=fixture();mutate(x);assert.equal(run(x).status,'QUOTE_COVERAGE_INCOMPLETE');
 }
});
test('wrong identity, wrong scan, future or stale quote and no size fail closed',()=>{
 for(const mutate of [
  x=>x.pack.observations[0].instrument.chain_symbol='XYZ',
  x=>x.pack.observations[0].scan_id='other',
  x=>x.pack.observations[0].quote.updated_at='2026-12-30T17:00:01Z',
  x=>x.pack.observations[0].quote.updated_at='2026-12-30T16:58:01Z',
  x=>x.pack.observations[0].quote.bid_size=0,
  x=>x.pack.observations[0].quote.delta=-.4,
  x=>x.pack.observations[0].quote.theta=null,
  x=>x.pack.observations[0].quote.volume=null,
  x=>x.pack.observations[0].instrument.trade_value_multiplier=10,
  x=>x.pack.observations[0].instrument.sellout_datetime='2026-12-30T16:59:00Z'
 ]){const x=fixture();mutate(x);assert.equal(run(x).status,'QUOTE_COVERAGE_INCOMPLETE');}
});
test('stock must be both triggered and qualified with complete evidence',()=>{
 for(const mutate of [x=>x.snapshot.candidates[0].trigger_crossed=false,
 x=>x.snapshot.candidates[0].setup_qualified=false,x=>x.snapshot.candidates[0].qualification_checks.catalyst_confirmed=false,
 x=>x.snapshot.candidates[0].execution_state='WATCH']){
  const x=fixture();mutate(x);assert.equal(run(x).status,'STOCK_NOT_QUALIFIED');
 }
});
test('expired stock bar and future scan never pass',()=>{
 const a=fixture();a.snapshot.candidates[0].bar_end='2026-12-30T16:49:00Z';assert.equal(run(a).status,'SCAN_NOT_CURRENT');
 const b=fixture();b.snapshot.generated_at='2026-12-30T17:01:00Z';assert.equal(run(b).status,'SCAN_NOT_CURRENT');
});
test('discovery must be complete, bound and direction matched',()=>{
 for(const mutate of [x=>x.discovery.complete=false,x=>x.discovery.scan_id='other',x=>x.discovery.mode='week']){
 const x=fixture();mutate(x);assert.equal(run(x).status,'DISCOVERY_INCOMPLETE');}
 const x=fixture();x.discovery.contracts[0].occ_symbol='WRONG';assert.equal(run(x).status,'IDENTITY_MISMATCH');
});
test('ask range, delta, volume and theta filters apply to actual quote fields',()=>{
 const x=fixture();x.range={ask_min:.6,ask_max:1};assert.equal(run(x).status,'NO_CONTRACT_PASSED');
 const y=fixture();y.pack.observations.forEach(o=>o.quote.delta=.7);assert.equal(run(y).status,'NO_CONTRACT_PASSED');
 const z=fixture();z.pack.observations.forEach(o=>o.quote.volume=19);assert.equal(run(z).status,'NO_CONTRACT_PASSED');
 const t=fixture();t.theta={mode:'cap',max_pct:3};assert.equal(run(t).status,'NO_CONTRACT_PASSED');
});
test('a non-winning quote also limits result validity',()=>{
 const x=fixture();x.pack.observations[0].quote.updated_at='2026-12-30T16:59:01Z';
 assert.equal(run(x).valid_until,Date.parse('2026-12-30T17:00:01Z'));
});
test('invalid filters and account-bearing packs are rejected',()=>{
 const x=fixture();x.range={ask_min:1,ask_max:.1};assert.equal(run(x).status,'INVALID_FILTERS');
 const y=fixture();y.pack.accounts=[{account_key:'test',orders:[]}];assert.equal(run(y).status,'QUOTE_COVERAGE_INCOMPLETE');
});
test('results are per stock, not a global winner, and do not mutate input',()=>{
 const x=fixture(),before=JSON.stringify(x);run(x);assert.equal(JSON.stringify(x),before);
 const y=fixture();y.ticker='XYZ';assert.equal(run(y).status,'SCAN_NOT_CURRENT');
});

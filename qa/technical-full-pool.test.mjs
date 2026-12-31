import test from 'node:test';
import assert from 'node:assert/strict';
import {checkTechnicalFullPool as check} from './technical-full-pool.mjs';
import {evaluateProductionSuggestion as strict} from '../production-suggestion-evaluator.js';

const now=Date.parse('2026-12-31T17:00:00Z');
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
function fixture({ticker='AMD',direction='UP',mode='today',qualified=true}={}){
 const side=direction==='UP'?'call':'put',expiry=mode==='today'?'2026-12-31':'2027-01-04';
 const occ=k=>ticker+expiry.slice(2).replaceAll('-','')+(side==='call'?'C':'P')+String(k*1000).padStart(8,'0');
 const row={ticker,price:100,direction,bar_complete:true,bar_end:'2026-12-31T16:55:00Z',
  trigger_crossed:true,setup_qualified:qualified,execution_state:'TRIGGERED',
  qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:qualified,
   momentum_confirmed:qualified,acceleration_confirmed:false},qualification_reasons:qualified?[]:['CATALYST_UNCONFIRMED']};
 const snapshot={scan_id:'scheduled-fixture',generated_at:'2026-12-31T16:58:00Z',
  market_date:'2026-12-31',market_session:'OPEN',session_open_at:'2026-12-31T14:30:00Z',
  session_close_at:'2026-12-31T21:00:00Z',candidates:[row]};
 const contracts=[99,100].map(strike=>({ticker,expiry,side,strike,occ_symbol:occ(strike)}));
 const discovery={source:'alpaca_contracts',complete:true,scan_id:snapshot.scan_id,
  generated_at:snapshot.generated_at,ticker,direction,mode,discovered_at:'2026-12-31T16:59:10Z',contracts};
 const observations=contracts.map((c,n)=>({scan_id:snapshot.scan_id,session_status:'open',
  received_at:'2026-12-31T16:59:58Z',instrument:{id:ids[n],chain_symbol:ticker,expiration_date:expiry,
   type:side,strike_price:c.strike,state:'active',tradability:'tradable',underlying_type:'equity',trade_value_multiplier:100,
   sellout_datetime:'2026-12-31T20:59:00Z'},
  quote:{instrument_id:ids[n],updated_at:n?'2026-12-31T16:59:50Z':'2026-12-31T16:59:40Z',
   bid_price:n?.49:.48,ask_price:.50,bid_size:10,ask_size:12,delta:side==='call'?.4:-.4,theta:-.02,volume:100}}));
 const pack={format:'robinhood-research-v1',coverage_mode:'observations_only',
  retrieved_at:'2026-12-31T16:59:58Z',accounts:[],bars:[],observations};
 return {purpose:'technical-full-pool-v1',snapshot,ticker,mode,range:{ask_min:.1,ask_max:1},
  theta:{mode:'prefer'},discovery,pack};
}
test('strict synthetic cohorts match the production ranking independently for each stock',()=>{
 for(const config of [{},{ticker:'XYZ',direction:'DOWN',mode:'week'}]){
  const x=fixture(config),before=JSON.stringify(x),r=check(x,now),production=strict(x,now);
  assert.deepEqual(r,{status:'TECHNICAL_POOL_COMPLETE',checked:2,matching:2,ranking_parity:'MATCH'});
  assert.equal(production.status,'SUGGESTION_FOR_REVIEW');
  assert.equal(JSON.stringify(x),before);
  assert(!JSON.stringify(r).includes(ids[0]));assert(!Object.hasOwn(r,'suggestion'));
 }
});
test('technical-only stock can validate transport but never becomes a strict suggestion',()=>{
 const x=fixture({qualified:false});assert.equal(strict(x,now).status,'STOCK_NOT_QUALIFIED');
 assert.deepEqual(check(x,now),{status:'TECHNICAL_POOL_COMPLETE',checked:2,matching:2,ranking_parity:'NOT_APPLICABLE'});
 assert.equal(x.snapshot.candidates[0].setup_qualified,false);
});
test('complete no-match is distinct from missing or empty discovery',()=>{
 const x=fixture();x.range={ask_min:.6,ask_max:1};
 assert.deepEqual(check(x,now),{status:'TECHNICAL_POOL_COMPLETE',checked:2,matching:0,ranking_parity:'MATCH'});
 const y=fixture();y.discovery.contracts=[];assert.equal(check(y,now).status,'NO_DISCOVERED_CONTRACT');
 const z=fixture();z.discovery.complete=false;assert.equal(check(z,now).status,'DISCOVERY_INCOMPLETE');
});
test('stock freshness, genuine crossing, session and identity are mandatory',()=>{
 for(const change of [
  x=>x.snapshot.candidates[0].trigger_crossed=false,
  x=>x.snapshot.candidates[0].bar_end='2026-12-31T16:50:00Z',
  x=>x.snapshot.market_session='CLOSED',
  x=>x.snapshot.candidates[0].bar_complete=false,
  x=>x.snapshot.candidates[0].qualification_checks.current_session_data=false
 ]){const x=fixture();change(x);assert.equal(check(x,now).status,'STOCK_NOT_TECHNICALLY_CURRENT');}
 const x=fixture();x.discovery.contracts[0].occ_symbol='WRONG';assert.equal(check(x,now).status,'IDENTITY_MISMATCH');
});
test('partial, duplicate, wrong, stale, future and nonstandard quote books fail closed',()=>{
 for(const change of [
  x=>x.pack.observations.pop(),
  x=>x.pack.observations[1]=structuredClone(x.pack.observations[0]),
  x=>x.pack.observations[0].scan_id='other',
  x=>x.pack.observations[0].instrument.chain_symbol='OTHER',
  x=>x.pack.observations[0].instrument.trade_value_multiplier=10,
  x=>x.pack.observations[0].instrument.underlying_type='cash',
  x=>x.pack.observations[0].instrument.adjusted=true,
  x=>x.pack.observations[0].instrument.root_symbol='OTHER',
  x=>x.pack.observations[0].quote.updated_at='2026-12-31T16:58:59Z',
  x=>x.pack.observations[0].quote.updated_at='2026-12-31T17:00:01Z',
  x=>x.pack.observations[0].quote.bid_size=0,
  x=>x.pack.observations[0].quote.delta=-.4,
  x=>x.pack.observations[0].quote.theta=null,
  x=>x.pack.observations[0].quote.bid_price=.8,
  x=>x.pack.accounts=[{account_key:'synthetic',orders:[]}],
  x=>x.pack.bars=[{}]
 ]){const x=fixture();change(x);assert.equal(check(x,now).status,'QUOTE_COVERAGE_INCOMPLETE');}
});
test('expiry, side, duplicate identity and discovery clocks cannot be substituted',()=>{
 for(const change of [
  x=>x.discovery.mode='week',x=>x.discovery.scan_id='other',x=>x.discovery.direction='DOWN',
  x=>x.discovery.discovered_at='2026-12-31T16:57:00Z'
 ]){const x=fixture();change(x);assert.equal(check(x,now).status,'DISCOVERY_INCOMPLETE');}
 const x=fixture();x.discovery.contracts.push(structuredClone(x.discovery.contracts[0]));
 assert.equal(check(x,now).status,'IDENTITY_MISMATCH');
 const y=fixture();y.mode='week';y.discovery.mode='week';assert.equal(check(y,now).status,'IDENTITY_MISMATCH');
});
test('range, delta, volume and theta preference match strict filter decisions',()=>{
 for(const change of [
  x=>x.range={ask_min:.6,ask_max:1},
  x=>x.pack.observations.forEach(o=>o.quote.delta=.7),
  x=>x.pack.observations.forEach(o=>o.quote.volume=19),
  x=>x.theta={mode:'cap',max_pct:3}
 ]){const x=fixture();change(x);const r=check(x,now),p=strict(x,now);
  assert.equal(r.status,'TECHNICAL_POOL_COMPLETE');assert.equal(r.matching,0);
  assert.equal(r.ranking_parity,'MATCH');assert.equal(p.status,'NO_CONTRACT_PASSED');}
});
test('only a complete bounded pool can be checked and no hidden side effects occur',()=>{
 const x=fixture();x.purpose='production';assert.equal(check(x,now).status,'INVALID_TECHNICAL_INPUT');
 const y=fixture();y.discovery.contracts=Array(21).fill(y.discovery.contracts[0]);
 assert.equal(check(y,now).status,'DISCOVERY_INCOMPLETE');
});
test('the oldest quote controls the exact 60-second boundary',()=>{
 const x=fixture();
 assert.equal(check(x,now+40000).status,'TECHNICAL_POOL_COMPLETE');
 assert.equal(check(x,now+40001).status,'QUOTE_COVERAGE_INCOMPLETE');
});
test('two stocks on one scan retain independent complete pools and winners',()=>{
 const a=fixture(),b=fixture({ticker:'XYZ',direction:'DOWN',mode:'week'});
 a.snapshot.candidates.push(b.snapshot.candidates[0]);
 b.snapshot=a.snapshot;
 for(const [n,o] of b.pack.observations.entries()){
  const id=n?'44444444-4444-4444-8444-444444444444':'33333333-3333-4333-8333-333333333333';
  o.instrument.id=id;o.quote.instrument_id=id;
 }
 const results=[a,b].map(x=>check(x,now));
 assert(results.every(r=>r.status==='TECHNICAL_POOL_COMPLETE'&&r.ranking_parity==='MATCH'));
 const leaders=[a,b].map(x=>strict(x,now).suggestion.contract_id);
 assert(leaders[0].startsWith('AMD')&&leaders[1].startsWith('XYZ'));
});
test('synthetic parity covers directional and expiry combinations and filter boundaries',()=>{
 for(const direction of ['UP','DOWN'])for(const mode of ['today','week'])
  for(const range of [{ask_min:.50,ask_max:.50},{ask_min:.51,ask_max:1},{ask_min:.1,ask_max:.49}]){
   const x=fixture({direction,mode});x.range=range;
   const r=check(x,now);assert.equal(r.status,'TECHNICAL_POOL_COMPLETE');
   assert.equal(r.ranking_parity,'MATCH');
  }
});
test('malformed clocks and candidate containers fail closed',()=>{
 const x=fixture();assert.equal(check(x,Number.MAX_VALUE).status,'INVALID_TECHNICAL_INPUT');
 x.snapshot.candidates={};assert.equal(check(x,now).status,'SCAN_NOT_CURRENT');
});


import assert from 'node:assert/strict';
import test from 'node:test';
import {buildDiscoveryHandoff,reviewDiscoveryHandoff,discoveryQuoteRequest} from '../alpaca-discovery-handoff.js';
const now=Date.parse('2026-12-17T18:20:15Z'),iso=t=>new Date(t).toISOString(),
 scan_id='test-manual-fixture',generated_at=iso(now-15000),id='22222222-2222-4222-8222-222222222222';
const batch={scan_id,generated_at,environment:'isolated_test',market_session:'OPEN',scan_revision:'sha256:'+'a'.repeat(64),qa_ask_range:{ask_min:0,ask_max:null},
 session_open_at:'2026-12-17T14:30:00Z',session_close_at:'2026-12-17T21:00:00Z',candidates:[],
 trigger_stops:{rows:[{ticker:'FIX',passed:true,screened:0,published:0}]}};
const row={ticker:'FIX',setup_qualified:true,direction:'UP',execution_state:'TRIGGERED',bar_end:iso(now-15000),bar_complete:true,price:100,chain_status:'SOURCE_FAILURE'};
const snapshot={scan_id,generated_at,market_session:'OPEN',candidates:[row]};
const o={scan_id,received_at:iso(now-1000),instrument:{id,chain_symbol:'FIX',expiration_date:'2026-12-18',type:'call',strike_price:'101',
 state:'active',tradability:'tradable',trade_value_multiplier:100,sellout_datetime:'2026-12-18T20:45:00Z'},
 quote:{instrument_id:id,updated_at:iso(now-2000),bid_price:.24,ask_price:.26,bid_size:4,ask_size:6,delta:.4,theta:-.05,volume:25}};
const pack=(observations=[o])=>({format:'robinhood-research-v1',coverage_mode:'observations_only',accounts:[],bars:[],retrieved_at:iso(now),observations});

const ident={occ_symbol:'FIX261218C00101000',ticker:'FIX',expiry:'2026-12-18',side:'call',strike:'101'};
const discovery=(contracts=[ident],complete=true)=>({format:'alpaca-discovery-only-v1',source:'alpaca_indicative',research_only:true,
  quote_verification:'robinhood_on_demand_required',complete,identified:contracts.length,contracts,scan:{scan_id,generated_at,revision:batch.scan_revision,source_commit:'b'.repeat(40),bar_end:row.bar_end,ticker:'FIX',mode:'week',discovered_at:iso(now-3000)}});
const check=(opts={})=>reviewDiscoveryHandoff(opts.batch??batch,opts.snapshot??snapshot,opts.d??discovery(),opts.p??pack(),
  'FIX',opts.mode??'week',opts.range??{ask_min:.1,ask_max:1},opts.now??now);
import {reviewDiscoveredPool} from '../alpaca-research-rank.js';
import {contractShortlist} from '../dashboard-logic.js';
function parity(a,b,{min=.10,max=1,prefer_low_theta=false,qa=true}={}){
 const ready={...snapshot,candidates:[{...row,prefer_low_theta,qualification_reasons:[],qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:true}}]};
 const make=(x,n)=>{
  const strike=x.strike??101,expiry=x.expiry??'2026-12-18',occ_symbol='FIX'+expiry.slice(2).replaceAll('-','')+'C'+String(strike*1000).padStart(8,'0'),id=n===1?'22222222-2222-4222-8222-222222222222':'33333333-3333-4333-8333-333333333333';
  const {ask,bid,delta,volume=30,theta=-.01}=x;
  return {identity:{...ident,occ_symbol,expiry,strike:String(strike)},observation:{...o,instrument:{...o.instrument,id,expiration_date:expiry,strike_price:String(strike),sellout_datetime:expiry+'T20:45:00Z'},quote:{...o.quote,instrument_id:id,ask_price:ask,bid_price:bid,delta,volume,theta}},prod:{contract_id:occ_symbol,expiry,side:'call',strike,ask,bid,delta,volume,theta,theta_available:true,delta_verified:true,delta_ok:true,tight_spread:true,quote_valid:true,expiry_verified:true,near_atm:true,direction_aligned:true,spread_pct:100*(ask-bid)/((ask+bid)/2),distance_pct:Math.abs(strike-100)}};
 };
 const aa=make(a,1),bb=make(b,2);
 const d=discovery([aa.identity,bb.identity]);const px={...row,expiration_window:'week',prefer_low_theta,eligible_contracts:[aa.prod,bb.prod]};
 const prod=contractShortlist(px,{...batch},min,max,now)[0]?.option.contract_id??null;
 const research=reviewDiscoveredPool(qa?batch:{...batch,qa_ask_range:undefined},ready,d,pack([aa.observation,bb.observation]),'FIX','week',{ask_min:min,ask_max:max},now);
 return {prod,private:research.researchLeader?.occ_symbol??null,status:research.status,first:aa.identity.occ_symbol,second:bb.identity.occ_symbol};
}
test('offline production vs private rank: direct cases and price range',()=>{
 const cases=[
  ['delta preference threshold vs nearest 0.40',{strike:101,ask:.30,bid:.29,delta:.39},{strike:102,ask:.30,bid:.29,delta:.45},{},'second','second'],
  ['spread before distance',{strike:101,ask:.30,bid:.28,delta:.42},{strike:102,ask:.30,bid:.29,delta:.42}, {},'second','second'],
  ['strike distance before closeness to 0.40',{strike:101,ask:.30,bid:.29,delta:.45},{strike:102,ask:.30,bid:.29,delta:.40},{},'first','first'],
  ['volume before cheaper ask',{strike:101,expiry:'2026-12-18',ask:.50,bid:.48,delta:.42,volume:500},{strike:101,expiry:'2026-12-21',ask:.50,bid:.48,delta:.42,volume:25},{},'first','first'],
  ['low-theta user preference',{strike:101,expiry:'2026-12-18',ask:.50,bid:.48,delta:.42,volume:30,theta:-.09},{strike:101,expiry:'2026-12-21',ask:.50,bid:.48,delta:.42,volume:30,theta:-.01},{prefer_low_theta:true},'second','second'],
  ['range excludes lower-priced contract',{strike:101,ask:.30,bid:.29,delta:.42},{strike:102,ask:.86,bid:.85,delta:.42},{min:.50,max:1},'second','second'],
  ['same request without isolated uncapped range marker',{strike:101,ask:.30,bid:.29,delta:.42},{strike:102,ask:.86,bid:.85,delta:.42},{min:.50,max:1,qa:false},'second','second'],
 ];
 for (const [name,a,b,opts,prod,priv] of cases){let r=parity(a,b,opts);console.log('PARITY',name,r.prod===r.private?'MATCH':'MISMATCH',r.status);assert.equal(r.prod,r[prod]);assert.equal(r.private,priv?r[priv]:null);}
});
test('inclusive dashboard ask limits, duplicate defense and independent tickers',()=>{
 const low={strike:101,ask:.10,bid:.09,delta:.40}, high={strike:102,ask:1,bid:.99,delta:.40};
 for(const [min,max,which] of [[.10,.10,'first'],[1,1,'second'],[.11,.99,null]]){
  const q=parity(low,high,{min,max});assert.equal(q.prod,which?q[which]:null);assert.equal(q.private,q.prod);
 }
 const baseSetup={...row,qualification_reasons:[],qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:true}};
 const d=discovery();const s={...snapshot,candidates:[baseSetup,{...baseSetup,ticker:'ELSE'}]};
 const a=reviewDiscoveredPool(batch,s,d,pack(),'FIX','week',{ask_min:.1,ask_max:1},now);
 const e={...ident,ticker:'ELSE',occ_symbol:'ELSE261218C00101000'};
 const d2={...discovery([e]),scan:{...d.scan,ticker:'ELSE'}};
 const o2={...o,instrument:{...o.instrument,chain_symbol:'ELSE'}};
 const b2={...batch,trigger_stops:{rows:[...batch.trigger_stops.rows,{ticker:'ELSE',passed:true,screened:0,published:0}]}};
 const b=reviewDiscoveredPool(b2,s,d2,pack([o2]),'ELSE','week',{ask_min:.1,ask_max:1},now);
 assert.equal(a.researchLeader.occ_symbol,ident.occ_symbol);assert.equal(b.researchLeader.occ_symbol,e.occ_symbol);
 assert.equal(reviewDiscoveredPool(batch,s,{...d,complete:false},pack(),'FIX','week',{ask_min:.1,ask_max:1},now).researchLeader,null);
 assert.equal(reviewDiscoveredPool(batch,s,d,pack([o,o]),'FIX','week',{ask_min:.1,ask_max:1},now).researchLeader,null);
 assert.equal(reviewDiscoveredPool(batch,s,d,pack(),'FIX','week',{ask_min:.1,ask_max:1},now+61000).researchLeader,null);
});
test('equal delta/spread/distance uses larger volume before identifier',()=>{
 const a={strike:101,expiry:'2026-12-18',ask:.50,bid:.48,delta:.42,volume:25},b={strike:101,expiry:'2026-12-21',ask:.50,bid:.48,delta:.42,volume:500};
 const q=parity(a,b);assert.equal(q.prod,q.second);assert.equal(q.private,q.second);
});

test('pool only uses isolated research and leaves caller batch untouched',()=>{
 const s={...snapshot,candidates:[{...row,qualification_reasons:[],qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:true}}]};
 const implicit={...batch,qa_ask_range:undefined};
 const before=JSON.stringify(implicit);
 assert.equal(reviewDiscoveredPool({...implicit,environment:'production'},s,discovery(),pack(),'FIX','week',{ask_min:.1,ask_max:1},now).status,'ISOLATED_RESEARCH_ONLY');
 const premium=pack([{...o,quote:{...o.quote,bid_price:.85,ask_price:.86}}]);
 assert.equal(reviewDiscoveredPool(implicit,s,discovery(),premium,'FIX','week',{ask_min:.1,ask_max:1},now).status,'RESEARCH_LEADER');
 assert.equal(JSON.stringify(implicit),before);
});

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
test('Alpaca identity remains unpriced; exact fresh Robinhood quote drives editable ask filter',()=>{
 const h=buildDiscoveryHandoff(batch,snapshot,discovery(),'FIX','week',now);
 assert.equal(h.offers.length,1);
 assert.equal(h.offers[0].ask,undefined);
 assert.deepEqual(check(),{status:'REVIEWED',checked:1,priceMatches:1,imported:1});
 assert.equal(check({range:{ask_min:.10,ask_max:.20}}).priceMatches,0);
 assert.equal(check({mode:'today'}).status,'DISCOVERY_SCAN_MISMATCH');
});
test('rejects provider quote fields, wrong OCC identity and partial coverage',()=>{
 assert.equal(check({d:discovery([{...ident,ask:.25}])}).status,'INVALID_DISCOVERY_IDENTITY');
 assert.equal(check({d:discovery([{...ident,strike:102}])}).status,'INVALID_DISCOVERY_IDENTITY');
 assert.equal(check({d:discovery([ident,ident])}).status,'DUPLICATE_DISCOVERY_IDENTITY');
 assert.equal(check({d:discovery([],false)}).status,'DISCOVERY_COVERAGE_INCOMPLETE');
});
test('old, unbound or too-late discovery cannot be replayed on a fresh trigger',()=>{
 const d=discovery();
 for(const scan of [undefined,{...d.scan,revision:'b'.repeat(40)},{...d.scan,discovered_at:iso(now+1)},
   {...d.scan,discovered_at:iso(now-16000)},{...d.scan,bar_end:iso(now-20000)}]){
  assert.equal(check({d:{...d,scan}}).status,'DISCOVERY_SCAN_MISMATCH');
 }
});
test('same-day puts must match a downward trigger and exact put Greeks',()=>{
 const down={...row,direction:'DOWN'};
 const d=discovery([{...ident,expiry:'2026-12-17',side:'put',occ_symbol:'FIX261217P00101000'}]);
 d.scan.mode='today';
 const obs={...o,instrument:{...o.instrument,expiration_date:'2026-12-17',type:'put',sellout_datetime:'2026-12-17T20:45:00Z'},quote:{...o.quote,delta:-.4}};
 assert.equal(check({d,mode:'today',p:pack([obs]),snapshot:{...snapshot,candidates:[down]}}).priceMatches,1);
 assert.equal(check({d,mode:'today'}).status,'INVALID_DISCOVERY_IDENTITY');
});
test('rejects unrelated evidence and keeps existing freshness and quality gates',()=>{
 assert.equal(check({p:pack([{...o,instrument:{...o.instrument,strike_price:'102'}}])}).status,'NOT_DISCOVERED_EXACT_CONTRACT');
 assert.equal(check({now:now+61000}).checked,0);
 assert.equal(check({p:pack([{...o,quote:{...o.quote,bid_size:0}}])}).checked,0);
 assert.equal(check({snapshot:{...snapshot,scan_id:'test-other'}}).status,'SCAN_NOT_CURRENT');
 assert.equal(check({snapshot:{...snapshot,candidates:[{...row,setup_qualified:false}]}}).status,'STOCK_NOT_READY');
});

import {mountOnDemandQuotePanel} from '../alpaca-quote-panel.js';
test('test panel binds discovery and stock snapshot before checking local Robinhood evidence',async()=>{
 const nodes=new Map(),calls=[],downloads=[];let current=now,tick;
 const make=()=>({value:'',textContent:'',disabled:false,replaceChildren(...x){this.value=x[0]?.value||'';}});
 const get=k=>{if(!nodes.has(k))nodes.set(k,make());return nodes.get(k);};
 const b={...batch,format:'candidate-identities-v1',selection_policy:'private-delta-handoff-v2',max_per_ticker:2,
   included_contracts:0,total_contracts:0,qualifying_contracts:0,omitted_contracts:0};
 mountOnDemandQuotePanel({getElementById:get,createElement:make},{hostname:'0dte-options-command-center-test.h69htk56cq.workers.dev',
  now:()=>current,setInterval:f=>{tick=f;},download:f=>downloads.push(f),
  fetch:async(url,options)=>{assert.equal(options?.body,undefined);calls.push(url);
    return Response.json(calls.length===1?{format:'isolated-quote-packet-v1',revision:b.scan_revision,batch:b,health:b}:snapshot);}
 });
 await get('load').onclick();
 for(const [k,v] of [['manual-symbol','FIX'],['manual-expiry','week'],['manual-min','.10'],['manual-max','1.00']])get(k).value=v;
 get('alpaca-discovery-file').files=[{size:100,text:async()=>JSON.stringify(discovery())}];
 await get('alpaca-discovery-file').onchange();
 assert.match(get('alpaca-discovery-result').textContent,/1 discovery identities loaded/);
 assert.equal(calls.length,2);
 assert.match(calls[1],new RegExp('/'+'b'.repeat(40)+'/data/'));
 assert.equal(get('alpaca-download').disabled,false);
 current=now-2500; // Download after discovery, before the quote receipt.
 get('alpaca-download').onclick();
 current=now;
 assert.equal(downloads[0].format,'on-demand-exact-candidate-v1');
 get('manual-fallback-file').files=[{size:100,text:async()=>JSON.stringify(pack())}];
 await get('manual-fallback-file').onchange();
 assert.match(get('manual-fallback-result').textContent,/1 matched the ask range/);
 assert.equal(calls.length,2,'no stock fetch in the quote window');
 get('manual-max').value='.20';
 get('manual-max').onchange();
 assert.match(get('manual-fallback-result').textContent,/0 matched the ask range/);
 get('manual-max').value='1.00';
 get('manual-max').onchange();
 assert.match(get('manual-fallback-result').textContent,/1 matched the ask range/);
 current+=61000;tick();
 assert.match(get('manual-fallback-result').textContent,/more than 60 seconds old/);
 assert.equal(calls.length,2,'expiry and filter changes never contact providers');
 current=now;
 const f=pack([{...o,instrument:{...o.instrument,strike_price:'102'}}]);
 get('manual-fallback-file').files=[{size:100,text:async()=>JSON.stringify(f)}];
 await get('manual-fallback-file').onchange();
 assert.match(get('manual-fallback-result').textContent,/does not match the downloaded request/);
});


test('downloaded request contains only the selected listed identity and its scan context',()=>{
 const f=discoveryQuoteRequest(batch,snapshot,discovery(),'FIX','week',ident.occ_symbol,now);
 assert.equal(f.scan_id,scan_id);
 assert.deepEqual(f.candidates,[{ticker:'FIX',options:[{contract_id:ident.occ_symbol,
   expiry:ident.expiry,side:'call',strike:101}]}]);
 assert.throws(()=>discoveryQuoteRequest(batch,snapshot,discovery(),'FIX','week','UNRELATED',now),/SELECT_EXACT/);
});

import {reviewDiscoveredPool} from '../alpaca-reviewed-pool.js';
test('research pool abstains on incomplete evidence and reuses the existing quote quality/price limits',()=>{
 const ready={...snapshot,candidates:[{...row,qualification_reasons:[],
  qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:true}}]};
 const fig=(d=discovery(),f=pack(),ask_max=1,t=now)=>reviewDiscoveredPool(batch,ready,d,f,'FIX','week',{ask_min:.10,ask_max},t);
 assert.equal(fig(discovery([ident],false)).status,'DISCOVERY_INCOMPLETE');
 assert.equal(fig(discovery([ident,{...ident,strike:'102',occ_symbol:'FIX261218C00102000'}])).status,'QUOTE_COVERAGE_INCOMPLETE');
 assert.equal(fig(discovery(),pack(),.20).status,'NO_CONTRACT_PASSED');
 const premium=pack([{...o,quote:{...o.quote,bid_price:.85,ask_price:.86}}]);
 assert.equal(fig(discovery(),premium,.99).status,'RESEARCH_LEADER');
 assert.equal(fig(discovery(),premium,.85).status,'NO_CONTRACT_PASSED');
 assert.equal(fig(discovery(),pack([{...o,quote:{...o.quote,delta:.70}}])).status,'NO_CONTRACT_PASSED');
 assert.equal(fig(discovery(),pack(),1,now+61000).status,'QUOTE_COVERAGE_INCOMPLETE');
 const leader=fig();
 assert.equal(leader.status,'RESEARCH_LEADER');
 assert.equal(leader.researchLeader.occ_symbol,ident.occ_symbol);
 assert.equal(leader.strict_capture_ready,false);
 assert.equal(leader.eligibility_effect,'NONE');
});

test('the complete research cohort ranks only the selected ticker and rejects duplicate or stale sibling evidence',()=>{
 const sibling={...ident,occ_symbol:'FIX261218C00102000',strike:'102'};
 const id2='33333333-3333-4333-8333-333333333333';
 const o2={...o,instrument:{...o.instrument,id:id2,strike_price:'102'},quote:{...o.quote,instrument_id:id2,bid_price:.39,ask_price:.40,delta:.41}};
 const ready={...snapshot,candidates:[{...row,qualification_reasons:[],
  qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,acceleration_confirmed:true}}, {...row,ticker:'ELSE'}]};
 const f=os=>reviewDiscoveredPool(batch,ready,discovery([ident,sibling]),pack(os),'FIX','week',{ask_min:.10,ask_max:1},now);
 const lessCentral={...o,quote:{...o.quote,delta:.46}};
 assert.equal(f([lessCentral,o2]).researchLeader.occ_symbol,sibling.occ_symbol);
 assert.equal(f([lessCentral,o2,o2]).status,'QUOTE_MISMATCH');
 assert.equal(f([lessCentral,{...o2,quote:{...o2.quote,updated_at:iso(now-61000)}}]).researchLeader,null);
 assert.equal(f([lessCentral,{...o2,instrument:{...o2.instrument,chain_symbol:'ELSE'}}]).status,'QUOTE_MISMATCH');
});

test('a reported complete pool must account for every identified contract before ranking',()=>{
 const ready={...snapshot,candidates:[{...row,qualification_reasons:[],
  qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:true}}]};
 const review=d=>reviewDiscoveredPool(batch,ready,d,pack(),'FIX','week',{ask_min:.10,ask_max:1},now);
 assert.equal(review({...discovery(),identified:1}).status,'RESEARCH_LEADER');
 for(const identified of [0,2,21,'1',null,undefined]){
  const r=review({...discovery(),identified});
  assert.equal(r.status,'DISCOVERY_INCOMPLETE');
  assert.equal(r.researchLeader,null);
 }
 const outside={...ident,strike:'104',occ_symbol:'FIX261218C00104000'};
 assert.equal(review({...discovery([ident,outside]),identified:2}).status,'DISCOVERY_INCOMPLETE');
});

test('two strikes cannot share a Robinhood instrument even with matching quote IDs',()=>{
 const ready={...snapshot,candidates:[{...row,qualification_reasons:[],
  qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:true}}]};
 const second={...ident,occ_symbol:'FIX261218C00102000',strike:'102'};
 const d={...discovery([ident,second]),identified:2};
 const brokerId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const obs=(key,strike,ask)=>({...o,instrument:{...o.instrument,id:key,strike_price:strike},
  quote:{...o.quote,instrument_id:key,bid_price:ask-.02,ask_price:ask}});
 const a=obs(brokerId,'101',.26),b=obs(id,'102',.34);
 const review=os=>reviewDiscoveredPool(batch,ready,d,pack(os),'FIX','week',{ask_min:.10,ask_max:1},now);
 for(const os of [[a,b],[b,a]])assert.equal(review(os).researchLeader.occ_symbol,second.occ_symbol);
 for(const key of [brokerId,brokerId.toUpperCase()]){
  const alias=obs(key,'102',.34);
  for(const os of [[a,alias],[alias,a]]){
   const r=review(os);
   assert.equal(r.status,'QUOTE_MISMATCH');
   assert.equal(r.researchLeader,null);
  }
 }
});


// Technical transfer checks use synthetic contracts, not retrospective recommendation evidence.
import {buildTechnicalHandoff,technicalQuoteRequest,reviewTechnicalHandoff} from '../alpaca-discovery-handoff.js';
import {projectCandidates} from '../private-candidates.js';
function technicalFixture(){
 const id='test-1234', row2={...row,setup_qualified:false,trigger_crossed:true,
  qualification_checks:{current_session_data:true,direction_confirmed:true,momentum_confirmed:true,catalyst_confirmed:false},
  option_route:'ALPACA_ON_DEMAND',chain_status:'NOT_SCANNED',chain_attempted:false,chain_stop_reason:'DEFERRED_TO_ALPACA_ON_DEMAND',options:[]};
 const s={...snapshot,scan_id:id,option_route:'ALPACA_ON_DEMAND',candidates:[row2]};
 const b={...projectCandidates(s,{environment:'isolated_test',includeStopReasons:true}),scan_revision:batch.scan_revision,
  session_open_at:batch.session_open_at,session_close_at:batch.session_close_at};
 const d={...discovery(),format:'alpaca-technical-discovery-v1',scan:{...discovery().scan,scan_id:id,purpose:'technical_transfer_only'}};
 const p=pack([{...o,scan_id:id}]), at=now-2500;
 const req=technicalQuoteRequest(b,s,d,'FIX','week',ident.occ_symbol,at);
 return {s,b,d,p,at,req,row2};
}
test('technical mode cannot turn a real crossing into a strict stock pick',()=>{
 const {s,b,d,p,at,req,row2}=technicalFixture();
 const result=reviewTechnicalHandoff(b,s,d,p,'FIX','week',req,at,{ask_min:.1,ask_max:1},now);
 assert.equal(result.status,'TECHNICAL_QUOTE_MATCHED');
 assert.equal(result.strict_capture_ready,false);
 assert.equal(result.ranking_effect,'NONE');
 assert.equal(result.eligibility_effect,'NONE');
 assert.equal(row2.setup_qualified,false);
 assert.equal(b.trigger_stops.rows[0].passed,false);
 assert.equal(b.trigger_stops.rows[0].technical_bar_end,row2.bar_end);
 assert.equal(projectCandidates(s).trigger_stops,undefined);
 assert.equal(reviewDiscoveryHandoff(b,s,d,p,'FIX','week',{ask_min:.1,ask_max:1},now).status,'STOCK_NOT_READY');
 assert.equal(reviewTechnicalHandoff(b,s,d,p,'FIX','week',req,at,{ask_min:.1,ask_max:.2},now).priceMatches,0);
});
test('technical handoff rejects noncrossing, unbound purpose, wrong identity, stale stock and stale quote',()=>{
 const {s,b,d,p,at,req,row2}=technicalFixture();
 const check=({batch=b,snapshot=s,discovery=d,file=p,request=req,requestAt=at,time=now}={})=>
  reviewTechnicalHandoff(batch,snapshot,discovery,file,'FIX','week',request,requestAt,{ask_min:.1,ask_max:1},time);
 assert.equal(check({snapshot:{...s,candidates:[{...row2,trigger_crossed:false}]}}).status,'TECHNICAL_TRIGGER_NOT_READY');
 assert.equal(check({discovery:{...d,format:'alpaca-discovery-only-v1'}}).status,'INVALID_DISCOVERY');
 assert.equal(check({request:{...req,purpose:'strict'}}).status,'TECHNICAL_EXACT_REQUEST_MISMATCH');
 assert.equal(check({file:pack([{...p.observations[0],instrument:{...o.instrument,strike_price:102}}])}).status,'NOT_DISCOVERED_EXACT_CONTRACT');
 assert.equal(check({file:{...p,observations:[p.observations[0],p.observations[0]]}}).status,'INVALID_FILE');
 assert.equal(check({time:now+61000}).status,'TECHNICAL_QUOTE_NOT_VERIFIED');
 assert.equal(check({time:Date.parse(row2.bar_end)+480001}).checked,0);
});
test('technical-only dashboard requires pin, clears on purpose change, and never marks strict capture',async()=>{
 const {s,b,d,p,at}=technicalFixture();let current=now,tick;
 const nodes=new Map(),calls=[],downloads=[];
 const make=()=>({value:'',textContent:'',disabled:false,replaceChildren(...x){this.value=x[0]?.value||'';}});
 const get=k=>{if(!nodes.has(k))nodes.set(k,make());return nodes.get(k);};
 mountOnDemandQuotePanel({getElementById:get,createElement:make},{hostname:'0dte-options-command-center-test.h69htk56cq.workers.dev',
  now:()=>current,setInterval:f=>tick=f,download:f=>downloads.push(f),
  fetch:async url=>{calls.push(url);return Response.json(calls.length===1?{format:'isolated-quote-packet-v1',revision:b.scan_revision,batch:b,health:b}:s);}
 });
 await get('load').onclick();
 for(const [k,v] of [['manual-symbol','FIX'],['manual-expiry','week'],['manual-min','.10'],['manual-max','1.00'],['qa-purpose','strict']])get(k).value=v;
 get('manual-symbol').onchange();
 assert.equal(get('alpaca-discovery-file').disabled,true);
 get('qa-purpose').value='technical_transfer_only';get('qa-purpose').onchange();
 assert.equal(get('alpaca-discovery-file').disabled,false);
 assert.equal(get('manual-fallback-file').disabled,true);
 get('alpaca-discovery-file').files=[{size:100,text:async()=>JSON.stringify(d)}];
 await get('alpaca-discovery-file').onchange();
 assert.equal(get('alpaca-download').disabled,false);
 assert.equal(calls.length,2);
 current=at;get('alpaca-download').onclick();current=now;
 assert.equal(downloads[0].purpose,'technical_transfer_only');
 get('manual-fallback-file').files=[{size:100,text:async()=>JSON.stringify(p)}];await get('manual-fallback-file').onchange();
 assert.match(get('manual-fallback-result').textContent,/TECHNICAL ONLY: 1 exact fresh quote matched/);
 assert.match(get('manual-fallback-result').textContent,/no strategy qualification or 5\/10\/15 credit/);
 assert.equal(calls.length,2);
 const wide=pack([{...p.observations[0],quote:{...o.quote,bid_price:1.15,ask_price:1.45}}]);
 get('manual-fallback-file').files=[{size:100,text:async()=>JSON.stringify(wide)}];
 await get('manual-fallback-file').onchange();
 const result=()=>get('manual-fallback-result').textContent;
 assert.match(result(),/TECHNICAL ONLY: quote not verified/);
 assert.match(result(),/bid.ask spread exceeds/i);
 assert.match(result(),/No qualifying session credit/);
 assert.doesNotMatch(result(),/matched|stale|older than/i);
 const timeline=get('transfer-timing').textContent;
 assert.match(timeline,/Quote review finished · technical only · bid.ask spread exceeds/i);
 assert.doesNotMatch(timeline,/FIX|1\.15|1\.45|test-1234|22222222/);
 current=now+61000;tick();
 assert.match(result(),/TECHNICAL ONLY: quote not verified/);
 assert.match(result(),/older than 60 seconds/i);
 assert.equal(get('transfer-timing').textContent,timeline);
 assert.equal(calls.length,2);
 get('qa-purpose').value='strict';get('qa-purpose').onchange();assert.equal(get('manual-fallback-file').disabled,true);
});

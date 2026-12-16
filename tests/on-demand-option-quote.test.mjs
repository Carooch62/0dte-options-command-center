import assert from 'node:assert/strict';
import test from 'node:test';
import {quoteOnlyResearchPack} from '../quote-review-bridge.js';
import {scanIsFresh,stockBarDeadline,quoteSubjects,exactQuoteRequestFile,acceptOnDemandQuotePack,reviewOnDemandQuote} from '../on-demand-option-quote.js';
import {mountOnDemandQuotePanel,triggerStopText} from '../on-demand-option-quote-panel.js';
const now=Date.parse('2026-12-14T17:00:15Z'), iso=t=>new Date(t).toISOString(), id='22222222-2222-4222-8222-222222222222';
const expiry='2026-12-18', scan_id='test-review';
const instrument={id,chain_symbol:'TEST',expiration_date:expiry,type:'call',strike_price:'100',state:'active',tradability:'tradable',
 trade_value_multiplier:100,sellout_datetime:'2026-12-18T20:45:00Z'};
const batch={format:'candidate-identities-v1',selection_policy:'private-delta-handoff-v2',
 environment:'isolated_test',market_session:'OPEN',scan_id,scan_revision:'a'.repeat(40),generated_at:iso(now-9000),
 session_open_at:'2026-12-14T14:30:00Z',session_close_at:'2026-12-14T21:00:00Z',
 max_per_ticker:2,included_contracts:1,total_contracts:1,qualifying_contracts:1,omitted_contracts:0,
 qa_ask_range:{ask_min:0,ask_max:null},candidates:[{ticker:'TEST',options:[{contract_id:'TEST:2026-12-18:call:100.0',
  expiry,side:'call',strike:100,scanner_ask:1.86,setup_context:{bar_end:iso(now-15000)}}]}]};
const [x]=quoteSubjects(batch);
const q={instrument_id:id,updated_at:iso(now-2000),bid_price:1.85,ask_price:1.86,bid_size:3,ask_size:4,delta:.4,theta:-.05};
const o={instrument,quote:q,received_at:iso(now-1000),scan_id};
const pack=(observations=[o])=>({format:'robinhood-research-v1',coverage_mode:'observations_only',accounts:[],bars:[],retrieved_at:iso(now),observations});
const check=(observations=[o],b=batch,t=now)=>reviewOnDemandQuote(b,x.selector,acceptOnDemandQuotePack(pack(observations)),t);
test('existing private quote-only export round trips for one selected test candidate',()=>{
 const request=exactQuoteRequestFile(batch,x.selector,now);
 assert.equal(request.scan_revision,batch.scan_revision);
 assert.equal(request.candidates[0].options[0].strike,100);
 assert.ok(!JSON.stringify(request).includes(id));
 const input=quoteOnlyResearchPack(request,[o],[{contract_id:x.contract_id,observed_at:q.updated_at,received_at:o.received_at,
  bid:q.bid_price,ask:q.ask_price,bid_size:3,ask_size:4,delta:.4,theta:-.05}],iso(now));
 const res=reviewOnDemandQuote(batch,x.selector,acceptOnDemandQuotePack(input),now);
 assert.equal(res.status,'FRESH_QUOTE_MATCHED');assert.equal(res.quote.theta,-.05);
 assert.equal(res.quote.observed_at,q.updated_at);
 assert.equal(res.eligibility_effect,'NONE');
 assert.ok(!JSON.stringify(res).includes(id));
});
test('mismatched, ambiguous, missing scan binding, and conflicting receipts fail closed',()=>{
 assert.deepEqual(check([{...o,scan_id:'test-other'}]).reasons,['QUOTE_NOT_TIED_TO_THIS_SCAN']);
 assert.deepEqual(check([{...o,instrument:{...instrument,strike_price:'100.5'}}]).reasons,['NO_CONTRACT_MATCH']);
 const other='33333333-3333-4333-8333-333333333333';
 assert.deepEqual(check([o,{...o,instrument:{...instrument,id:other},quote:{...q,instrument_id:other}}]).reasons,['AMBIGUOUS_CONTRACT']);
 assert.deepEqual(check([o,{...o,quote:{...q,theta:-.02}}]).reasons,['CONFLICTING_QUOTE_OBSERVATIONS']);
});
test('entry clocks, signed Greeks, size and existing quote checks are required',()=>{
 assert.equal(check([o],batch,now+60_000).status,'QUOTE_NOT_VERIFIED');
 assert.ok(check([{...o,quote:{...q,updated_at:iso(now-10200)}}]).reasons.includes('QUOTE_PREDATES_SCAN'));
 assert.ok(check([{...o,quote:{...q,updated_at:iso(now+1)}}]).reasons.includes('INVALID_QUOTE_CLOCK'));
 assert.ok(check([{...o,quote:{...q,bid_size:0,delta:-.4,theta:null}}]).reasons.includes('THETA_UNAVAILABLE'));
 assert.ok(check([{...o,quote:{...q,bid_size:0,delta:-.4,theta:null}}]).reasons.includes('SIGNED_DELTA_UNAVAILABLE'));
 assert.ok(check([{...o,quote:{...q,bid_size:0}}]).reasons.includes('MISSING_OR_ZERO_SIZE'));
 assert.ok(check([{...o,quote:{...q,bid_price:1.3}}]).reasons.includes('WIDE_SPREAD'));
 assert.equal(check([{...o,quote:{...q,delta:.67}}]).quote.delta_check,'OUTSIDE_PREFERRED_RANGE');
});
test('stock-bar countdown uses the existing cutoff and never extends the session',()=>{
 assert.equal(stockBarDeadline(batch,x.bar_end),now+465_000);
 const close=iso(now+1500);
 const shortened={...batch,session_close_at:close};
 assert.equal(stockBarDeadline(shortened,x.bar_end),now+1500);
 assert.equal(scanIsFresh(shortened,now+1500),false);
 assert.equal(stockBarDeadline(batch,null),null);
 assert.equal(stockBarDeadline(batch,iso(now+1)),null);
});
test('closed, cold, stale or non-isolated scans stay unverified',()=>{
 assert.equal(scanIsFresh({...batch,environment:'production'},now),false);
 assert.equal(check([o],{...batch,market_session:'CLOSED'}).status,'SCAN_NOT_CURRENT');
 assert.equal(check([o],batch,now+480_000).status,'SCAN_NOT_CURRENT');
 assert.throws(()=>exactQuoteRequestFile(batch,x.selector,now+480_000),/fresh isolated/);
 assert.throws(()=>acceptOnDemandQuotePack({...pack(),bars:[{}]}),/quote-only/);
 assert.throws(()=>acceptOnDemandQuotePack({...pack(),accounts:[{account_key:'private',orders:[]}]}),/quote-only/);
});
test('the panel fetches only on press, loads evidence locally and expires without polling',async()=>{
 const nodes=new Map();const make=()=>({value:'',textContent:'',disabled:false,replaceChildren(...args){this.children=args;this.value=args[0]?.value||'';}});
 const get=id=>{if(!nodes.has(id))nodes.set(id,make());return nodes.get(id);};
 let date=now, calls=[], ticks=[], downloads=[];
 const doc={getElementById:get,createElement:make};
 const env={hostname:'0dte-options-command-center-test.h69htk56cq.workers.dev',now:()=>date,
  setInterval:f=>ticks.push(f),download:f=>downloads.push(f),fetch:async path=>{
   calls.push(path);return Response.json({format:'isolated-quote-packet-v1',revision:batch.scan_revision,batch:{...batch,trigger_stops:{total:1,rows:[{ticker:'QUIET',passed:true,published:0,screened:0,rejected:{VOLUME:10}}]}},health:batch});
  }};
 mountOnDemandQuotePanel(doc,{...env,hostname:'production.invalid'});assert.equal(nodes.size,0);
 mountOnDemandQuotePanel(doc,env);
 assert.equal(calls.length,0);await get('load').onclick();
 assert.deepEqual(calls,['/data/isolated-quote-packet.json']);
 assert.equal(get('stop-rows').hidden,false);assert.match(get('stop-summary').textContent,/1 triggered/);
 const sel=get('contract');sel.value=x.selector;sel.onchange();get('download').onclick();
 assert.equal(downloads[0].candidates[0].options.length,1);
 get('quotes').files=[{size:100,text:async()=>JSON.stringify(pack())}];await get('quotes').onchange();
 assert.match(get('book').textContent,/Bid \$1\.85/);
 assert.equal(get('result').textContent,'Fresh imported quote matched');
 date+=60_000;ticks[0]();assert.equal(get('book').textContent,'');
 assert.equal(get('result').textContent,'Quote not verified');assert.equal(calls.length,1);
 date=now+366_000;ticks[0]();assert.match(get('stock-clock').textContent,/1:39 remaining/);
 date=now+465_000;ticks[0]();assert.equal(get('download').disabled,false);
 date++;ticks[0]();assert.equal(get('download').disabled,true);assert.equal(get('quotes').disabled,true);
 assert.match(get('stock-clock').textContent,/next completed 5-minute bar/);assert.equal(calls.length,1);
});

import {projectCandidates} from '../private-candidates.js';
test('isolated stop reasons identify the check without changing the selected batch',()=>{
 const base={...batch,generated_at:iso(now),candidates:[]};
 const book={...batch.candidates[0].options[0],ask:.23,dte:4,quote_valid:true,near_atm:true,usable_spread:true,volume:19,delta_ok:false,greeks_verified:false,delta:0};
 const stock=(ticker,passed,opts)=>({ticker,execution_state:'TRIGGERED',setup_qualified:passed,direction:'UP',qualification_reasons:passed?[]:['Momentum and acceleration confirmation missing'],options:opts});
 base.candidates=[stock('QUIET',true,[book]),stock('READY',true,[{...book,volume:20}]),stock('STOCK',false,[])];
 const opts={environment:'isolated_test'};
 const {trigger_stops,...actual}=projectCandidates(base,{...opts,includeStopReasons:true});
 assert.deepEqual(actual,projectCandidates(base,opts));
 assert.equal(projectCandidates(base,{includeStopReasons:true}).trigger_stops,undefined);
 assert.equal(trigger_stops.total,3);
 assert.match(triggerStopText(trigger_stops.rows[0]),/1 volume below 20 contracts/);
 assert.match(triggerStopText(trigger_stops.rows[1]),/Quote review: 1 exact contract/);
 assert.match(triggerStopText(trigger_stops.rows[2]),/Stock checks stopped here/);
 assert.match(triggerStopText({passed:true,published:0,screened:3}),/Batch limit/);
 assert.match(triggerStopText({passed:true,published:0,screened:0,rejected:{}}),/no usable contract rows/);
});

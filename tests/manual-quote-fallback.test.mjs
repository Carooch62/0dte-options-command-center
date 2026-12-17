import assert from 'node:assert/strict';
import test from 'node:test';
import {reviewManualFallback} from '../manual-quote-fallback.js';
const now=Date.parse('2026-12-17T18:20:15Z'),iso=t=>new Date(t).toISOString(),
 scan_id='test-manual-fixture',generated_at=iso(now-15000),id='22222222-2222-4222-8222-222222222222';
const batch={scan_id,generated_at,environment:'isolated_test',market_session:'OPEN',scan_revision:'a'.repeat(40),qa_ask_range:{ask_min:0,ask_max:null},
 session_open_at:'2026-12-17T14:30:00Z',session_close_at:'2026-12-17T21:00:00Z',candidates:[],
 trigger_stops:{rows:[{ticker:'FIX',passed:true,screened:0,published:0}]}};
const row={ticker:'FIX',setup_qualified:true,direction:'UP',execution_state:'TRIGGERED',bar_end:iso(now-15000),bar_complete:true,price:100,chain_status:'SOURCE_FAILURE'};
const snapshot={scan_id,generated_at,market_session:'OPEN',candidates:[row]};
const o={scan_id,received_at:iso(now-1000),instrument:{id,chain_symbol:'FIX',expiration_date:'2026-12-18',type:'call',strike_price:'101',
 state:'active',tradability:'tradable',trade_value_multiplier:100,sellout_datetime:'2026-12-18T20:45:00Z'},
 quote:{instrument_id:id,updated_at:iso(now-2000),bid_price:.24,ask_price:.26,bid_size:4,ask_size:6,delta:.4,theta:-.05,volume:25}};
const pack=(observations=[o])=>({format:'robinhood-research-v1',coverage_mode:'observations_only',accounts:[],bars:[],retrieved_at:iso(now),observations});
const check=(p=pack(),opts={})=>reviewManualFallback(opts.batch??batch,opts.snapshot??snapshot,p,'FIX',opts.mode??'week',opts.range??{ask_min:.10,ask_max:1},opts.at??now);
test('checks a manual quote on a passed stock even when public candidate count is zero',()=>{
 assert.deepEqual(check(),{status:'REVIEWED',checked:1,priceMatches:1,imported:1});
 assert.equal(check(pack(),{mode:'today'}).checked,0);
 assert.equal(check(pack(),{range:{ask_min:.1,ask_max:.20}}).priceMatches,0);
});
test('a different scanner run or unqualified stock can never start a fallback check',()=>{
 assert.equal(check(pack(),{snapshot:{...snapshot,scan_id:'test-other'}}).status,'SCAN_NOT_CURRENT');
 assert.equal(check(pack(),{snapshot:{...snapshot,candidates:[{...row,bar_complete:false}]}}).status,'STOCK_NOT_READY');
 assert.equal(check(pack(),{snapshot:{...snapshot,candidates:[{...row,chain_status:'SUCCESS'}]}}).status,'STOCK_NOT_READY');
});
test('stale quotes, broken books and scan mismatches fail closed',()=>{
 assert.equal(check(pack(),{at:now+61000}).checked,0);
 assert.equal(check(pack([{...o,quote:{...o.quote,bid_size:0}}])).checked,0);
 assert.equal(check(pack([{...o,scan_id:'test-other'}])).status,'MISMATCH');
 assert.equal(check(pack([o,o])).status,'MISMATCH');
});

import {mountOnDemandQuotePanel} from '../on-demand-option-quote-panel.js';
test('the dashboard can review an imported quote with an empty Nasdaq picker without uploading the file',async()=>{
 const nodes=new Map(),requests=[];
 const make=()=>({value:'',textContent:'',disabled:false,replaceChildren(...args){this.value=args[0]?.value||'';}});
 const get=id=>{if(!nodes.has(id))nodes.set(id,make());return nodes.get(id);};
 const b={...batch,format:'candidate-identities-v1',selection_policy:'private-delta-handoff-v2',
  max_per_ticker:2,included_contracts:0,total_contracts:0,qualifying_contracts:0,omitted_contracts:0};
 mountOnDemandQuotePanel({getElementById:get,createElement:make},{
  hostname:'0dte-options-command-center-test.h69htk56cq.workers.dev',now:()=>now,setInterval:()=>{},
  download:()=>assert.fail('Fallback does not export a scanner candidate'),
  fetch:async(path,options)=>{
   assert.equal(options?.body,undefined);requests.push(path);
   return Response.json(requests.length===1?{format:'isolated-quote-packet-v1',revision:b.scan_revision,batch:b,health:b}:snapshot);
  },
 });
 assert.equal(get('manual-fallback-file').disabled,true);
 await get('load').onclick();
 assert.equal(get('quotes').disabled,true);
 assert.equal(get('manual-fallback-file').disabled,false);
 for(const [key,value] of [['manual-symbol','FIX'],['manual-expiry','week'],['manual-min','.10'],['manual-max','1.00']])get(key).value=value;
 get('manual-fallback-file').files=[{size:100,text:async()=>JSON.stringify(pack())}];
 await get('manual-fallback-file').onchange();
 assert.match(get('manual-fallback-result').textContent,/1 of 1 imported quotes passed.*1 matched.*not a full chain or scanner suggestion/);
 assert.equal(requests.length,2);
 assert.match(requests[1],/test\/post-20261119\/data\/market-dashboard-today\.json$/);
});

import test from 'node:test';import assert from 'node:assert/strict';
import {optionIdentity,privateQuoteUrl,quoteSignInUrl,fetchOptionQuote,optionQuoteView,matchingQuoteFills,discoveryMatchesScan} from '../dashboard-option-quotes.js';
const c={ticker:'TEST',contract_id:'TEST261120C00100000',side:'call',expiry:'2026-11-20',strike:100};
const id='22222222-2222-4222-8222-222222222222',at='2026-11-19T18:00:00Z',now=Date.parse(at);
const i={id,chain_symbol:'TEST',type:'call',expiration_date:c.expiry,strike_price:'100',state:'active',tradability:'tradable',trade_value_multiplier:100,sellout_datetime:'2026-11-20T20:45:00Z'};
function reader(overrides={}){const calls=[];return {calls,read:async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return url.endsWith('/resolve')?overrides.resolve??{results:[{status:'EXACT_METADATA_MATCH',contract:c,instrument:i}]}:overrides.quotes??{received_at:at,observations:[{quote:{instrument_id:id,bid_price:'.19',ask_price:'.20',updated_at:at}}]};}};}
test('handoff has only bounded exact identity on the fixed private dashboard',()=>{
 assert.deepEqual(optionIdentity(c),c);const u=new URL(privateQuoteUrl({...c,access_token:'NEVER'}));assert.equal(u.hostname,'0dte-options-command-center.h69htk56cq.workers.dev');assert.ok(!u.href.includes('NEVER'));
 for(const bad of [{...c,strike:null},{...c,expiry:'2026-99-99'},{...c,side:'stock'},{...c,ticker:'<script>'},{...c,contract_id:''}])assert.throws(()=>optionIdentity(bad));
});
test('exact metadata resolves before fetching only that instrument; no source mutation',async()=>{
 const r=reader(),before=JSON.stringify(c),p=await fetchOptionQuote(c,r.read);assert.equal(r.calls.length,2);assert.deepEqual(r.calls[1].body,{kind:'option',instrument_ids:[id]});assert.equal(JSON.stringify(c),before);
 const v=optionQuoteView(p,now);assert.equal(v.status,'FRESH QUOTE · CHECKS PASSED');assert.equal(v.bid,.19);assert.equal(v.ask,.20);assert.ok(Math.abs(v.midpoint-.195)<1e-9);
 assert.equal(optionQuoteView(p,now+61000).status,'STALE QUOTE');
});
test('wrong or ambiguous metadata blocks quote requests',async()=>{
 for(const result of [{status:'AMBIGUOUS_MATCH',contract:c,instrument:i},{status:'EXACT_METADATA_MATCH',contract:{...c,side:'put'},instrument:i},{status:'EXACT_METADATA_MATCH',contract:c,instrument:{...i,strike_price:101}}]){const r=reader({resolve:{results:[result]}});await assert.rejects(()=>fetchOptionQuote(c,r.read));assert.equal(r.calls.length,1);}
});
test('missing and mismatched quote identity cannot become a price',async()=>{
 for(const observations of [[],[{quote:{instrument_id:'WRONG'}}],[{quote:{instrument_id:id}},{quote:{instrument_id:id}}]]){const r=reader({quotes:{received_at:at,observations}});await assert.rejects(()=>fetchOptionQuote(c,r.read));}
});
test('unknown/future source clocks and invalid books never pass freshness checks',async()=>{
 for(const quote of [{instrument_id:id,bid_price:'.19',ask_price:'.20'},{instrument_id:id,bid_price:'.19',ask_price:'.20',updated_at:'2026-11-19T18:01:00Z'},{instrument_id:id,bid_price:'.21',ask_price:'.20',updated_at:at}]){
 const r=reader({quotes:{received_at:at,observations:[{quote}]}});const v=optionQuoteView(await fetchOptionQuote(c,r.read),now);assert.notEqual(v.status,'FRESH QUOTE · CHECKS PASSED');if(quote.bid_price==='.21')assert.equal(v.midpoint,null);
 }
});

test('fill comparison uses only exact open local positions without modifying them',()=>{
 const t={ticker:c.ticker,contract:c.contract_id,expiry:c.expiry,entry:.2,exit:null},trades=[t,{...t,contract:'OTHER'},{...t,expiry:'2026-12-01'},{...t,exit:.3},{...t,entry:null}],before=JSON.stringify(trades);
 assert.deepEqual(matchingQuoteFills(c,trades),[t]);assert.equal(JSON.stringify(trades),before);
});

test('private sign-in link preserves only selected option identity and returns to dashboard',()=>{
 const u=new URL(quoteSignInUrl({...c,access_token:'NEVER'}),'https://example.test');
 assert.equal(u.pathname,'/private/plaid/robinhood/sign-in');const back=new URL(u.searchParams.get('return_to'),u.origin);
 assert.equal(back.pathname,'/dashboard_liquid.html');assert.deepEqual(JSON.parse(decodeURIComponent(back.hash.slice(10))),c);assert.ok(!u.href.includes('NEVER'));
});
test('discovery cannot label a contract verified from a different scan or stock direction',()=>{
 const snapshot={scan_id:'scan-current',generated_at:at,candidates:[{ticker:'TEST',direction:'UP'}]};
 const result={status:'VERIFIED_WATCH',scan_id:'scan-current',generated_at:at,ticker:'TEST',best:{ticker:'TEST',side:'call'}};
 assert.equal(discoveryMatchesScan(result,snapshot,'TEST'),true);
 for(const changed of [{...result,scan_id:'scan-other'},{...result,generated_at:'2026-11-19T17:55:00Z'},{...result,ticker:'OTHER'},{...result,best:{...result.best,side:'put'}},{...result,best:null}])
  assert.equal(discoveryMatchesScan(changed,snapshot,'TEST'),false);
 assert.equal(discoveryMatchesScan(result,{...snapshot,scan_id:null},'TEST'),false);
});

import {requestDashboardDiscovery} from '../dashboard-option-quotes.js';
test('passes the dashboard range to private verification and rejects old or out-of-range responses',async()=>{
 const selected={ask_min:'0.10',ask_max:'1.00'};
 const snapshot={scan_id:'scan-current',generated_at:at,candidates:[{ticker:'TEST',direction:'UP'}]};
 const result=await requestDashboardDiscovery('TEST',selected,async(path,options)=>{
  assert.equal(path,'/private/plaid/robinhood/discover');
  assert.equal(options.method,'POST');
  const {ticker,ask_range}=JSON.parse(options.body);
  assert.deepEqual(ask_range,{ask_min:.10,ask_max:1});
  return {status:'VERIFIED_WATCH',scan_id:snapshot.scan_id,generated_at:at,ticker,ask_range,best:{ticker:'TEST',side:'call',ask:1},alternates:[{ask:.65}]};
 });
 assert.equal(discoveryMatchesScan(result,snapshot,'TEST',selected),true);
 assert.equal(discoveryMatchesScan(result,snapshot,'TEST',{ask_min:.10,ask_max:.30}),false);
 assert.equal(discoveryMatchesScan({...result,best:{...result.best,ask:1.01}},snapshot,'TEST',selected),false);
 assert.equal(discoveryMatchesScan({...result,alternates:[{ask:.09}]},snapshot,'TEST',selected),false);
 assert.equal(discoveryMatchesScan({...result,ask_range:undefined},snapshot,'TEST',selected),false);
 for(const invalid of [{ask_min:'',ask_max:'1'},{ask_min:1,ask_max:.10},{ask_min:.10,ask_max:.101}]){
  await assert.rejects(requestDashboardDiscovery('TEST',invalid,()=>assert.fail('must not request an invalid range')),/valid contract ask range/);
 }
});

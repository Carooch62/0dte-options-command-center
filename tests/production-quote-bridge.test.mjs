import {rpc} from '../robinhood-live.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareProductionSuggestion} from '../production-quote-bridge.js';
import {handleProductionSuggestion} from '../production-suggestion-route.js';

const now=Date.parse('2026-12-30T17:30:00Z'),clock=()=>now;
const scan={scan_id:'scheduled-123',generated_at:'2026-12-30T17:28:00Z',market_date:'2026-12-30',
 market_session:'OPEN',session_open_at:'2026-12-30T14:30:00Z',session_close_at:'2026-12-30T21:00:00Z',
 candidates:[{ticker:'AMD',price:100,direction:'UP',bar_complete:true,bar_end:'2026-12-30T17:25:00Z',
 trigger_crossed:true,setup_qualified:true,execution_state:'TRIGGERED',
 qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:true},
 qualification_reasons:[]}]};
const input={scan_id:scan.scan_id,generated_at:scan.generated_at,ticker:'AMD',mode:'today',
 range:{ask_min:.1,ask_max:1},theta:{mode:'prefer'}};
const chain='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
const strikes=[99,100],occ=k=>'AMD261230C'+String(k*1000).padStart(8,'0');
function metadata(k){
 return {id:'provider-'+k,symbol:occ(k),underlying_symbol:'AMD',root_symbol:'AMD',type:'call',
  status:'active',style:'american',expiration_date:'2026-12-30',strike_price:String(k),tradable:true,
  size:'100',multiplier:'100',underlying_asset_id:'asset-amd',
  deliverables:[{type:'equity',symbol:'AMD',asset_id:'asset-amd',amount:'100',allocation_percentage:'100',delayed_settlement:false}]};
}
function instrument(k){
 return {id:ids[strikes.indexOf(k)],chain_id:chain,chain_symbol:'AMD',expiration_date:'2026-12-30',
  type:'call',strike_price:String(k),trade_value_multiplier:'100',state:'active',tradability:'tradable',
  sellout_datetime:'2026-12-30T20:59:00Z',underlying_type:'equity'};
}
function fixture(){
 const calls=[];let publication=structuredClone(scan),reads=0;
 const env={now:clock,
  readPublication:async()=>{reads++;calls.push('publication');return structuredClone(publication);},
  readAlpacaPage:async q=>{calls.push('alpaca');assert.equal(q.underlying_symbols,'AMD');return {option_contracts:strikes.map(metadata),next_page_token:null};},
  openBroker:async()=>{calls.push('open');return async(name,args)=>{
   calls.push(name);
   if(name==='get_option_chains')return {chains:[{id:chain,expiration_dates:['2026-12-30']}]};
   if(name==='get_option_instruments')return {instruments:[instrument(Number(args.strike_price))],next:null};
   if(name==='get_option_quotes')return {results:args.instrument_ids.map(id=>({quote:{
    instrument_id:id,bid_price:.49,ask_price:.50,bid_size:10,ask_size:12,delta:.4,theta:-.02,volume:100,
    updated_at:'2026-12-30T17:29:50Z'}}))};
   throw Error('unexpected tool');
  };}};
 return {env,calls,get reads(){return reads;},change(){publication.candidates[0].price=101;},publication};
}
test('complete Alpaca identities and exact fresh Robinhood quotes yield one per-stock review',async()=>{
 const f=fixture(),r=await prepareProductionSuggestion(input,f.env);
 assert.equal(r.status,'SUGGESTION_FOR_REVIEW');assert.equal(r.suggestion.contract_id,occ(100));
 assert.equal(r.quote_source,'Robinhood');assert.equal(r.checked,2);assert.equal(r.profit_probability,null);
 assert.equal(f.calls.filter(x=>x==='get_option_quotes').length,1);
 assert(f.calls.indexOf('alpaca')<f.calls.indexOf('open'));
 assert(!JSON.stringify(r).includes(ids[0]));
});
test('unqualified, stale, mismatched or caller-supplied identities never reach providers',async()=>{
 for(const change of [
  x=>x.publication.candidates[0].trigger_crossed=false,
  x=>x.publication.candidates[0].setup_qualified=false,
  x=>x.publication.candidates[0].bar_end='2026-12-30T17:10:00Z',
  x=>x.publication.scan_id='another'
 ]){
  const f=fixture();change(f);const r=await prepareProductionSuggestion(input,f.env);
  assert.equal(r.status,'STOCK_NOT_QUALIFIED_OR_CURRENT');assert(!f.calls.includes('alpaca'));assert(!f.calls.includes('open'));
 }
 const f=fixture();assert.equal((await prepareProductionSuggestion({...input,instrument_ids:ids},f.env)).status,'INVALID_SELECTION');assert.equal(f.calls.length,0);
});
test('partial or oversized discovery never opens the broker',async()=>{
 const f=fixture();f.env.readAlpacaPage=async()=>({option_contracts:[metadata(99)],next_page_token:undefined});
 const r=await prepareProductionSuggestion(input,f.env);assert.equal(r.status,'DISCOVERY_INCOMPLETE');assert(!f.calls.includes('open'));
});
test('scan changes before or after quote withhold output',async()=>{
 for(const when of ['alpaca','get_option_quotes']){
  const f=fixture(),a=f.env.readAlpacaPage,b=f.env.openBroker;
  f.env.readAlpacaPage=async q=>{const r=await a(q);if(when==='alpaca')f.change();return r;};
  f.env.openBroker=async()=>{const call=await b();return async(n,p)=>{const r=await call(n,p);if(n===when)f.change();return r;};};
  const r=await prepareProductionSuggestion(input,f.env);assert.equal(r.status,'SCAN_CHANGED_OR_EXPIRED');assert.equal(r.suggestion,null);
  if(when==='alpaca')assert(!f.calls.includes('open'));
 }
});
test('unmatched broker identities, missing quotes and stale prices never rank',async()=>{
 for(const change of ['identity','missing','stale']){
  const f=fixture(),open=f.env.openBroker;
  f.env.openBroker=async()=>{const call=await open();return async(n,p)=>{
   const r=await call(n,p);
   if(change==='identity'&&n==='get_option_instruments')r.instruments[0].chain_symbol='XYZ';
   if(change==='missing'&&n==='get_option_quotes')r.results.pop();
   if(change==='stale'&&n==='get_option_quotes')r.results[0].quote.updated_at='2026-12-30T17:20:00Z';
   return r;
  };};
  const r=await prepareProductionSuggestion(input,f.env);assert.equal(r.suggestion,null);
  if(change==='identity')assert(!f.calls.includes('get_option_quotes'));
 }
});
test('owner, explicit click and hosted approval gate all network activity',async()=>{
 const url='https://0dte-options-command-center.h69htk56cq.workers.dev/private/production-suggestion';
 const req=(headers={},method='POST')=>new Request(url,{method,headers:{Origin:new URL(url).origin,
  'X-Requested-With':'ProductionSuggestionReview','Content-Type':'application/json',...headers},
  ...(method==='POST'?{body:JSON.stringify(input)}:{})});
 let calls=0;const deps={verifyOwner:async()=>{calls++;return false;},openBroker:async()=>{calls++;},fetcher:async()=>{calls++;throw Error();},now:clock};
 const enabled={PRODUCTION_SUGGESTION_ROUTE_ENABLED:'true',ROBINHOOD_HOSTED_QUOTES_APPROVED:'true',ALPACA_KEY_ID:'test',ALPACA_SECRET_KEY:'test'};
 assert.equal((await handleProductionSuggestion(req(),{},deps)).status,404);assert.equal(calls,0);
 assert.equal((await handleProductionSuggestion(req({},'GET'),enabled,deps)).status,403);assert.equal(calls,0);
 assert.equal((await handleProductionSuggestion(req({Origin:'https://other.example'}),enabled,deps)).status,403);assert.equal(calls,0);
 assert.equal((await handleProductionSuggestion(req(),enabled,deps)).status,401);assert.equal(calls,1);
});
test('route uses fixed sources and returns only a reviewed leader',async()=>{
 const f=fixture(),seen=[];
 const fetcher=async url=>{
  const s=String(url);seen.push(s);
  if(s.startsWith('https://raw.githubusercontent.com/'))return Response.json(await f.env.readPublication());
  if(s.startsWith('https://paper-api.alpaca.markets/v2/options/contracts?')){
   const q=Object.fromEntries(new URL(s).searchParams);return Response.json(await f.env.readAlpacaPage(q));
  }throw Error('unexpected URL');
 };
 const url='https://0dte-options-command-center.h69htk56cq.workers.dev/private/production-suggestion';
 const request=new Request(url,{method:'POST',headers:{Origin:new URL(url).origin,'X-Requested-With':'ProductionSuggestionReview'},body:JSON.stringify(input)});
 const env={PRODUCTION_SUGGESTION_ROUTE_ENABLED:'true',ROBINHOOD_HOSTED_QUOTES_APPROVED:'true',ALPACA_KEY_ID:'test',ALPACA_SECRET_KEY:'test'};
 const response=await handleProductionSuggestion(request,env,{verifyOwner:async()=>true,openBroker:f.env.openBroker,fetcher,now:clock});
 const out=await response.json();assert.equal(out.status,'SUGGESTION_FOR_REVIEW');assert.equal(out.suggestion.ticker,'AMD');
 assert.equal(response.headers.get('Cache-Control'),'private, no-store');assert(seen.every(s=>s.startsWith('https://raw.githubusercontent.com/')||s.startsWith('https://paper-api.alpaca.markets/')));
 assert(!JSON.stringify(out).includes('test'));
});

test('time budget and quote identity changes stop before quote requests',async()=>{
 const f=fixture(),open=f.env.openBroker;let time=now;
 f.env.now=()=>time;
 f.env.openBroker=async()=>{const call=await open();return async(n,p)=>{
  const r=await call(n,p);if(n==='get_option_instruments')time=now+76000;return r;
 };};
 const r=await prepareProductionSuggestion(input,f.env);
 assert.equal(r.suggestion,null);assert(!f.calls.includes('get_option_quotes'));
});
test('overlarge complete pool cannot silently become a best-of-subset pick',async()=>{
 const f=fixture();
 f.env.readAlpacaPage=async()=>({option_contracts:Array.from({length:21},(_,n)=>{
  const k=Number((98+n*.1).toFixed(1));return metadata(k);
 }),next_page_token:null});
 const r=await prepareProductionSuggestion(input,f.env);
 assert.equal(r.status,'DISCOVERY_INCOMPLETE');assert(!f.calls.includes('open'));
});
test('price and theta filters are applied to actual quotes after discovery',async()=>{
 const f=fixture(),r=await prepareProductionSuggestion({...input,range:{ask_min:.8,ask_max:1}},f.env);
 assert.equal(r.status,'NO_CONTRACT_PASSED');assert.equal(r.suggestion,null);
 const g=fixture(),t=await prepareProductionSuggestion({...input,theta:{mode:'cap',max_pct:5}},g.env);
 assert.equal(t.status,'SUGGESTION_FOR_REVIEW');
 const h=fixture(),invalid=await prepareProductionSuggestion({...input,theta:{mode:'cap',max_pct:1}},h.env);
 assert.equal(invalid.status,'INVALID_SELECTION');assert.equal(h.calls.length,0);
});
test('broker failures do not expose provider bodies or secrets',async()=>{
 const f=fixture();f.env.openBroker=async()=>{throw Error('secret token');};
 const r=await prepareProductionSuggestion(input,f.env);
 assert.deepEqual(r,{status:'BROKER_AUTHORIZATION_REQUIRED',suggestion:null});
 assert(!JSON.stringify(r).includes('secret'));
});

test('Worker-compatible fetch blocks redirects before forwarding provider credentials',async()=>{
 const url='https://0dte-options-command-center.h69htk56cq.workers.dev/private/production-suggestion';
 for(const target of ['publication','alpaca']){
  const f=fixture(),seen=[];
  const request=new Request(url,{method:'POST',headers:{Origin:new URL(url).origin,
   'X-Requested-With':'ProductionSuggestionReview'},body:JSON.stringify(input)});
  const env={PRODUCTION_SUGGESTION_ROUTE_ENABLED:'true',ROBINHOOD_HOSTED_QUOTES_APPROVED:'true',
   ALPACA_KEY_ID:'test-key',ALPACA_SECRET_KEY:'test-secret'};
  const fetcher=async (u,options)=>{
   const req=new Request(u,options);seen.push({url:req.url,redirect:req.redirect});
   assert.equal(req.redirect,'manual');
   if((target==='publication'&&req.url.startsWith('https://raw.githubusercontent.com/'))||
      (target==='alpaca'&&req.url.startsWith('https://paper-api.alpaca.markets/')))
    return new Response(null,{status:307,headers:{Location:'https://example.invalid/credential-sink'}});
   if(req.url.startsWith('https://raw.githubusercontent.com/'))return Response.json(await f.env.readPublication());
   throw Error('unexpected destination');
  };
  const response=await handleProductionSuggestion(request,env,{verifyOwner:async()=>true,
   openBroker:f.env.openBroker,fetcher,now:clock});
  const body=await response.json();
  assert.equal(body.status,target==='publication'?'SCAN_UNAVAILABLE':'DISCOVERY_INCOMPLETE');
  assert.equal(body.suggestion,null);assert.equal(response.headers.get('Location'),null);
  assert(seen.every(x=>x.redirect==='manual'&&!x.url.includes('example.invalid')));
  assert(!f.calls.includes('open'));
 }
});

test('Robinhood RPC never follows redirects with a bearer token',async()=>{
 const original=globalThis.fetch,requests=[];
 try{
  globalThis.fetch=async(url,options)=>{
   const request=new Request(url,options);requests.push({url:request.url,redirect:request.redirect});
   return new Response(null,{status:307,headers:{Location:'https://example.invalid/credential-sink'}});
  };
  await assert.rejects(rpc('synthetic-token','initialize'),/redirect blocked/);
  assert.deepEqual(requests,[{url:'https://agent.robinhood.com/mcp/trading',redirect:'manual'}]);
 }finally{globalThis.fetch=original;}
});

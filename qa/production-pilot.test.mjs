import {runInNewContext} from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {dirname,join,resolve,relative,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {PILOT as deployedPilot,pilotOpen as deployedOpen} from '../production-pilot-window.js';

// Test the enabled path in an isolated copy even after the production window
// is disabled. Never change the deployed configuration or use real providers.
const sourceRoot=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const fixtureRoot=mkdtempSync(join(tmpdir(),'pilot-qa-'));
process.once('exit',()=>rmSync(fixtureRoot,{recursive:true,force:true}));
const copied=new Set();
function copyModule(name){
 const source=resolve(sourceRoot,name),rel=relative(sourceRoot,source);
 if(rel.startsWith('..')||!/\.(?:js|mjs)$/.test(rel))throw Error('Invalid fixture module');
 if(copied.has(rel))return;
 copied.add(rel);
 let body=readFileSync(source,'utf8');
 if(rel==='production-pilot-window.js'){
  if((body.match(/\benabled:(?:true|false)\b/g)||[]).length!==1)throw Error('Unexpected pilot config');
  body=body.replace(/\benabled:(?:true|false)\b/,'enabled:true');
  // Stable synthetic fixture clocks, independent of the proposed live window.
  if((body.match(/opens:Date\.parse\('[^']+'\)/g)||[]).length!==1||
     (body.match(/closes:Date\.parse\('[^']+'\)/g)||[]).length!==1)throw Error('Unexpected pilot clocks');
  body=body.replace(/opens:Date\.parse\('[^']+'\)/,"opens:Date.parse('2026-12-31T15:45:00Z')")
           .replace(/closes:Date\.parse\('[^']+'\)/,"closes:Date.parse('2026-12-31T16:15:00Z')");
 }
 const target=join(fixtureRoot,rel);mkdirSync(dirname(target),{recursive:true});writeFileSync(target,body);
 for(const match of body.matchAll(/(?:\bfrom\s*|\bimport\s*)['"](\.[^'"]+)['"]/g))
  copyModule(relative(sourceRoot,resolve(dirname(source),match[1])));
}
for(const name of ['production-pilot-window.js','production-quote-bridge.js',
 'production-pilot-broker.js','production-pilot-route.js','robinhood-live.js','worker.js'])copyModule(name);
const loadModule=name=>import(pathToFileURL(join(fixtureRoot,name)).href);
const {PILOT,pilotOpen}=await loadModule('production-pilot-window.js');
const {prepareProductionSuggestion,pilotCandidate}=await loadModule('production-quote-bridge.js');
const {openPilotBroker,resolvePilotContracts}=await loadModule('production-pilot-broker.js');
const {handleProductionPilot,projectOwnerQuoteReview}=await loadModule('production-pilot-route.js');
const {RobinhoodCoordinator}=await loadModule('robinhood-live.js');
test('deployed window honors its actual enable flag and expiry',()=>{
 assert.equal(deployedOpen(deployedPilot.opens),deployedPilot.enabled===true);
 assert.equal(deployedOpen(deployedPilot.closes),false);
});

const now=PILOT.opens+120000,clock=()=>now;
const id1='11111111-1111-4111-8111-111111111111',id2='22222222-2222-4222-8222-222222222222';
const chain='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',ids=[id1,id2],strikes=[99,100];
const occ=k=>'AMD261231C'+String(k*1000).padStart(8,'0');
const scan={scan_id:'scheduled-pilot',generated_at:'2026-12-31T15:46:00Z',market_date:'2026-12-31',
 market_session:'OPEN',session_open_at:'2026-12-31T14:30:00Z',session_close_at:'2026-12-31T21:00:00Z',
 candidates:[{ticker:'AMD',price:100,direction:'UP',bar_complete:true,bar_end:'2026-12-31T15:45:00Z',
 trigger_crossed:true,setup_qualified:true,execution_state:'TRIGGERED',
 qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:true},
 qualification_reasons:[]}]};
const input={scan_id:scan.scan_id,generated_at:scan.generated_at,ticker:'AMD',mode:'today',
 range:{ask_min:.1,ask_max:1},theta:{mode:'prefer'}};
function metadata(k){return {id:'provider-'+k,symbol:occ(k),underlying_symbol:'AMD',root_symbol:'AMD',type:'call',
 status:'active',style:'american',expiration_date:'2026-12-31',strike_price:String(k),tradable:true,
 size:'100',multiplier:'100',underlying_asset_id:'asset-amd',
 deliverables:[{type:'equity',symbol:'AMD',asset_id:'asset-amd',amount:'100',allocation_percentage:'100',delayed_settlement:false}]};}
function instrument(k){return {id:ids[strikes.indexOf(k)],chain_id:chain,chain_symbol:'AMD',
 expiration_date:'2026-12-31',type:'call',strike_price:String(k),trade_value_multiplier:'100',state:'active',
 tradability:'tradable',underlying_type:'equity',sellout_datetime:'2026-12-31T20:59:00Z'};}
function fixture(){
 const calls=[];let snapshot=structuredClone(scan),claimed=false;
 const broker=async(name,args)=>{
  calls.push(name);
  if(name==='get_option_chains')return {chains:[{id:chain,symbol:'AMD',expiration_dates:['2026-12-31'],can_open_position:true,cash_component:null,trade_value_multiplier:'100',underlying_instruments:[{symbol:'AMD'}]}]};
  if(name==='get_option_instruments')return {instruments:[instrument(Number(args.strike_price))],next:null};
  if(name==='get_option_quotes')return {results:args.instrument_ids.map(id=>({quote:{instrument_id:id,
   bid_price:.49,ask_price:.5,bid_size:10,ask_size:12,delta:.4,theta:-.02,volume:100,updated_at:'2026-12-31T15:46:50Z'}}))};
  throw Error('unexpected');
 };
 const env={now:clock,pilotDeadline:PILOT.closes,
  readPublication:async()=>{calls.push('publication');return structuredClone(snapshot);},
  claimPilot:async()=>{calls.push('claim');if(claimed)return false;claimed=true;return true;},
  readAlpacaPage:async()=>{calls.push('alpaca');return {option_contracts:strikes.map(metadata),next_page_token:null};},
  openBroker:async()=>{calls.push('open');return broker;}
 };
 return {env,calls,broker,get snapshot(){return snapshot;}};
}

test('malformed quote responses invalidate the whole cohort before projection',async()=>{
 const control=fixture();
 assert.equal((await prepareProductionSuggestion(input,control.env)).status,'SUGGESTION_FOR_REVIEW');
 for(const [field,value] of [
  ['instrument_id',[id1]],['volume','0x64'],['volume','100'],['bid_size',1.5],
  ['ask_price','0x1'],['bid_price',' 0.49 '],['delta','4e-1'],['theta',null],
  ['gamma',{}],['open_interest','0x10']
 ])for(const index of [0,1]){
  const f=fixture(),open=f.env.openBroker;
  f.env.openBroker=async()=>{const call=await open();return async(n,a)=>{
   const response=await call(n,a);
   if(n==='get_option_quotes')response.results[index].quote[field]=value;
   return response;
  };};
  const result=await prepareProductionSuggestion(input,f.env);
  assert.equal(result.status,'QUOTE_COVERAGE_INCOMPLETE',field+' row '+index);
  assert.equal(result.suggestion,null);
  assert.equal(f.calls.filter(x=>x==='get_option_quotes').length,1);
 }
});
test('valid decimal strings and reversed quote order retain exact identity',async()=>{
 const f=fixture(),open=f.env.openBroker;
 f.env.openBroker=async()=>{const call=await open();return async(n,a)=>{
  const response=await call(n,a);
  if(n==='get_option_quotes'){
   for(const r of response.results){const q=r.quote;for(const k of ['bid_price','ask_price','delta','theta'])q[k]=String(q[k]);}
   response.results.reverse();
  }
  return response;
 };};
 const result=await prepareProductionSuggestion(input,f.env);
 assert.equal(result.status,'SUGGESTION_FOR_REVIEW');assert.equal(result.checked,2);
});

test('window, fresh stock, complete cohort and one claim',async()=>{
 assert(pilotOpen(now));assert(!pilotOpen(PILOT.opens-1));assert(!pilotOpen(PILOT.closes));
 const f=fixture();assert.equal(pilotCandidate(f.snapshot,now).ticker,'AMD');
 const result=await prepareProductionSuggestion(input,f.env);
 assert.equal(result.status,'SUGGESTION_FOR_REVIEW');assert.equal(result.checked,2);
 assert.equal(f.calls.filter(x=>x==='get_option_quotes').length,1);
 const again=await prepareProductionSuggestion(input,f.env);
 assert.equal(again.status,'PILOT_ALREADY_USED_OR_EXPIRED');
 assert.equal(f.calls.filter(x=>x==='alpaca').length,1);assert.equal(f.calls.filter(x=>x==='get_option_quotes').length,1);
});
test('no fresh qualified stock means no claim or provider call',async()=>{
 for(const mutate of [s=>s.candidates[0].setup_qualified=false,s=>s.candidates[0].bar_end='2026-12-31T15:00:00Z',
   s=>s.market_session='CLOSED',s=>s.scan_id='different']){
  const f=fixture();mutate(f.snapshot);const r=await prepareProductionSuggestion(input,f.env);
  assert.equal(r.suggestion,null);assert(!f.calls.includes('claim'));assert(!f.calls.includes('alpaca'));assert(!f.calls.includes('open'));
 }
});
test('incomplete pages, nonstandard identities, missing quotes and expiry fail closed',async()=>{
 for(const change of ['cursor','adjusted','underlying','missing','deadline']){
  const f=fixture(),base=f.env.openBroker;
  let time=now;f.env.now=()=>time;
  f.env.openBroker=async()=>{const call=await base();return async(n,a)=>{
   const r=await call(n,a);
   if(n==='get_option_instruments'){
    if(change==='cursor')r.next={invalid:true};
    if(change==='adjusted')r.instruments[0].adjusted=true;
    if(change==='underlying')r.instruments[0].underlying_type='unknown';
    if(change==='deadline')time=now+76000;
   }
   if(change==='missing'&&n==='get_option_quotes')r.results.pop();
   return r;
  };};
  const r=await prepareProductionSuggestion(input,f.env);assert.equal(r.suggestion,null,change);
  if(change!=='missing')assert(!f.calls.includes('get_option_quotes'),change);
 }
});
test('stale publication after an awaited read prevents broker calls',async()=>{
 const f=fixture();let t=now,reads=0;const read=f.env.readPublication;f.env.now=()=>t;
 f.env.readPublication=async()=>{let s=await read();if(++reads===2)t=now+76000;return s;};
 const r=await prepareProductionSuggestion(input,f.env);assert.equal(r.status,'SCAN_CHANGED_OR_EXPIRED');assert(!f.calls.includes('open'));
});
test('broker never refreshes, redirects, or quotes twice',async()=>{
 const seen=[],ownerCalls=[];
 const env={ROBINHOOD_COORDINATOR:{idFromName:x=>x,get:()=>({fetch:async u=>{ownerCalls.push(u);return Response.json({access_token:'synthetic',expires_at:now+600000});}})}};
 const fetcher=async(u,o)=>{
  seen.push({url:u,redirect:o.redirect});const b=JSON.parse(o.body);
  if(b.method==='notifications/initialized')return new Response(null,{status:202});
  const result=b.method==='initialize'?{protocolVersion:'2025-03-26'}:
   b.method==='tools/list'?{tools:['get_option_chains','get_option_instruments','get_option_quotes'].map(name=>({name}))}:
   {structuredContent:{data:{results:[]}}};
  return Response.json({jsonrpc:'2.0',id:b.id,result});
 };
 const call=await openPilotBroker(env,now+75000,clock,fetcher);
 await call('get_option_quotes',{instrument_ids:[id1]});
 await assert.rejects(call('get_option_quotes',{instrument_ids:[id1]}));
 await assert.rejects(call('get_accounts',{}));
 assert.deepEqual(ownerCalls,['https://credentials/pilot-read-token']);
 assert(seen.every(x=>x.url==='https://agent.robinhood.com/mcp/trading'&&x.redirect==='manual'));
 let attempts=0;
 await assert.rejects(openPilotBroker(env,now+75000,clock,async()=>{attempts++;return new Response(null,{status:307,headers:{Location:'https://example.invalid/'}});}),/redirect blocked/);
 assert.equal(attempts,1);
});
test('expired existing credentials do not cause a refresh or provider call',async()=>{
 let calls=0;
 const env={ROBINHOOD_COORDINATOR:{idFromName:x=>x,get:()=>({fetch:async u=>{
  assert.equal(u,'https://credentials/pilot-read-token');return Response.json({access_token:'synthetic',expires_at:now+1000});
 }})}};
 await assert.rejects(openPilotBroker(env,now+75000,clock,async()=>{calls++;}),/expired/);assert.equal(calls,0);
});
test('owner gate and GET never call a broker; POST needs exact origin and request shape',async()=>{
 const url='https://0dte-options-command-center.h69htk56cq.workers.dev/private/plaid/robinhood/production-pilot';
 const env={ROBINHOOD_CONNECTION_ENABLED:'true',ROBINHOOD_REDIRECT_URI:PILOT.callback,ROBINHOOD_CLIENT_ID:'synthetic',
  ROBINHOOD_COORDINATOR:{},ALPACA_KEY_ID:'synthetic',ALPACA_SECRET_KEY:'synthetic'};
 let calls=0;const deps={now:clock,verifyOwner:async()=>true,fetcher:async()=>{calls++;return Response.json(scan);},
  openBroker:async()=>{throw Error('not allowed');}};
 const denied=await handleProductionPilot(new Request(url),env,{...deps,verifyOwner:async()=>false});
 assert.equal(denied.status,401);assert.equal(calls,0);
 const page=await handleProductionPilot(new Request(url),env,deps);assert.equal(page.status,200);
 assert.match(await page.text(),/Review one read-only quote/);assert.equal(calls,1);
 const bad=await handleProductionPilot(new Request(url,{method:'POST',headers:{Origin:'https://evil.invalid',
  'Content-Type':'application/json','X-Requested-With':'ProductionPilot'},body:JSON.stringify({})}),env,deps);
 assert.equal(bad.status,403);assert.equal(calls,1);
 assert.equal((await handleProductionPilot(new Request(url),{...env,ROBINHOOD_REDIRECT_URI:'https://other.invalid/callback'},deps)).status,404);
});
test('Durable Object claim is atomic, consumed once, and credential reads never write',async()=>{
 const memory=new Map(),writes=[];let chain=Promise.resolve();
 const state={storage:{get:async k=>memory.get(k),put:async(k,v)=>{writes.push(k);memory.set(k,v);}},
  blockConcurrencyWhile:fn=>{const p=chain.then(fn);chain=p.catch(()=>{});return p;}};
 const env={ROBINHOOD_REDIRECT_URI:PILOT.callback};
 const obj=new RobinhoodCoordinator(state,env),real=Date.now;
 try{
  Date.now=clock;
  const claim=()=>obj.fetch(new Request('https://credentials/production-pilot-claim',{method:'POST',body:JSON.stringify({id:PILOT.id})})).then(r=>r.json());
  const result=await Promise.all([claim(),claim()]);assert.deepEqual(result,[{claimed:true},{claimed:false}]);
  const before=writes.length;
  assert.equal((await obj.fetch(new Request('https://credentials/pilot-read-token',{method:'POST'}))).status,503);
  assert.equal(writes.length,before);assert(writes.every(k=>k.startsWith('production-pilot-consumed:')));
 }finally{Date.now=real;}
});
test('invalid or repeated provider pagination cannot be treated as complete',async()=>{
 const c={ticker:'AMD',expiry:'2026-12-31',side:'call',strike:99,occ_symbol:occ(99)};
 const call=async(name)=>name==='get_option_chains'?{chains:[{id:chain,symbol:'AMD',expiration_dates:['2026-12-31'],can_open_position:true,cash_component:null,trade_value_multiplier:'100',underlying_instruments:[{symbol:'AMD'}]}]}:
  {instruments:[instrument(99)],next:{invalid:true}};
 await assert.rejects(resolvePilotContracts([c],call,clock),/Incomplete instrument page/);
});

test('private POST returns only the fresh evaluated leader and cannot claim a second cohort',async()=>{
 const url='https://0dte-options-command-center.h69htk56cq.workers.dev/private/plaid/robinhood/production-pilot';
 const f=fixture();let claims=0;const requests=[];
 const env={ROBINHOOD_CONNECTION_ENABLED:'true',ROBINHOOD_REDIRECT_URI:PILOT.callback,ROBINHOOD_CLIENT_ID:'synthetic',
  ALPACA_KEY_ID:'synthetic',ALPACA_SECRET_KEY:'synthetic',ROBINHOOD_COORDINATOR:{idFromName:x=>x,get:()=>({
   fetch:async()=>Response.json({claimed:++claims===1})
  })}};
 const deps={now:clock,verifyOwner:async()=>true,openBroker:async()=>f.broker,
  fetcher:async(u,o)=>{
   requests.push([String(u),o.redirect]);
   if(String(u).startsWith('https://raw.githubusercontent.com/'))return Response.json(scan);
   if(String(u).startsWith('https://paper-api.alpaca.markets/'))return Response.json({option_contracts:strikes.map(metadata),next_page_token:null});
   throw Error('unexpected source');
  }};
 const post=()=>new Request(url,{method:'POST',headers:{Origin:new URL(url).origin,'Content-Type':'application/json','X-Requested-With':'ProductionPilot'},
  body:JSON.stringify({scan_id:input.scan_id,generated_at:input.generated_at,ticker:input.ticker,mode:input.mode})});
 const first=await (await handleProductionPilot(post(),env,deps)).json();
 assert.equal(first.status,'VERIFIED_QUOTE_FOR_REVIEW');assert.equal(first.checked,2);
 assert.equal(first.source,'Robinhood');assert.equal(first.suggestion.ticker,'AMD');
 assert.equal(first.suggestion.ask,.5);assert(first.valid_for_ms>0&&first.valid_for_ms<=60000);
 assert(!JSON.stringify(first).includes('instrument_id'));assert(!JSON.stringify(first).includes('access_token'));
 const count=requests.filter(x=>x[0].startsWith('https://paper-api.alpaca.markets/')).length;
 const second=await (await handleProductionPilot(post(),env,deps)).json();
 assert.equal(second.status,'PILOT_ALREADY_USED_OR_EXPIRED');
 assert.equal(requests.filter(x=>x[0].startsWith('https://paper-api.alpaca.markets/')).length,count);
 assert.equal(f.calls.filter(x=>x==='get_option_quotes').length,1);
 assert(requests.every(x=>x[1]==='manual'));
});
test('read-only credential path does not refresh or migrate an expired credential',async()=>{
 const bytes=new Uint8Array(32).fill(7),iv=new Uint8Array(12).fill(3),enc=new TextEncoder();
 const key=await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt']);
 const enc64=x=>Buffer.from(x).toString('base64url');
 async function sealed(expires){
  const data=enc.encode(JSON.stringify({access_token:'synthetic',refresh_token:'synthetic-refresh',expires_at:expires}));
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode('robinhood-live-v1')},key,data);
  return enc64(iv)+'.'+enc64(new Uint8Array(cipher));
 }
 const memory=new Map(),writes=[];
 const state={storage:{get:async k=>memory.get(k),put:async(k,v)=>{writes.push(k);memory.set(k,v);}},
  blockConcurrencyWhile:async fn=>fn()};
 const env={ROBINHOOD_REDIRECT_URI:PILOT.callback,PLAID_ENCRYPTION_KEY:enc64(bytes)};
 const obj=new RobinhoodCoordinator(state,env),real=Date.now,originalFetch=globalThis.fetch;
 try{
  Date.now=clock;globalThis.fetch=async()=>{throw Error('No network in credential read');};
  memory.set('credential',{sealed:await sealed(now+600000)});
  const ok=await obj.fetch(new Request('https://credentials/pilot-read-token',{method:'POST'}));
  assert.equal(ok.status,200);assert.equal((await ok.json()).access_token,'synthetic');
  memory.set('credential',{sealed:await sealed(now+1000)});
  const expired=await obj.fetch(new Request('https://credentials/pilot-read-token',{method:'POST'}));
  assert.equal(expired.status,503);assert.deepEqual(writes,[]);
 }finally{Date.now=real;globalThis.fetch=originalFetch;}
});

test('documented empty cursor and standard chain metadata are required',async()=>{
 const c={ticker:'AMD',expiry:'2026-12-31',side:'call',strike:99,occ_symbol:occ(99)};
 const standard={id:chain,symbol:'AMD',expiration_dates:['2026-12-31'],can_open_position:true,cash_component:null,
  trade_value_multiplier:'100',underlying_instruments:[{symbol:'AMD'}]};
 for(const terminal of [undefined,null,'']){
  const call=async n=>n==='get_option_chains'?{chains:[standard]}:
   {instruments:[instrument(99)],...(terminal===undefined?{}:{next:terminal})};
  assert.equal((await resolvePilotContracts([c],call,clock))[0].instrument.id,id1);
 }
 for(const change of [{cash_component:'10'},{trade_value_multiplier:'10'},
  {underlying_instruments:[{symbol:'OTHER'}]},{symbol:'AMD1'},{can_open_position:false}]){
  let instrumentCalls=0;const call=async n=>{
   if(n==='get_option_chains')return {chains:[{...standard,...change}]};
   instrumentCalls++;return {instruments:[instrument(99)],next:null};
  };
  await assert.rejects(resolvePilotContracts([c],call,clock));assert.equal(instrumentCalls,0);
 }
});
test('complete fresh books without a filter match are technical evidence only',async()=>{
 const f=fixture(),open=f.env.openBroker;
 f.env.openBroker=async()=>{const call=await open();return async(n,a)=>{
  const r=await call(n,a);
  if(n==='get_option_quotes')for(const x of r.results){x.quote.bid_price=1.99;x.quote.ask_price=2;}
  return r;
 };};
 const r=await prepareProductionSuggestion(input,f.env);
 assert.equal(r.status,'TECHNICAL_PASS_NO_FILTER_MATCH');assert.equal(r.checked,2);assert.equal(r.suggestion,null);
});


test('pilot uses the existing private Robinhood route prefix and fails closed without Access',async()=>{
 const {default:worker}=await loadModule('worker.js');
 const env={ROBINHOOD_CONNECTION_ENABLED:'true',ROBINHOOD_REDIRECT_URI:PILOT.callback,
  ROBINHOOD_CLIENT_ID:'synthetic',ALPACA_KEY_ID:'synthetic',ALPACA_SECRET_KEY:'synthetic',
  ROBINHOOD_COORDINATOR:{}};
 const url='https://0dte-options-command-center.h69htk56cq.workers.dev/private/plaid/robinhood/production-pilot';
 const old='https://0dte-options-command-center.h69htk56cq.workers.dev/private/production-pilot';
 const real=Date.now,originalFetch=globalThis.fetch;let network=0;
 try{
  Date.now=clock;globalThis.fetch=async()=>{network++;throw Error('No network without owner Access');};
  const denied=await worker.fetch(new Request(url),env);
  assert.equal(denied.status,401);assert.equal((await denied.json()).status,'PRIVATE_SIGN_IN_REQUIRED');
  const retired=await handleProductionPilot(new Request(old),env,{now:clock,verifyOwner:async()=>true});
  assert.equal(retired.status,404);assert.equal(network,0);
 }finally{Date.now=real;globalThis.fetch=originalFetch;}
});


test('owner projection removes private payloads and refuses expired quotes',async()=>{
 const f=fixture(),r=await prepareProductionSuggestion(input,f.env);
 assert.equal(r.status,'SUGGESTION_FOR_REVIEW');
 r.suggestion.access_token='synthetic-secret';r.accounts=[{id:'synthetic-account'}];
 const v=projectOwnerQuoteReview(r,now);
 assert.equal(v.status,'VERIFIED_QUOTE_FOR_REVIEW');
 assert(!JSON.stringify(v).includes('synthetic-secret'));assert(!JSON.stringify(v).includes('synthetic-account'));
 assert.deepEqual(projectOwnerQuoteReview(r,r.valid_until),{status:'QUOTE_COVERAGE_INCOMPLETE'});
 const pastWindow={...r,valid_until:PILOT.closes+60000};
 assert.equal(projectOwnerQuoteReview(pastWindow,PILOT.closes-5000).valid_for_ms,5000);
 assert.deepEqual(projectOwnerQuoteReview(pastWindow,PILOT.closes),{status:'QUOTE_COVERAGE_INCOMPLETE'});
 for(const valid_until of [Infinity,NaN,String(r.valid_until),null])
  assert.deepEqual(projectOwnerQuoteReview({...r,valid_until},now),{status:'QUOTE_COVERAGE_INCOMPLETE'});
 assert.deepEqual(projectOwnerQuoteReview({...r,suggestion:{...r.suggestion,bid:NaN}},now),{status:'QUOTE_COVERAGE_INCOMPLETE'});
 const no=projectOwnerQuoteReview({status:'TECHNICAL_PASS_NO_FILTER_MATCH',checked:2,suggestion:r.suggestion},now);
 assert.equal(no.status,'TECHNICAL_PASS_NO_FILTER_MATCH');assert.equal(no.suggestion,undefined);
});

test('owner page makes one explicit request and clears an expired quote',async()=>{
 const url='https://0dte-options-command-center.h69htk56cq.workers.dev/private/plaid/robinhood/production-pilot';
 const env={ROBINHOOD_CONNECTION_ENABLED:'true',ROBINHOOD_REDIRECT_URI:PILOT.callback,ROBINHOOD_CLIENT_ID:'synthetic',
  ALPACA_KEY_ID:'synthetic',ALPACA_SECRET_KEY:'synthetic',ROBINHOOD_COORDINATOR:{}};
 let serverCalls=0;
 const page=await handleProductionPilot(new Request(url),env,{now:clock,verifyOwner:async()=>true,
  fetcher:async()=>{serverCalls++;return Response.json(scan);}});
 const markup=await page.text(),script=/<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(markup)?.[1];
 assert(script);assert.equal(serverCalls,1);
 const button={disabled:false},out={textContent:''},mode={value:'week'},events={};let timer,requests=0,wall=100000,mono=0;
 class FakeDate extends Date {static now(){return wall;}}
 const document={getElementById:id=>({run:button,result:out,mode}[id]),
  addEventListener:(name,fn)=>{events[name]=fn;}};
 const fetch=async(path,options)=>{
  requests++;assert.equal(path,'/private/plaid/robinhood/production-pilot');
  assert.equal(options.method,'POST');assert.equal(options.cache,'no-store');
  assert.equal(JSON.parse(options.body).mode,'week');
  return Response.json({status:'VERIFIED_QUOTE_FOR_REVIEW',valid_for_ms:20000,
   suggestion:{contract_id:occ(99),expiry:'2026-12-31',side:'call',bid:.49,ask:.5,delta:.4,theta:-.02,observed_at:'2026-12-31T15:46:50Z'}});
 };
 runInNewContext(script,{document,fetch,location:{pathname:new URL(url).pathname},Date:FakeDate,
  performance:{now:()=>mono},setTimeout:(fn,ms)=>{timer={fn,ms};}});
 assert.equal(requests,0);await button.onclick();assert.equal(requests,1);assert.match(out.textContent,/bid \$0.49 \/ ask \$0.5/);
 assert(button.disabled);await button.onclick();assert.equal(requests,1);assert(timer.ms>0&&timer.ms<=20000);
 wall+=20001;events.visibilitychange();assert.match(out.textContent,/expired/);
 timer.fn();assert.match(out.textContent,/expired/);assert.equal(requests,1);
});

test('afternoon review disabled even inside its former window',()=>{
 assert.equal(deployedPilot.enabled,false);
 assert.equal(deployedPilot.id,'owner-quote-review-20261231-v3');
 assert.equal(deployedPilot.opens,Date.parse('2026-12-31T20:00:00Z'));
 assert.equal(deployedPilot.closes,Date.parse('2026-12-31T20:35:00Z'));
 assert.equal(deployedOpen(deployedPilot.opens-1),false);
 assert.equal(deployedOpen(deployedPilot.opens),false);
 assert.equal(deployedOpen(deployedPilot.closes-1),false);
 assert.equal(deployedOpen(deployedPilot.closes),false);
});

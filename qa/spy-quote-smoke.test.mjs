import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SPY_SMOKE,spySmokeDeadline} from '../spy-quote-smoke-config.js';
import {handleSpyQuoteSmoke,projectSpySmokeQuote} from '../spy-quote-smoke.js';
import {openPilotBroker} from '../production-pilot-broker.js';
import {RobinhoodCoordinator} from '../robinhood-live.js';

const clock=Date.parse('2026-12-31T20:50:00Z'),config={...SPY_SMOKE,enabled:true};
const uuid='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',chain='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const env={ROBINHOOD_CONNECTION_ENABLED:'true',ROBINHOOD_REDIRECT_URI:SPY_SMOKE.callback,
 ROBINHOOD_CLIENT_ID:'test',ROBINHOOD_COORDINATOR:{}};
const get=()=>new Request(SPY_SMOKE.origin+SPY_SMOKE.path);
const post=(origin=SPY_SMOKE.origin,headers={})=>new Request(SPY_SMOKE.origin+SPY_SMOKE.path,{
 method:'POST',headers:{Origin:origin,'X-Requested-With':'SpyQuoteSmoke',...headers}
});
const raw=(overrides={})=>({results:[{quote:{instrument_id:uuid,bid_price:'8.10',ask_price:'8.20',
 updated_at:new Date(clock-1000).toISOString(),...overrides}}]});
function fakeBroker(trace,override={}){
 return async(name,args)=>{
  trace.push([name,args]);
  if(name==='get_option_chains')return {chains:[{id:chain,symbol:'SPY',can_open_position:true,
   cash_component:null,trade_value_multiplier:'100',underlying_instruments:[{symbol:'SPY'}],
   expiration_dates:['2027-01-08']}]};
  if(name==='get_option_instruments')return {instruments:[{id:uuid,chain_id:chain,chain_symbol:'SPY',
   expiration_date:'2027-01-08',type:'call',strike_price:'720.0000',underlying_type:'equity',
   trade_value_multiplier:'100',state:'active',tradability:'tradable',
   sellout_datetime:'2027-01-08T20:00:00Z',...override}],next:null};
  if(name==='get_option_quotes')return raw();
  throw Error('Unexpected call');
 };
}
function deps(trace,extra={}){
 let used=false;
 return {now:()=>clock,config,verifyOwner:async()=>true,
  claimOnce:async()=>{if(used)return false;used=true;trace.push(['claim']);return true;},
  openBroker:async(_env,_deadline,_now,_fetch,path)=>{trace.push(['open',path]);return fakeBroker(trace);},...extra};
}
test('only the two approved regular-session windows can run',()=>{
 for(const t of ['2026-12-31T20:44:59Z','2026-12-31T21:00:00Z','2027-01-01T15:00:00Z',
  '2027-01-04T14:29:59Z','2027-01-04T21:00:00Z','2027-01-05T15:00:00Z'])
  assert.equal(spySmokeDeadline(Date.parse(t),config),null,t);
 for(const t of ['2026-12-31T20:45:00Z','2027-01-04T14:30:00Z'])
  assert.ok(spySmokeDeadline(Date.parse(t),config),t);
 assert.equal(spySmokeDeadline(clock,{...config,enabled:false}),null);
 assert.equal(spySmokeDeadline(NaN,config),null);
});
test('GET never claims or opens a broker; anonymous and cross-origin requests fail',async()=>{
 const trace=[],d=deps(trace);
 const page=await handleSpyQuoteSmoke(get(),env,d);
 assert.match(await page.text(),/Run the one-time test/);assert.deepEqual(trace,[]);
 assert.equal((await handleSpyQuoteSmoke(get(),env,{...d,verifyOwner:async()=>false})).status,401);
 assert.equal((await handleSpyQuoteSmoke(post('https://evil.example'),env,d)).status,403);
 assert.equal((await handleSpyQuoteSmoke(post(undefined,{'X-Requested-With':'wrong'}),env,d)).status,403);
 assert.equal((await handleSpyQuoteSmoke(new Request(SPY_SMOKE.origin+SPY_SMOKE.path,{method:'POST',
  headers:{Origin:SPY_SMOKE.origin,'X-Requested-With':'SpyQuoteSmoke'},body:'{}'}),env,d)).status,403);
 assert.deepEqual(trace,[]);
});
test('preview, disabled, unconfigured and expired cannot call a provider',async()=>{
 const trace=[],d=deps(trace);
 for(const [req,e,o,status] of [
  [post(),{...env,APP_ENV:'preview'},d,404],
  [post(),env,{...d,config:{...config,enabled:false}},404],
  [post(),{...env,ROBINHOOD_REDIRECT_URI:'https://example.com/callback'},d,409],
  [post(),env,{...d,now:()=>Date.parse('2027-01-04T21:00:00Z')},409]])
  assert.equal((await handleSpyQuoteSmoke(req,e,o)).status,status);
 assert.deepEqual(trace,[]);
});
test('one exact identity, one quote, no raw quote fields, then reject reuse',async()=>{
 const trace=[],d=deps(trace);
 const r=await handleSpyQuoteSmoke(post(),env,d);
 assert.deepEqual(await r.json(),{status:'FRESH_QUOTE_TRANSPORT_CONFIRMED'});
 assert.deepEqual(trace.map(x=>x[0]),['claim','open','get_option_chains','get_option_instruments','get_option_quotes']);
 assert.equal(trace[1][1],'/spy-smoke-read-token');
 assert.deepEqual(trace[4][1],{instrument_ids:[uuid]});
 const again=await handleSpyQuoteSmoke(post(),env,d);
 assert.equal(again.status,409);assert.equal((await again.json()).status,'TEST_ALREADY_USED_OR_UNAVAILABLE');
 assert.equal(trace.filter(x=>x[0]==='get_option_quotes').length,1);
});
test('mismatched identity and provider errors fail closed without retry',async()=>{
 const trace=[],d=deps(trace,{openBroker:async()=>fakeBroker(trace,{strike_price:'721'})});
 assert.equal((await (await handleSpyQuoteSmoke(post(),env,d)).json()).status,'TEST_FAILED_NO_RETRY');
 assert.equal(trace.some(x=>x[0]==='get_option_quotes'),false);
 const trace2=[],d2=deps(trace2,{openBroker:async()=>async(n,a)=>{
  if(n==='get_option_quotes'){trace2.push([n,a]);throw Error('private detail');}
  return fakeBroker([],{})(n,a);
 }});
 assert.equal((await (await handleSpyQuoteSmoke(post(),env,d2)).json()).status,'TEST_FAILED_NO_RETRY');
 assert.equal((await handleSpyQuoteSmoke(post(),env,d2)).status,409);
 assert.equal(trace2.filter(x=>x[0]==='get_option_quotes').length,1);
});
test('stale, future, crossed, missing and wrong-identity quotes are not confirmed',()=>{
 assert.equal(projectSpySmokeQuote(raw({updated_at:new Date(clock-60001).toISOString()}),uuid,clock),'QUOTE_RETURNED_TIME_UNVERIFIED');
 assert.equal(projectSpySmokeQuote(raw({updated_at:new Date(clock+1).toISOString()}),uuid,clock),'QUOTE_RETURNED_TIME_UNVERIFIED');
 assert.equal(projectSpySmokeQuote(raw({bid_price:'9',ask_price:'8'}),uuid,clock),'QUOTE_RETURNED_BOOK_INCOMPLETE');
 assert.equal(projectSpySmokeQuote(raw({bid_price:'0'}),uuid,clock),'QUOTE_RETURNED_BOOK_INCOMPLETE');
 assert.equal(projectSpySmokeQuote(raw({instrument_id:chain}),uuid,clock),'QUOTE_IDENTITY_INCOMPLETE');
 assert.equal(projectSpySmokeQuote({},uuid,clock),'QUOTE_IDENTITY_INCOMPLETE');
});
test('broker token reader is bounded to internal allowlisted paths',async()=>{
 let calls=[];
 const bad={ROBINHOOD_COORDINATOR:{idFromName:x=>x,get:()=>({fetch:async url=>{calls.push(url);return new Response(null,{status:503});}})}};
 await assert.rejects(openPilotBroker(bad,clock+1000,()=>clock,async()=>{throw Error('network');},'/other'));
 assert.deepEqual(calls,[]);
 await assert.rejects(openPilotBroker(bad,clock+1000,()=>clock,async()=>{throw Error('network');},'/spy-smoke-read-token'));
 assert.deepEqual(calls,['https://credentials/spy-smoke-read-token']);
});
test('production route and coordinator are wired, with no scheduled smoke invocation',()=>{
 const worker=readFileSync(new URL('../worker.js',import.meta.url),'utf8');
 const coordinator=readFileSync(new URL('../robinhood-live.js',import.meta.url),'utf8');
 assert.match(worker,/url\.pathname===SPY_SMOKE\.path\)return handleSpyQuoteSmoke/);
 assert.equal((worker.match(/handleSpyQuoteSmoke\(/g)||[]).length,1);
 assert.match(coordinator,/path==='\/spy-smoke-claim'/);
 assert.match(coordinator,/spy-smoke-consumed:/);
});


test('coordinator claims once and never refreshes or writes credentials',async t=>{
 t.mock.method(Date,'now',()=>clock);
 t.mock.method(globalThis,'fetch',()=>{throw Error('No network permitted');});
 const keyBytes=new Uint8Array(32).fill(7), enc=new TextEncoder();
 const b64=b=>btoa(String.fromCharCode(...b)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
 const key=await crypto.subtle.importKey('raw',keyBytes,'AES-GCM',false,['encrypt']);
 const seal=async expires=>{
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode('robinhood-live-v1')},
   key,enc.encode(JSON.stringify({access_token:'synthetic-token',refresh_token:'synthetic-refresh',expires_at:expires})));
  return b64(iv)+'.'+b64(new Uint8Array(data));
 };
 const storage=new Map([['credential',{sealed:await seal(clock+600000)}]]),writes=[];
 let queue=Promise.resolve();
 const state={storage:{get:async k=>storage.get(k),put:async(k,v)=>{writes.push(k);storage.set(k,v);}},
  blockConcurrencyWhile:fn=>{const p=queue.then(fn);queue=p.catch(()=>{});return p;}};
 const coordinator=new RobinhoodCoordinator(state,{...env,PLAID_ENCRYPTION_KEY:btoa(String.fromCharCode(...keyBytes))});
 const claim=()=>coordinator.fetch(new Request('https://credentials/spy-smoke-claim',{method:'POST',body:JSON.stringify({id:SPY_SMOKE.id})}));
 if(!SPY_SMOKE.enabled){
  assert.equal((await claim()).status,403);
  assert.equal((await coordinator.fetch(new Request('https://credentials/spy-smoke-read-token',{method:'POST'}))).status,403);
  assert.deepEqual(writes,[]);return;
 }
 const [a,b]=await Promise.all([claim(),claim()]);
 assert.deepEqual([await a.json(),await b.json()],[{claimed:true},{claimed:false}]);
 const read=()=>coordinator.fetch(new Request('https://credentials/spy-smoke-read-token',{method:'POST'}));
 const token=await read();assert.equal(token.status,200);assert.equal((await token.json()).access_token,'synthetic-token');
 storage.set('credential',{sealed:await seal(clock+1000)});
 assert.equal((await read()).status,503);
 assert.deepEqual(writes,['spy-smoke-consumed:'+SPY_SMOKE.id]);
});

test('only scalar IDs and positive decimal prices count as valid transport evidence',()=>{
 const check=fields=>projectSpySmokeQuote(raw(fields),uuid,clock);
 assert.equal(check({instrument_id:[uuid]}),'QUOTE_IDENTITY_INCOMPLETE');
 for(const value of ['0x1','0b1','1e0',' 1 ',true,[1],Infinity,NaN])
  for(const field of ['bid_price','ask_price'])
   assert.equal(check({bid_price:1,ask_price:2,[field]:value}),'QUOTE_RETURNED_BOOK_INCOMPLETE');
 assert.equal(check({instrument_id:uuid.toUpperCase(),bid_price:8.2,ask_price:'8.2000'}),'FRESH_QUOTE_TRANSPORT_CONFIRMED');
});
test('freshness requires an explicit zone, a valid date and a finite clock',()=>{
 const check=(updated_at,at=clock)=>projectSpySmokeQuote(raw({updated_at}),uuid,at);
 const ok='FRESH_QUOTE_TRANSPORT_CONFIRMED',bad='QUOTE_RETURNED_TIME_UNVERIFIED';
 assert.equal(check('2026-12-31T15:49:00-05:00'),ok);
 assert.equal(check('2026-12-31T20:49:59.123456Z'),ok);
 assert.equal(check('2026-12-31T20:48:59.999Z'),bad);
 assert.equal(check('2026-12-31T20:50:00'),bad);
 assert.equal(check('2026-12-31T20:50:00Z',NaN),bad);
 assert.equal(check('2027-02-29T14:40:00Z',Date.parse('2027-03-01T14:40:00Z')),bad);
});
test('malformed resolved ID stops before the quote request',async()=>{
 const trace=[],d=deps(trace,{openBroker:async()=>fakeBroker(trace,{id:[uuid]})});
 assert.equal((await (await handleSpyQuoteSmoke(post(),env,d)).json()).status,'TEST_FAILED_NO_RETRY');
 assert.ok(!trace.some(([name])=>name==='get_option_quotes'));
});
test('Jan 4 simulated quote latency is independent of quote age and constrained by the session',async()=>{
 for(const [start,delay,expected] of [
  ['14:40:00',74999,'FRESH_QUOTE_TRANSPORT_CONFIRMED'],
  ['14:40:00',75000,'TEST_FAILED_NO_RETRY'],
  ['20:59:59',999,'FRESH_QUOTE_TRANSPORT_CONFIRMED'],
  ['20:59:59',1000,'TEST_FAILED_NO_RETRY']
 ]){
  let time=Date.parse('2027-01-04T'+start+'Z');
  const trace=[],broker=fakeBroker(trace);
  const d=deps(trace,{now:()=>time,openBroker:async()=>async(name,args)=>{
   const result=await broker(name,args);
   if(name!=='get_option_quotes')return result;
   time+=delay;
   return raw({updated_at:new Date(time-1000).toISOString()});
  }});
  const response=await handleSpyQuoteSmoke(post(),env,d);
  assert.deepEqual(await response.json(),{status:expected});
  assert.equal((await handleSpyQuoteSmoke(post(),env,d)).status,409);
  assert.equal(trace.filter(([name])=>name==='get_option_quotes').length,1);
 }
});

test('browser times one attempt through JSON parsing, including failure, and never retries',async()=>{
 const {runInNewContext}=await import('node:vm');
 const html=await (await handleSpyQuoteSmoke(get(),env,deps([]))).text();
 const script=html.match(/<script nonce="[^"]+">(.+?)<\/script>/)[1];
 for(const failure of [false,true]){
  const nodes={run:{},result:{},elapsed:{}};
  let time=400,calls=0;
  runInNewContext(script,{
   document:{getElementById:id=>nodes[id]},location:{pathname:SPY_SMOKE.path},
   performance:{now:()=>time},fetch:async()=>{
    calls++;time+=980;
    return {json:async()=>{time+=21;if(failure)throw Error('private error');
     return {status:'FRESH_QUOTE_TRANSPORT_CONFIRMED',bid_price:'PRIVATE'};}};
   }
  });
  await Promise.all([nodes.run.onclick(),nodes.run.onclick()]);
  await nodes.run.onclick();
  assert.equal(calls,1);
  assert.equal(nodes.run.disabled,true);
  assert.equal(nodes.result.textContent,failure?'TEST_UNAVAILABLE_DO_NOT_RETRY':'FRESH_QUOTE_TRANSPORT_CONFIRMED');
  assert.match(nodes.elapsed.textContent,/1001 ms/);
 }
});

test('offline book comparison requires synchronized, distinct and comparable evidence',async()=>{
 const {compareSpyBooks}=await import('./compare-spy-books.mjs');
 const now=Date.parse('2027-01-04T14:40:00Z');
 const book={source:'synthetic_a',occ:'SPY270108C00720000',basis:'NBBO',delayed:false,
  asOfMs:now-1000,bidMicros:8100000,askMicros:8200000};
 const ref={...book,source:'synthetic_b'};
 const compare=extra=>compareSpyBooks(book,{...ref,...extra},now);
 assert.equal(compare({}),'AGREE');
 assert.equal(compare({bidMicros:8100001}),'BID_DIFFERS');
 assert.equal(compare({askMicros:8200001}),'ASK_DIFFERS');
 assert.equal(compare({bidMicros:8100001,askMicros:8200001}),'BOTH_DIFFER');
 for(const change of [{source:book.source},{source:''},{asOfMs:now-999},{occ:'SPY270108P00720000'},
  {basis:'LAST'},{delayed:true},{bidMicros:0},{askMicros:1},{askMicros:8.2},{bidMicros:'8100000'}])
  assert.equal(compare(change),'NOT_COMPARABLE');
 for(const time of [NaN,now-1001,now+59001])
  assert.equal(compareSpyBooks(book,ref,time),'NOT_COMPARABLE');
 assert.equal(compareSpyBooks({status:'FRESH_QUOTE_TRANSPORT_CONFIRMED'},ref,now),'NOT_COMPARABLE');
 assert.equal(compareSpyBooks(book,null,now),'NOT_COMPARABLE');
});

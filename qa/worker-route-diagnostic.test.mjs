import {PILOT,pilotOpen} from '../production-pilot-window.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.js';

const origin='https://0dte-options-command-center.h69htk56cq.workers.dev';
const path='/private/plaid/robinhood/route-diagnostic';
const revision='rh-route-diagnostic-20261231-v3';
const request=(suffix='',options={})=>new Request(origin+path+suffix,options);
let outboundAttempts=0;
const noNetwork=()=>{outboundAttempts++;throw Error('Unexpected outbound request');};

test('real Worker route identifies its revision but denies an unsigned caller',async()=>{
 outboundAttempts=0;const previous=globalThis.fetch;globalThis.fetch=noNetwork;
 try{
  const r=await worker.fetch(request(),{});
  assert.equal(r.status,401);assert.equal(r.headers.get('X-Route-Revision'),revision);
  assert.match(r.headers.get('Cache-Control'),/no-store/);
  assert.deepEqual(await r.json(),{ok:false,status:'PRIVATE_SIGN_IN_REQUIRED'});
 }finally{globalThis.fetch=previous;}
 assert.equal(outboundAttempts,0);
});

test('diagnostic cannot be used for writes, alternate origins, query strings or previews',async()=>{
 outboundAttempts=0;const previous=globalThis.fetch;globalThis.fetch=noNetwork;
 try{
  for(const method of ['POST','PUT','DELETE','HEAD']){
   const r=await worker.fetch(request('',{method}),{});
   assert.equal(r.status,405);assert.equal(r.headers.get('Allow'),'GET');
  }
  assert.equal((await worker.fetch(request('?x=1'),{})).status,404);
  const other=new Request('https://example.invalid'+path);
  const r=await worker.fetch(other,{});assert.equal(r.status,404);assert.equal(r.headers.get('X-Route-Revision'),null);
  assert.equal((await worker.fetch(request(),{APP_ENV:'preview'})).status,403);
 }finally{globalThis.fetch=previous;}
 assert.equal(outboundAttempts,0);
});

test('real owner verification accepts only the signed identity and calls only Access certificates',async()=>{
 const key=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,
   publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
 const jwk={...await crypto.subtle.exportKey('jwk',key.publicKey),kid:'fixture-key'};
 const env={CF_ACCESS_TEAM_DOMAIN:'fixture.cloudflareaccess.com',CF_ACCESS_AUD:'fixture-aud',CF_ACCESS_EMAIL:'owner@example.invalid'};
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const now=Math.floor(Date.now()/1000);
 const token=async changes=>{
  const body=encode({iss:'https://fixture.cloudflareaccess.com',aud:['fixture-aud'],email:'owner@example.invalid',exp:now+300,...changes});
  const data=encode({alg:'RS256',kid:'fixture-key'})+'.'+body;
  const sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key.privateKey,Buffer.from(data));
  return data+'.'+Buffer.from(sig).toString('base64url');
 };
 const previous=globalThis.fetch,calls=[];
 globalThis.fetch=async url=>{
  calls.push(String(url));
  assert.equal(String(url),'https://fixture.cloudflareaccess.com/cdn-cgi/access/certs');
  return Response.json({keys:[jwk]});
 };
 try{
  const signed=await token({});
  const call=async jwt=>worker.fetch(request('',{headers:{'Cf-Access-Jwt-Assertion':jwt}}),env);
  const ok=await call(signed);assert.equal(ok.status,200);
  const body=await ok.json();
  assert.equal(body.ok,true);assert.equal(body.route_revision,revision);
  assert.equal(body.spy_smoke.revision,'spy-option-transport-v1');
  assert.equal(body.spy_smoke.route,'/private/plaid/robinhood/spy-quote-smoke');
  assert.equal(body.spy_smoke.no_broker,true);
  assert.deepEqual(body.pilot,{enabled:PILOT.enabled,window_open:pilotOpen(Date.parse(body.preflight.checked_at)),configuration_ready:false,
   missing_configuration:['connection_flag','callback','client','coordinator','market_data']});
  assert.equal(body.preflight.mode,'NO_BROKER');assert.equal(body.preflight.provider_checked,false);
  assert.equal(body.preflight.static_gate_ready,false);assert.equal(body.preflight.route_matches,true);
  assert.equal(body.preflight.blockers.includes('PILOT_DISABLED'),!PILOT.enabled);
  assert(body.preflight.blockers.includes('CONFIGURATION_INCOMPLETE'));
  assert(Number.isFinite(Date.parse(body.preflight.checked_at)));
  const readyEnv={...env,ROBINHOOD_CONNECTION_ENABLED:'true',ROBINHOOD_REDIRECT_URI:PILOT.callback,
   ROBINHOOD_CLIENT_ID:'synthetic-client',ROBINHOOD_COORDINATOR:{},
   ALPACA_KEY_ID:'synthetic-key',ALPACA_SECRET_KEY:'synthetic-secret'};
  const ready=await worker.fetch(request('',{headers:{'Cf-Access-Jwt-Assertion':signed}}),readyEnv);
  const readyBody=await ready.json();
  assert.deepEqual(readyBody.pilot,{enabled:PILOT.enabled,window_open:pilotOpen(Date.parse(readyBody.preflight.checked_at)),configuration_ready:true,missing_configuration:[]});
  assert.equal(readyBody.preflight.configuration_ready,true);
  assert.equal(readyBody.preflight.static_gate_ready,pilotOpen(Date.parse(readyBody.preflight.checked_at)));
  assert(!readyBody.preflight.blockers.includes('CONFIGURATION_INCOMPLETE'));
  assert(!JSON.stringify(readyBody).includes('synthetic'));
  for(const changes of [{aud:['wrong']},{email:'other@example.invalid'},{exp:now-1},{iss:'https://other.invalid'}]){
   assert.equal((await call(await token(changes))).status,401);
  }
  const parts=signed.split('.');const sig=Buffer.from(parts[2],'base64url');sig[0]^=1;
  assert.equal((await call(parts[0]+'.'+parts[1]+'.'+sig.toString('base64url'))).status,401);
  assert.equal(calls.length,3);
 }finally{globalThis.fetch=previous;}
});

test('the quote review cannot contact a provider outside its window',async()=>{
 outboundAttempts=0;const previous=globalThis.fetch,clock=Date.now;globalThis.fetch=noNetwork;
 const env={ROBINHOOD_CONNECTION_ENABLED:'true',ROBINHOOD_REDIRECT_URI:PILOT.callback,
  ROBINHOOD_CLIENT_ID:'synthetic',ALPACA_KEY_ID:'synthetic',ALPACA_SECRET_KEY:'synthetic',ROBINHOOD_COORDINATOR:{}};
 try{
  Date.now=()=>PILOT.closes;
  const r=await worker.fetch(new Request(origin+'/private/plaid/robinhood/production-pilot'),env);
  assert.equal(r.status,404);assert.deepEqual(await r.json(),{status:'PILOT_DISABLED'});
 }finally{globalThis.fetch=previous;Date.now=clock;}
 assert.equal(outboundAttempts,0);
});

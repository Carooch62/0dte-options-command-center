import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateRank,handleIndicativeEstimates} from '../private-indicative-estimates.js';
const now=Date.parse('2026-12-29T15:40:00Z'),open=Date.parse('2026-12-29T14:30:00Z');
const options=[{ticker:'FIX',occ_symbol:'FIX261229C00100000',expiry:'2026-12-29',side:'call',strike:100},{ticker:'FIX',occ_symbol:'FIX261229C00101000',expiry:'2026-12-29',side:'call',strike:101}];
const identities={source:'alpaca_contracts',complete:true,contracts:options};
const snapshots=Object.fromEntries(options.map((o,i)=>[o.occ_symbol,{latestQuote:{bp:i?.25:.85,ap:i?.26:.86,t:new Date(now-1000).toISOString()}}]));
test('indicative results stay estimated, respect dynamic ask and current clocks',()=>{
 const range={ask_min:.1,ask_max:.3},result=estimateRank(identities,snapshots,range,100,now,open);
 assert.equal(result.status,'ESTIMATED_RESEARCH_ONLY');assert.equal(result.top.occ_symbol,options[1].occ_symbol);assert.equal(result.top.estimated_ask,.26);assert.equal(result.top.ask,undefined);
 assert.equal(estimateRank(identities,snapshots,{ask_min:.9,ask_max:1},100,now,open).status,'NO_ESTIMATED_MATCH');
 assert.equal(estimateRank(identities,snapshots,range,100,now+61000,open).status,'ESTIMATE_COVERAGE_INCOMPLETE');
});
test('disabled or unauthorized endpoint never requests provider data',async()=>{
 const origin='https://0dte-options-command-center.h69htk56cq.workers.dev';
 const request=new Request(origin+'/private/plaid/indicative-estimates',{method:'POST',headers:{Origin:origin,'X-Requested-With':'PrivateIndicativeResearch'},body:'{}'});
 let calls=0;const fetcher=async()=>{calls++;throw Error('Unexpected network');};
 assert.equal((await handleIndicativeEstimates(request,{}, {fetcher,now:()=>now})).status,404);
 assert.equal((await handleIndicativeEstimates(request,{ALPACA_INDICATIVE_ENABLED:'true'},{fetcher,now:()=>now,checkAccess:async()=>false})).status,401);
 assert.equal(calls,0);
});
test('discovery authorization errors are classified without passing raw provider data',async()=>{
 const origin='https://0dte-options-command-center.h69htk56cq.workers.dev',generated_at=new Date(now-1000).toISOString();
 const request=new Request(origin+'/private/plaid/indicative-estimates',{method:'POST',headers:{Origin:origin,'X-Requested-With':'PrivateIndicativeResearch'},body:JSON.stringify({ticker:'FIX',mode:'today',scan_id:'test-1',generated_at,ask_min:.1,ask_max:1})});
 const stock={scan_id:'test-1',generated_at,market_date:'2026-12-29',market_session:'OPEN',session_open_at:new Date(open).toISOString(),session_close_at:'2026-12-29T21:00:00Z',candidates:[{ticker:'FIX',direction:'UP',price:100,bar_end:generated_at,bar_complete:true,market_date:'2026-12-29',trigger_crossed:true}]};
 let calls=0;const fetcher=async()=>++calls===1?Response.json(stock):new Response('secret provider response',{status:401});
 const response=await handleIndicativeEstimates(request,{ALPACA_INDICATIVE_ENABLED:'true',ALPACA_KEY_ID:'fake',ALPACA_SECRET_KEY:'fake'},{fetcher,now:()=>now,checkAccess:async()=>true});
 assert.equal(response.status,409);assert.deepEqual(await response.json(),{status:'DISCOVERY_INCOMPLETE',reason:'AUTHORIZATION_REQUIRED'});assert.equal(calls,2);
});

test('top-level sign-in page is owner-gated and never calls providers',async()=>{
 const request=new Request('https://0dte-options-command-center.h69htk56cq.workers.dev/private/plaid/indicative-estimates');
 let calls=0;const fetcher=async()=>{calls++;throw Error('Unexpected network');};
 const env={ALPACA_INDICATIVE_ENABLED:'true'};
 const unauthorized=await handleIndicativeEstimates(request,env,{fetcher,checkAccess:async()=>false});
 assert.equal(unauthorized.status,401);assert.match(await unauthorized.text(),/Private sign-in required/);
 const authorized=await handleIndicativeEstimates(request,env,{fetcher,checkAccess:async()=>true});
 assert.equal(authorized.status,200);assert.match(await authorized.text(),/Private estimate access confirmed/);
 assert.equal(authorized.headers.get('Cache-Control'),'private, no-store');assert.equal(calls,0);
});

test('missing owner session starts Cloudflare sign-in using fixed configured destination without looping',async()=>{
 const origin='https://0dte-options-command-center.h69htk56cq.workers.dev',route='/private/plaid/indicative-estimates',aud='a'.repeat(64);
 const env={ALPACA_INDICATIVE_ENABLED:'true',CF_ACCESS_TEAM_DOMAIN:'test.cloudflareaccess.com',CF_ACCESS_AUD:aud};
 let calls=0;const fetcher=async()=>{calls++;throw Error('Unexpected provider call');};
 const deps={fetcher,checkAccess:async()=>false};
 const response=await handleIndicativeEstimates(new Request(origin+route+'?redirect_url=https://evil.invalid'),env,deps);
 assert.equal(response.status,302);
 const location=new URL(response.headers.get('Location'));
 assert.equal(location.origin,'https://test.cloudflareaccess.com');
 assert.equal(location.pathname,'/cdn-cgi/access/login/0dte-options-command-center.h69htk56cq.workers.dev');
 assert.equal(location.searchParams.get('kid'),aud);
 assert.equal(location.searchParams.get('redirect_url'),route+'?access_return=1');
 const returned=await handleIndicativeEstimates(new Request(origin+route+'?access_return=1'),env,deps);
 assert.equal(returned.status,401);assert.match(await returned.text(),/Continue to Cloudflare sign-in/);
 const badEnv={...env,CF_ACCESS_TEAM_DOMAIN:'evil.invalid'};
 const denied=await handleIndicativeEstimates(new Request(origin+route),badEnv,deps);assert.equal(denied.status,401);assert.equal(denied.headers.get('Location'),null);
 assert.equal(calls,0);
});

test('optional exact alternate owner applies to estimate access only and stays disabled by default',async()=>{
 const origin='https://0dte-options-command-center.h69htk56cq.workers.dev',route='/private/plaid/indicative-estimates';
 const owner='owner@example.com',alias='example@privaterelay.appleid.com';
 const base={ALPACA_INDICATIVE_ENABLED:'true',CF_ACCESS_EMAIL:owner};
 const checkAccess=async(req,env)=>req.headers.get('X-Test-Identity')===env.CF_ACCESS_EMAIL;
 let calls=0;const fetcher=async()=>{calls++;throw Error('Provider call not allowed');};
 const get=identity=>new Request(origin+route,{headers:{'X-Test-Identity':identity}});
 const deps={fetcher,checkAccess};
 assert.equal((await handleIndicativeEstimates(get(alias),base,deps)).status,401);
 const configured={...base,ALPACA_INDICATIVE_OWNER_EMAIL:alias};
 assert.equal((await handleIndicativeEstimates(get(alias),configured,deps)).status,200);
 assert.equal((await handleIndicativeEstimates(get(owner),configured,deps)).status,200);
 assert.equal((await handleIndicativeEstimates(get('other@privaterelay.appleid.com'),configured,deps)).status,401);
 assert.equal((await handleIndicativeEstimates(get(alias),{...base,ALPACA_INDICATIVE_OWNER_EMAIL:'*@privaterelay.appleid.com'},deps)).status,401);
 const post=identity=>new Request(origin+route,{method:'POST',headers:{'Origin':origin,'X-Requested-With':'PrivateIndicativeResearch','X-Test-Identity':identity},body:'{}'});
 assert.equal((await handleIndicativeEstimates(post(alias),configured,deps)).status,503); // No credentials; auth succeeded.
 assert.equal((await handleIndicativeEstimates(post('other@privaterelay.appleid.com'),configured,deps)).status,401);
 assert.equal(calls,0);
});

test('alternate owner keeps explicit non-enumerable verifier bindings',async()=>{
 const origin='https://0dte-options-command-center.h69htk56cq.workers.dev',route='/private/plaid/indicative-estimates';
 const env={ALPACA_INDICATIVE_ENABLED:'true',CF_ACCESS_EMAIL:'owner@example.com',ALPACA_INDICATIVE_OWNER_EMAIL:'alias@example.com'};
 Object.defineProperties(env,{CF_ACCESS_AUD:{value:'a'.repeat(64)},CF_ACCESS_TEAM_DOMAIN:{value:'example.cloudflareaccess.com'}});
 const checkAccess=async(req,e)=>e.CF_ACCESS_EMAIL==='alias@example.com'&&e.CF_ACCESS_AUD===env.CF_ACCESS_AUD&&e.CF_ACCESS_TEAM_DOMAIN===env.CF_ACCESS_TEAM_DOMAIN;
 assert.equal((await handleIndicativeEstimates(new Request(origin+route),env,{checkAccess})).status,200);
});
test('handoff diagnostic reports only coarse presence and never permits a request',async()=>{
 const url='https://0dte-options-command-center.h69htk56cq.workers.dev/private/plaid/indicative-estimates?access_return=1';
 const env={ALPACA_INDICATIVE_ENABLED:'true'};
 const cases=[[{},'SESSION_HANDOFF_MISSING'],[{Cookie:'unrelated=foo; CF_Authorization=not-a-real-token'},'ASSERTION_MISSING_COOKIE_PRESENT'],[{'Cf-Access-Jwt-Assertion':'invalid-secret-token'},'ASSERTION_NOT_ACCEPTED']];
 let calls=0;
 for(const [headers,code] of cases){
  const r=await handleIndicativeEstimates(new Request(url,{headers}),env,{checkAccess:async()=>false,fetcher:async()=>{calls++;throw Error('Unexpected provider call');}});
  assert.equal(r.status,401);const html=await r.text();assert.ok(html.includes('Diagnostic: '+code));assert.doesNotMatch(html,/not-a-real-token|invalid-secret-token|unrelated=foo/);
 }
 assert.equal(calls,0);
});

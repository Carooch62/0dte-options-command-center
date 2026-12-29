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

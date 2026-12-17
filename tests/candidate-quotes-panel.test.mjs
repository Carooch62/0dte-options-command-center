import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {quoteBatchAskRange} from '../contract-ask-range.js';
import {candidateQuotes} from '../candidate-quotes.js';
import {privateSetupCheck,qualificationNextAction} from '../private-setup-check.js';
import {bestVerifiedContract} from '../private-contract-rank.js';
import {makeSuggestionHandoff,displayedSuggestionWindows} from '../isolated-suggestion-handoff.js';
import {freezeSuggestion} from '../scripts/suggestion-capture.mjs';
import {validateRobinhoodPack} from '../robinhood-review.js';
import {isolatedBatchLoader,isolatedPacketLoader} from '../private-candidates.js';
import {quoteGuidance,appendQuoteEvidence,quoteEvidenceInput,scannerFromEvidencePacket,validationTiming} from '../quote-evidence.js';
import {SESSION_KEY,sessionPayload,restoreSession} from '../quote-session.js';
import {quoteRequestTiming} from '../quote-timing.js';
import {captureWindows,captureAction} from '../quote-evidence.js';
import {requestJSON,safeRequestAttempts} from '../private-request.js';
const source=(await readFile(new URL('../candidate-quotes-panel.js',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'');
async function harness(responses=[],storage=new Map(),prime=true,consent=()=>true,preview=false,build=null,time=null,revision='b'.repeat(40)){
 const nodes=new Map(),downloads=[]; const node=()=>({children:[],disabled:false,textContent:'',click(){downloads.at(-1).name=this.download;},append(x){this.children.push(x);},replaceChildren(){this.children=[];}});
 const get=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);};let tick;
 const HarnessDate=time===null?Date:class extends Date{constructor(...args){super(...(args.length?args:[time]));}static now(){return time;}};
 const calls=[];const fetch=async(...args)=>{
  calls.push(args);
  if(args[0]!=='/data/isolated-quote-packet.json')return responses.shift();
  const first=responses.shift(),second=responses.shift();
  if(first&&!first.ok)return first;
  if(!first?.ok||!second?.ok)return Response.json({}, {status:503});
  const health=await first.json(),batch=await second.json(), stamp=Date.parse(health.generated_at);
  return Response.json({format:'isolated-quote-packet-v1',revision,health:{
   session_open_at:new Date(stamp-30_000).toISOString(),session_close_at:new Date(stamp+180_000).toISOString(),...health},batch});
 };
 const sessionStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
 new Function('document','fetch','setInterval','candidateQuotes','validateRobinhoodPack','isolatedPacketLoader','quoteGuidance','appendQuoteEvidence','quoteEvidenceInput','scannerFromEvidencePacket','validationTiming','SESSION_KEY','sessionPayload','restoreSession','sessionStorage','confirm','quoteRequestTiming','requestJSON','safeRequestAttempts','captureWindows','captureAction','privateSetupCheck','qualificationNextAction','bestVerifiedContract','makeSuggestionHandoff','displayedSuggestionWindows','quoteBatchAskRange','URL','setTimeout','Date','location',build?source.replace('__ISOLATED_BUILD_SHA__',build.build_sha):source)({getElementById:get,createElement:node},fetch,fn=>tick=fn,candidateQuotes,validateRobinhoodPack,reader=>isolatedPacketLoader(reader,()=>HarnessDate.now()),quoteGuidance,appendQuoteEvidence,quoteEvidenceInput,scannerFromEvidencePacket,validationTiming,SESSION_KEY,sessionPayload,restoreSession,sessionStorage,consent,quoteRequestTiming,(url,options,ms)=>requestJSON(url,options,ms,fetch),safeRequestAttempts,captureWindows,captureAction,privateSetupCheck,qualificationNextAction,bestVerifiedContract,makeSuggestionHandoff,displayedSuggestionWindows,quoteBatchAskRange,{createObjectURL:blob=>{downloads.push({blob});return 'blob:mock';},revokeObjectURL(){}},()=>{},HarnessDate,{hostname:preview?'0dte-options-command-center-test.h69htk56cq.workers.dev':'example.test'});
 const load=async(id,data)=>get(id).onchange({target:{files:[{size:100,text:async()=>JSON.stringify(data)}]}});
 const id='bbdbf613-f3e0-4f68-9cc7-fc090ca84e24';const now=new Date().toISOString();
 if(prime){await load('scanner',{candidates:[{ticker:'SPY',options:[{strike:778,side:'call',expiry:'2026-10-12'}]}]});
 await load('research',{format:'robinhood-research-v1',retrieved_at:now,accounts:[],bars:[],observations:[{instrument:{id,chain_symbol:'SPY',strike_price:778,type:'call',expiration_date:'2026-10-12',trade_value_multiplier:100,state:'active',tradability:'tradable',sellout_datetime:'2099-01-01T00:00:00Z'},quote:{instrument_id:id,bid_price:'.80',ask_price:'.81',updated_at:now},received_at:now}]});
 }return {get,load,tick,calls,storage,downloads,setTime:v=>{time=v;}};
}
const testHealth=({scan_id,generated_at,market_session})=>({scan_id,generated_at,market_session});
const emptyTestBatch=(scan_id,generated_at)=>({format:'candidate-identities-v1',environment:'isolated_test',selection_policy:'private-delta-handoff-v2',generated_at,scan_id,market_session:'OPEN',max_per_ticker:2,candidates:[],included_contracts:0,total_contracts:0,qualifying_contracts:0,omitted_contracts:0});
test('isolated panel retries a mixed feed without accepting a rollback',async()=>{
 const old=emptyTestBatch('test-old','2026-12-03T15:55:00Z'),fresh=emptyTestBatch('test-new','2026-12-03T16:00:00Z');
 const h=await harness([
  Response.json(testHealth(fresh)),Response.json(old),Response.json({}, {status:503}),Response.json(old),
  Response.json(testHealth(fresh)),Response.json(fresh),
  Response.json(testHealth(old)),Response.json(old),Response.json(testHealth(old)),Response.json(old),
 ],new Map(),false,()=>true,true);
 await h.get('load-test-batch').onclick();
 assert.match(h.get('status').textContent,/do not match the latest/);
 assert.match(h.get('batch-identity').textContent,/No batch loaded/);
 await h.get('load-test-batch').onclick();
 assert.match(h.get('batch-identity').textContent,/test-new/);
 const retained=h.storage.get(SESSION_KEY);
 await h.get('load-test-batch').onclick();
 assert.match(h.get('status').textContent,/were not replaced/);
 assert.equal(h.storage.get(SESSION_KEY),retained);
 assert.equal(h.calls.length,5);
});
test('isolated panel distinguishes an expired batch from mismatch or an unknown service error',async()=>{
 const now='2026-12-16T18:16:13Z', batch=emptyTestBatch('test-current',now);
 const stale=()=>Response.json({ok:false,code:'STALE'},{status:503});
 const generic=()=>Response.json({ok:false,code:'FETCH_FAILED'},{status:503});
 const h=await harness([stale(),undefined,stale(),undefined,
  Response.json(testHealth(batch)),Response.json(batch),
  stale(),undefined,stale(),undefined,generic(),undefined,generic(),undefined,
 ],new Map(),false,()=>true,true);
 const expectStale=async()=>{
  await h.get('load-test-batch').onclick();
  assert.match(h.get('status').textContent,/No fresh test scan.*next completed test scan/);
  assert.doesNotMatch(h.get('status').textContent,/do not match/);
  assert.equal(h.get('export-test-suggestion').disabled,true);
 };
 await expectStale();
 assert.match(h.get('batch-identity').textContent,/No batch loaded/);
 await h.get('load-test-batch').onclick();
 assert.match(h.get('batch-identity').textContent,/test-current/);
 const retained=h.storage.get(SESSION_KEY);
 await expectStale();
 assert.equal(h.storage.get(SESSION_KEY),retained);
 await h.get('load-test-batch').onclick();
 assert.match(h.get('status').textContent,/Could not load the test scan and quote batch/);
 assert.equal(h.storage.get(SESSION_KEY),retained);
});
test('isolated loader rejects conflicting scan clocks and non-isolated batch',async()=>{
 const batch=emptyTestBatch('test-new','2026-12-03T16:00:00Z');
 const conflicting={...testHealth(batch),generated_at:'2026-12-03T16:00:01Z'};
 let reads=0;
 await assert.rejects(isolatedBatchLoader(async path=>{
  reads++;return path.endsWith('scan-health.json')?conflicting:batch;
 })(),/do not match/);
 assert.equal(reads,4);
 await assert.rejects(isolatedBatchLoader(async path=>path.endsWith('scan-health.json')?testHealth(batch):{...batch,environment:'production'})(),/do not match/);
});
test('isolated test loads a bounded public batch and keeps private actions disabled',async()=>{
 const batch={format:'candidate-identities-v1',environment:'isolated_test',selection_policy:'private-delta-handoff-v2',generated_at:new Date().toISOString(),scan_id:'test-1',market_session:'OPEN',max_per_ticker:2,candidates:[],included_contracts:0,total_contracts:0,qualifying_contracts:0,omitted_contracts:0};
 const h=await harness([Response.json(testHealth(batch)),Response.json(batch)],new Map(),false,()=>true,true);
 assert.equal(h.get('load-test-batch').hidden,false);
 for(const id of ['load-current','load-recovery','resolve','refresh','check-connection','capture-refresh'])assert.equal(h.get(id).disabled,true,id);
 for(const id of ['load-current','resolve','refresh','capture-refresh'])assert.equal(h.get(id).hidden,true,id);
 assert.match(h.get('batch-intro').textContent,/public contract identities only/);
 await h.get('load-test-batch').onclick();
 assert.deepEqual(h.calls.map(x=>x[0]),['/data/isolated-quote-packet.json']);
 assert.match(h.get('batch-identity').textContent,/test-1/);
 assert.match(h.get('status').textContent,/Import a separate quote-only file/);
 for(const id of ['resolve','refresh','capture-refresh'])assert.equal(h.get(id).disabled,true,id);
 await h.load('research',{format:'robinhood-research-v1',retrieved_at:new Date().toISOString(),accounts:[{account_key:'private',orders:[]}],bars:[],observations:[]});
 assert.match(h.get('status').textContent,/Test mode accepts quote-only files/);
});
test('isolated quote import records original provider clocks for followups without private requests',async()=>{
 const id='bbdbf613-f3e0-4f68-9cc7-fc090ca84e24';
 const now=new Date().toISOString(),expiry='2099-01-01';
 const batch={format:'candidate-identities-v1',environment:'isolated_test',selection_policy:'private-delta-handoff-v2',generated_at:now,scan_id:'test-quote',same_day_chain_coverage:{SUCCESS:1,EMPTY_UNVERIFIED:2,SOURCE_FAILURE:1},market_session:'OPEN',max_per_ticker:2,candidates:[{ticker:'SPY',options:[{contract_id:'SPY:2099-01-01:call:778',strike:778,side:'call',expiry,scanner_ask:.2,setup_context:{scan_id:'test-quote',bar_end:now,execution_state:'PASS',setup_qualified:false,qualification_checks:{},qualification_reasons:['Company-specific catalyst not confirmed']}}]}],included_contracts:1,total_contracts:1,qualifying_contracts:1,omitted_contracts:0};
 const h=await harness([Response.json(testHealth(batch)),Response.json(batch)],new Map(),false,()=>true,true);
 await h.get('load-test-batch').onclick();
 const pack={format:'robinhood-research-v1',coverage_mode:'observations_only',retrieved_at:now,accounts:[],bars:[],observations:[{instrument:{id,chain_symbol:'SPY',strike_price:'778',type:'call',expiration_date:expiry,trade_value_multiplier:'100',state:'active',tradability:'tradable',sellout_datetime:'2099-01-01T20:00:00Z'},quote:{instrument_id:id,bid_price:'.19',ask_price:'.20',updated_at:now,delta:'.40',theta:'-.01'},received_at:now}]};
 await h.load('research',pack);
 assert.match(h.get('batch-counts').textContent,/1 exact metadata matches/);
 assert.deepEqual(h.get('qualification-counts').children.map(x=>x.textContent.split(' · ')[1]),['1 / 1','1 / 1','0 / 1','0 / 1','0 / 1','0 / 1']);
 assert.match(h.get('qualification-coverage').textContent,/2 empty and unverified, 1 source failures/);
 const setup=h.get('rows').children[0].children[5];
 assert.match(setup.children[0].textContent,/Skip this snapshot/);
 assert.match(setup.children[1].textContent,/Company-specific catalyst not confirmed/);
 const saved=JSON.parse(h.storage.get(SESSION_KEY));
 assert.equal(saved.history.length,1);
 assert.equal(saved.history[0].observed_at,now);
 assert.equal(saved.scanner.candidates[0].options[0].setup_context.setup_qualified,false);
 assert.equal(restoreSession(h.storage.get(SESSION_KEY)).scanner.candidates[0].options[0].setup_context.scan_id,'test-quote');
 assert.equal(h.calls.length,1);
 await h.load('research',pack);
 assert.equal(JSON.parse(h.storage.get(SESSION_KEY)).history.length,1);
});
test('primary workflow advances from loading to matching without background requests',async()=>{
 const h=await harness([Response.json({snapshot:{generated_at:new Date().toISOString(),scan_id:'fixed-test',candidates:[{ticker:'TEST',options:[{strike:100,side:'call',expiry:'2099-01-01'}]}],included_contracts:1,qualifying_contracts:3,omitted_contracts:2}})],new Map(),false);
 assert.match(h.get('capture-refresh').textContent,/Load current/);
 await h.get('capture-refresh').onclick();
 assert.match(h.get('capture-refresh').textContent,/Match contracts/);
 assert.match(h.get('batch-identity').textContent,/fixed-test/);
 assert.match(h.get('batch-counts').textContent,/1 selected contracts.*0 matched.*1 unmatched/);
 h.tick();assert.equal(h.calls.length,1);
});
test('passing quote and budget checks do not establish setup eligibility',async()=>{
 const h=await harness();const row=h.get('rows').children[0];
 assert.equal(row.children.length,6);
 assert.equal(row.children[3].textContent,'Above $0.30 · outside budget');
 assert.match(row.children[5].textContent,/Stock setup unavailable/);
 assert.match(h.get('capture-refresh').textContent,/Refresh captured batch/);
 assert.match(h.get('workflow-help').textContent,/does not load a newer scanner batch/);
});
test('capture refresh keeps the batch identity and original contract cohort',async()=>{
 const h=await harness([Response.json({received_at:new Date().toISOString(),observations:[]})]);
 const before=JSON.parse(h.storage.get(SESSION_KEY)).scanner;
 await h.get('capture-refresh').onclick();
 assert.deepEqual(JSON.parse(h.storage.get(SESSION_KEY)).scanner,before);
 assert.match(h.get('batch-counts').textContent,/1 selected contracts.*1 matched.*0 unmatched/);
 assert.equal(h.calls[0][0],'/private/plaid/robinhood/quotes');
});
test('finished capture windows direct the primary action to export without fetching',async()=>{
 const id='bbdbf613-f3e0-4f68-9cc7-fc090ca84e24',now=new Date().toISOString();
 const h=await harness([Response.json({received_at:now,observations:[{quote:{instrument_id:id,bid_price:'.29',ask_price:'.30',updated_at:now}}]})]);
 await h.get('refresh').onclick();
 const original=Date.now;try{Date.now=()=>Date.parse(now)+17*60000;h.tick();
 assert.match(h.get('capture-refresh').textContent,/Export captured/);
 let exported=false;h.get('export-evidence').onclick=()=>{exported=true;};
 h.get('capture-refresh').onclick();assert.equal(exported,true);assert.equal(h.calls.length,1);
 }finally{Date.now=original;}
});
test('invalid scanner import preserves the existing snapshot and mapping',async()=>{
 const h=await harness();assert.equal(h.get('rows').children.length,1);assert.equal(h.get('refresh').disabled,false);
 await h.load('scanner',{wrong:true});h.tick();assert.equal(h.get('rows').children.length,1);assert.equal(h.get('refresh').disabled,false);assert.match(h.get('status').textContent,/Expected scanner candidates/);
});
test('capture refresh shares manual request handler and does not start background requests',async()=>{
 const h=await harness([Response.json({received_at:new Date().toISOString(),observations:[]})]);
 assert.equal(h.calls.length,0);assert.equal(h.get('capture-refresh').disabled,false);
 await h.get('capture-refresh').onclick();assert.equal(h.calls.length,1);
 assert.equal(h.calls[0][0],'/private/plaid/robinhood/quotes');
 h.tick();assert.equal(h.calls.length,1);
 const empty=await harness([Response.json({snapshot:{generated_at:new Date().toISOString(),candidates:[],included_contracts:0}})],new Map(),false);
 assert.equal(empty.get('capture-refresh').disabled,false);
 assert.equal(empty.calls.length,0);
 await empty.get('capture-refresh').onclick();assert.equal(empty.calls.length,1);
 assert.equal(empty.calls[0][0],'/private/plaid/robinhood/candidates');
 empty.tick();assert.equal(empty.calls.length,1);
});
test('connection check immediately shows progress and retains its retry after a sign-in redirect',async()=>{
 let finish;
 const pending=new Promise(resolve=>finish=resolve);
 const h=await harness([pending],new Map(),false);
 const check=h.get('check-connection').onclick();
 assert.match(h.get('authorization-state').textContent,/Checking private connection/);
 assert.match(h.get('connection-state').textContent,/Checking private access/);
 assert.equal(h.get('check-connection').disabled,true);
 finish({type:'opaqueredirect',status:0,ok:false,headers:new Headers()});
 await check;
 assert.match(h.get('status').textContent,/Private sign-in required/);
 assert.equal(h.get('check-connection').disabled,false);
 assert.match(h.get('retry-request').textContent,/connection check/);
 const html=await readFile(new URL('../candidate-quotes.html',import.meta.url),'utf8');
 assert.match(html,/<a id="private-sign-in" href="\/private\/plaid\/robinhood\/sign-in\?return_to=%2Fcandidate-quotes.html" target="_blank" rel="noopener">/);
 assert.ok(html.indexOf('id="private-sign-in"')>html.indexOf('</p>\n<section aria-label="Connection health">'));
});
test('staging denial clears old prices and permits a later retry',async()=>{
 const h=await harness([Response.json({error:'Private routes disabled in staging'},{status:403})]);await h.get('refresh').onclick();assert.match(h.get('status').textContent,/access was denied/);assert.equal(h.get('rows').children[0].children[1].textContent,'Unknown');assert.equal(h.get('refresh').disabled,false);assert.equal(h.calls[0][1].cache,'no-store');
});
test('partial response preserves missing contract mapping for retry, but clears its price',async()=>{
 const h=await harness([Response.json({received_at:new Date().toISOString(),observations:[]})]);await h.get('refresh').onclick();assert.match(h.get('status').textContent,/Missing contracts: 1/);assert.equal(h.get('refresh').disabled,false);assert.equal(h.get('rows').children[0].children[1].textContent,'Unknown');
});
test('unexpected quote ID is rejected without retaining previous price',async()=>{
 const h=await harness([Response.json({observations:[{quote:{instrument_id:'wrong'}}]})]);await h.get('refresh').onclick();assert.match(h.get('status').textContent,/Unexpected quote identity/);assert.equal(h.get('rows').children[0].children[1].textContent,'Unknown');
});
test('loader checks environment before data and displays source timestamp',async()=>{
 const h=await harness([Response.json({environment:'staging'}),Response.json({generated_at:'2026-10-12T14:00:00Z',candidates:[]})]);await h.get('load-scanner').onclick();assert.deepEqual(h.calls.map(x=>x[0]),['/health','/data/candidate-snapshot.json']);assert.match(h.get('snapshot-info').textContent,/Staging.*2026-10-12/);
});
test('production loader rejection preserves prior snapshot without fetching staging data',async()=>{
 const h=await harness([Response.json({environment:'production'})]);await h.get('load-scanner').onclick();assert.equal(h.calls.length,1);assert.equal(h.get('rows').children.length,1);assert.equal(h.get('refresh').disabled,false);assert.match(h.get('status').textContent,/requires the staging/);
});

test('private current loader clears previous mapping and reports current source',async()=>{
 const h=await harness([Response.json({snapshot:{generated_at:'2026-10-14T14:00:00Z',candidates:[],included_contracts:0,qualifying_contracts:0}})]);await h.get('load-current').onclick();assert.match(h.get('snapshot-info').textContent,/Production/);assert.equal(h.calls[0][0],'/private/plaid/robinhood/candidates');assert.equal(h.get('refresh').disabled,true);
});
test('staging validation loader preserves the frozen contract cohort and clears earlier mapping',async()=>{
 const p={format:'shadow-evidence-v1',packet_id:'a'.repeat(64),scan_id:'staging-test',generated_at:'2026-10-15T13:36:00Z',captured_at:'2026-10-15T13:37:00Z',market_session:'OPEN',candidates:[{candidate_id:'TEST',ticker:'TEST',contract:{contract_id:'TEST',strike:100,side:'put',expiry:'2026-10-16'}}]};
 const h=await harness([Response.json(p)]);await h.get('load-validation').onclick();assert.equal(h.calls[0][0],'/data/staging-shadow-evidence-latest.json');assert.match(h.get('snapshot-info').textContent,/STAGING VALIDATION/);assert.equal(h.get('refresh').disabled,true);assert.match(h.get('rows').children[0].children[0].textContent,/TEST/);
});
test('network failures clear quotes and preserve retry without assuming expired authorization',async()=>{
 const h=await harness([Promise.reject(new TypeError('Failed to fetch'))]);await h.get('refresh').onclick();assert.match(h.get('status').textContent,/network and retry/);assert.equal(h.get('rows').children[0].children[1].textContent,'Unknown');assert.equal(h.get('refresh').disabled,false);assert.match(h.get('rows').children[0].children[3].textContent,/Unknown/);
});
test('metadata resolution checks returned identities before automatic refresh',async()=>{
 const h=await harness([Response.json({results:[{contract:{ticker:'QQQ',strike:778,side:'call',expiry:'2026-10-12'},status:'EXACT_METADATA_MATCH',instrument:{}}]})]);await h.get('resolve').onclick();assert.match(h.get('status').textContent,/Unexpected contract/);assert.equal(h.calls.length,1);assert.equal(h.get('refresh').disabled,true);
});
test('resolved metadata triggers quotes, preserves unresolved contracts, and evaluates live ask',async()=>{
 const id='bbdbf613-f3e0-4f68-9cc7-fc090ca84e24',now=new Date().toISOString(),c={ticker:'SPY',strike:778,side:'call',expiry:'2026-10-12'};
 const h=await harness([Response.json({results:[{contract:c,status:'EXACT_METADATA_MATCH',instrument:{id,chain_symbol:'SPY',strike_price:778,type:'call',expiration_date:c.expiry,state:'active',tradability:'tradable',trade_value_multiplier:100,sellout_datetime:'2099-01-01T00:00:00Z'}}]}),Response.json({received_at:now,observations:[{quote:{instrument_id:id,bid_price:'.29',ask_price:'.30',updated_at:now}}]})]);
 await h.get('resolve').onclick();assert.deepEqual(h.calls.map(x=>x[0]),['/private/plaid/robinhood/resolve','/private/plaid/robinhood/quotes']);assert.equal(h.get('rows').children[0].children[3].textContent,'Within $0.10–$0.30');
});
test('reload restores history and mapping without fetching or resetting timestamps',async()=>{
 const id='bbdbf613-f3e0-4f68-9cc7-fc090ca84e24',now=new Date().toISOString();
 const h=await harness([Response.json({received_at:now,observations:[{quote:{instrument_id:id,bid_price:'.29',ask_price:'.30',updated_at:now}}]})]);
 await h.get('refresh').onclick();const saved=JSON.parse(h.storage.get(SESSION_KEY));
 assert.equal(saved.history.length,1);
 const resumed=await harness([],h.storage,false,()=>false);
 assert.match(resumed.get('session-info').textContent,/Restored/);assert.equal(resumed.calls.length,0);assert.equal(resumed.get('refresh').disabled,false);
 await resumed.get('load-validation').onclick();assert.equal(resumed.calls.length,0);assert.equal(JSON.parse(h.storage.get(SESSION_KEY)).history[0].received_at,now);
 await resumed.get('clear-session').onclick();assert.ok(h.storage.has(SESSION_KEY));
 const cleared=await harness([],h.storage,false);await cleared.get('clear-session').onclick();assert.equal(h.storage.has(SESSION_KEY),false);
});
test('fresh-only filter hides above-limit quotes without losing refresh mappings',async()=>{
 const h=await harness();h.get('verified-only').checked=true;h.get('verified-only').onchange();assert.equal(h.get('rows').children.length,0);assert.equal(h.get('refresh').disabled,false);assert.match(h.get('quote-summary').textContent,/1 above \$0.30/);
});
test('blocked tab storage does not prevent quote rendering and warns to export',async()=>{
 const storage={get(){throw Error('blocked');},set(){throw Error('quota');},delete(){}};
 const h=await harness([],storage);assert.equal(h.get('rows').children.length,1);assert.equal(h.get('refresh').disabled,false);assert.match(h.get('session-info').textContent,/unavailable.*Export/);
});
test('request timings survive export and reload while provider clocks remain unchanged',async()=>{
 const id='bbdbf613-f3e0-4f68-9cc7-fc090ca84e24',received=new Date().toISOString(),observed=new Date(Date.parse(received)-1000).toISOString();
 const h=await harness([Response.json({received_at:received,request_timing:{setup_ms:40,quote_ms:20,worker_ms:65,access_token:'secret'},observations:[{quote:{instrument_id:id,bid_price:'.29',ask_price:'.30',updated_at:observed}}]})]);
 await h.get('refresh').onclick();
 const saved=JSON.parse(h.storage.get(SESSION_KEY)),q=saved.history[0];
 assert.equal(q.observed_at,observed);assert.equal(q.received_at,received);
 assert.equal(q.request_timing.setup_ms,40);assert.equal(q.request_timing.quote_ms,20);assert.equal(q.request_timing.worker_ms,65);assert.ok(q.request_timing.browser_ms>=0);
 assert.ok(!JSON.stringify(saved).includes('secret'));assert.match(h.get('status').textContent,/Refresh request:/);
 assert.match(h.get('request-stages').textContent,/Setup: 0.040 s.*Quote retrieval: 0.020 s.*Whole Worker handler: 0.065 s/);
 const exported=quoteEvidenceInput(saved.scanner,saved.history,received);assert.deepEqual(exported.observations[0].request_timing,q.request_timing);
 const resumed=await harness([],h.storage,false);assert.equal(resumed.calls.length,0);
 assert.deepEqual(JSON.parse(h.storage.get(SESSION_KEY)).history[0],q);
 assert.match(resumed.get('request-stages').textContent,/Setup: 0.040 s/);
});





test('empty current batch disables matching and explains how to proceed',async()=>{
 const h=await harness([Response.json({snapshot:{generated_at:new Date().toISOString(),candidates:[],included_contracts:0,qualifying_contracts:0}})],new Map(),false);
 await h.get('load-current').onclick();
 assert.equal(h.get('resolve').disabled,true);
 assert.equal(h.get('refresh').disabled,true);
 assert.match(h.get('resolve-help').textContent,/no candidates/);
 assert.match(h.get('connection-state').textContent,/Private service reached/);
 assert.equal(h.calls.length,1);
});

test('private sign-in failure is visible beside connection and request controls',async()=>{
 const h=await harness([new Response('<html>Sign in</html>',{status:200,headers:{'content-type':'text/html'}})],new Map(),false);
 await h.get('load-current').onclick();
 assert.match(h.get('connection-state').textContent,/Private sign-in required/);
 assert.match(h.get('status').textContent,/sign in/);
 assert.equal(h.get('resolve').disabled,true);
 assert.equal(h.get('load-current').disabled,false);
});
test('failed batch request exports diagnostics before matching and retries only on tap',async()=>{
 const h=await harness([Promise.reject(new TypeError('offline')),Response.json({snapshot:{generated_at:new Date().toISOString(),candidates:[],included_contracts:0,qualifying_contracts:0}})],new Map(),false);
 await h.get('load-current').onclick();assert.equal(h.calls.length,1);assert.equal(h.get('resolve').disabled,true);assert.equal(h.get('export-evidence').disabled,false);assert.equal(h.get('retry-request').disabled,false);
 const saved=JSON.parse(h.storage.get(SESSION_KEY));assert.equal(saved.requests[0].code,'NETWORK');assert.equal(saved.scanner,null);
 await h.get('retry-request').onclick();assert.equal(h.calls.length,2);assert.equal(h.get('retry-request').disabled,true);assert.match(h.get('last-success').textContent,/candidates/);assert.equal(JSON.parse(h.storage.get(SESSION_KEY)).requests.length,2);
});
test('active authorization survives a separately reported batch-service failure',async()=>{
 const h=await harness([Response.json({connected:true,expires_at:'2026-10-22T18:47:28Z'}),Response.json({},{status:502})],new Map(),false);
 await h.get('check-connection').onclick();await h.get('load-current').onclick();
 assert.match(h.get('authorization-state').textContent,/Authorized until/);assert.match(h.get('connection-state').textContent,/Scanner batch could not be loaded/);assert.doesNotMatch(h.get('status').textContent,/reconnect/i);
 assert.deepEqual(JSON.parse(h.storage.get(SESSION_KEY)).requests.map(x=>x.code),['SUCCESS','SERVICE']);
});
test('live quote success replaces unchecked copy without claiming expiry or renewal',async()=>{
 const h=await harness([Response.json({received_at:new Date().toISOString(),observations:[]})]);
 await h.get('refresh').onclick();
 assert.match(h.get('authorization-state').textContent,/quote request succeeded in this visit/);
 assert.match(h.get('authorization-state').textContent,/expiry and rotating-token renewal have not been checked/);
 assert.doesNotMatch(h.get('authorization-state').textContent,/Authorized until/);
 const restored=await harness([],h.storage,false);
 assert.doesNotMatch(restored.get('authorization-state').textContent,/succeeded in this visit/);
 assert.equal(restored.calls.length,0);
});
test('successful quotes preserve explicit connection status and later failures remain visible',async()=>{
 const h=await harness([Response.json({connected:true,expires_at:'2099-01-01T00:00:00Z'}),Response.json({received_at:new Date().toISOString(),observations:[]}),new Response('<html>Sign in</html>',{status:200,headers:{'content-type':'text/html'}})]);
 await h.get('check-connection').onclick();
 await h.get('refresh').onclick();
 assert.match(h.get('authorization-state').textContent,/Authorized until 2099/);
 await h.get('refresh').onclick();
 assert.match(h.get('connection-state').textContent,/Private sign-in required/);
 assert.match(h.get('status').textContent,/sign in/);
 assert.equal(h.calls.length,3);
 const html=await readFile(new URL('../candidate-quotes.html',import.meta.url),'utf8');
 assert.match(html,/if a request requires sign-in or renewal/);
 assert.match(html,/A successful quote request does not require reconnecting/);
});
test('a failed replacement load retains the original batch and captured evidence',async()=>{
 const id='bbdbf613-f3e0-4f68-9cc7-fc090ca84e24',now=new Date().toISOString();
 const h=await harness([Response.json({received_at:now,observations:[{quote:{instrument_id:id,bid_price:'.29',ask_price:'.30',updated_at:now}}]}),Response.json({},{status:502})]);
 await h.get('refresh').onclick();const before=JSON.parse(h.storage.get(SESSION_KEY));await h.get('load-current').onclick();const after=JSON.parse(h.storage.get(SESSION_KEY));
 assert.deepEqual(after.history,before.history);assert.deepEqual(after.scanner,before.scanner);assert.equal(h.get('refresh').disabled,false);
});

test('failed imports and staging loads preserve captured evidence and recovery timestamps',async()=>{
 const id='bbdbf613-f3e0-4f68-9cc7-fc090ca84e24',now=new Date().toISOString();
 const h=await harness([Response.json({received_at:now,observations:[{quote:{instrument_id:id,bid_price:'.29',ask_price:'.30',updated_at:now}}]}),Response.json({environment:'staging'}),Response.json({candidates:[]}),Response.json({format:'wrong'})]);
 await h.get('refresh').onclick();const before=JSON.parse(h.storage.get(SESSION_KEY));
 const unchanged=()=>{const after=JSON.parse(h.storage.get(SESSION_KEY));for(const key of ['scanner','observations','history','source'])assert.deepEqual(after[key],before[key]);assert.equal(h.get('refresh').disabled,false);};
 await h.load('scanner',{wrong:true});unchanged();
 await h.load('research',{wrong:true});unchanged();
 await h.get('load-scanner').onclick();assert.match(h.get('status').textContent,/timestamp/);unchanged();
 await h.get('load-validation').onclick();assert.match(h.get('status').textContent,/evidence packet/);unchanged();
});
test('successful staging replacement clears captured history only after validation',async()=>{
 const id='bbdbf613-f3e0-4f68-9cc7-fc090ca84e24',now=new Date().toISOString();
 const h=await harness([Response.json({received_at:now,observations:[{quote:{instrument_id:id,bid_price:'.29',ask_price:'.30',updated_at:now}}]}),Response.json({environment:'staging'}),Response.json({generated_at:now,candidates:[]})]);
 await h.get('refresh').onclick();assert.equal(JSON.parse(h.storage.get(SESSION_KEY)).history.length,1);
 await h.get('load-scanner').onclick();const after=JSON.parse(h.storage.get(SESSION_KEY));assert.deepEqual(after.history,[]);assert.deepEqual(after.observations,[]);assert.equal(h.get('refresh').disabled,true);
});



test('isolated export matches the rendered winner and original receipt, omitting broker identity',async()=>{
 const now=Date.parse('2026-12-09T15:05:05Z'),datetime=t=>new Date(t).toISOString();
 const expiry='2026-12-09',open=Date.parse('2026-12-09T14:30:00Z'),close=Date.parse('2026-12-09T21:00:00Z');
 const generated_at=datetime(now-3);
 const ticker='SPY', contract_id=`SPY:${expiry}:call:778.0`, id='b0a5182b-f4b0-4541-be93-c9255cd1f81b';
 const context={scan_id:'test-render',bar_end:generated_at,bar_complete:true,execution_state:'TRIGGERED',
  setup_qualified:true,direction:'UP',side:'call',dte:0,near_atm:true,volume:40,
  qualification_checks:{current_session_data:true,direction_confirmed:true,momentum_confirmed:true,catalyst_confirmed:true},qualification_reasons:[]};
 const batch={...emptyTestBatch('test-render',generated_at),qa_ask_range:{ask_min:0,ask_max:null},candidates:[{ticker,options:[{contract_id,strike:778,side:'call',expiry,scanner_ask:1.85,setup_context:context}]}],included_contracts:1,total_contracts:1,qualifying_contracts:1};
 const health={...testHealth(batch),session_open_at:datetime(open),session_close_at:datetime(close)};
 const revision='sha256:'+'b'.repeat(64);
 const h=await harness([Response.json(health),Response.json(batch)],new Map(),false,()=>true,true,{environment:'isolated_test',build_sha:'a'.repeat(40)},now,revision);
 const button=h.get('export-test-suggestion');
 await h.get('load-test-batch').onclick();
 assert.equal(button.disabled,true);
 const pack={format:'robinhood-research-v1',coverage_mode:'observations_only',retrieved_at:datetime(now),accounts:[],bars:[],
  observations:[{instrument:{id,chain_symbol:ticker,strike_price:'778',type:'call',expiration_date:expiry,
   trade_value_multiplier:'100',state:'active',tradability:'tradable',sellout_datetime:datetime(close-1000)},
   quote:{instrument_id:id,bid_price:'1.84',ask_price:'1.86',ask_size:2,bid_size:1,updated_at:datetime(now-2),delta:'.40',theta:'-.01'},received_at:datetime(now)}]};
 await h.load('research',pack);
 assert.equal(button.disabled,false,h.get('status').textContent+' || '+h.get('quote-summary').textContent);
 h.setTime(now+1200);
 button.onclick();
 assert.equal(h.downloads.length,0);
 assert.match(h.get('test-suggestion-export-status').textContent,/next update/);
 h.setTime(now);h.tick();button.onclick();
 assert.match(h.get('test-suggestion-export-status').textContent,/Confirm the file/);
 assert.equal(h.downloads[0].name,'isolated-displayed-suggestion.json');
 const output=await h.downloads[0].blob.text(), file=JSON.parse(output);
 assert.equal(output.includes(id),false);
 assert.match(h.get('quote-summary').textContent,/SPY:.*778\.0 · ask \$1\.86/);
 assert.equal(file.display.displayed_ask,1.86);assert.equal(file.quote.ask,1.86);
 assert.equal(file.quote.observed_at,datetime(now-2));assert.equal(file.quote.received_at,datetime(now));
 assert.equal(file.display.filters.expiry_window,'0_14_research');assert.equal(file.display.scan_revision,revision);
 // The actual test exporter never guesses the fee schedule or future trading dates.
 assert.equal(file.round_trip_fees_per_contract,null);assert.deepEqual(file.future_sessions,[]);
 assert.ok(h.calls.every(r=>!r[0].startsWith('/private/')));
 assert.deepEqual({ask_min:file.display.filters.ask_min,ask_max:file.display.filters.ask_max},{ask_min:0,ask_max:null});
 assert.match(h.get('qa-band-description').textContent,/any valid positive ask/);
 assert.deepEqual(restoreSession(h.storage.get(SESSION_KEY),now).scanner.qa_ask_range,{ask_min:0,ask_max:null});
 const frozen=freezeSuggestion(file,now);
 assert.equal(frozen.entry_quote.ask,1.86);assert.equal(frozen.scan_revision,revision);
 assert.equal(h.get('book-capture-clock').hidden,true);
 assert.match(h.get('test-suggestion-clock').textContent,/5m 15:10:05\.000–15:11:05\.000 UPCOMING/);
 assert.deepEqual(displayedSuggestionWindows(file),frozen.checkpoints.filter(x=>['5','10','15'].includes(x.key)));
 h.setTime(now+59_998);h.tick();h.setTime(now+60_000);button.onclick();
 assert.equal(h.downloads.length,1);
 assert.match(h.get('test-suggestion-export-status').textContent,/no longer current/);
 h.setTime(now);
 await h.load('research',{...pack,observations:[{...pack.observations[0],received_at:datetime(now+1),instrument:{...pack.observations[0].instrument,sellout_datetime:datetime(now+13*60_000)}}]});
 h.setTime(now+1);h.tick();button.onclick();
 assert.match(h.get('test-suggestion-export-status').textContent,/15 min window unavailable/);
 assert.equal(h.downloads.length,2);
 await h.load('scanner',batch);
 await h.load('research',pack);
 assert.equal(button.disabled,true);
});

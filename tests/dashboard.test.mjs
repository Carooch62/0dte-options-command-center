import test from 'node:test';import assert from 'node:assert/strict';
import {displayState,selectableContracts,requestPublished,tradePL,riskSummary,validTrade,stateLabel,quoteProvenance} from '../dashboard-logic.js';
import worker from '../worker.js';
const now=Date.parse('2026-09-30T14:00:00Z');const data={generated_at:'2026-09-30T13:59:00Z',market_session:'OPEN',session_open_at:'2026-09-30T13:30:00Z',session_close_at:'2026-09-30T20:00:00Z'};
test('expired cards demote without new scan',()=>{const r={bar_end:data.generated_at,execution_state:'TRIGGERED'};assert.equal(displayState(r,data,now),'TRIGGERED');assert.equal(displayState(r,data,now+10*60000),'STALE PRICE DATA');});
test('unknown quote time never shows confirmation',()=>{assert.equal(displayState({bar_end:data.generated_at,execution_state:'CONFIRMED',preferred_contracts:[{}]},data,now),'WATCH');});
test('display labels distinguish a level cross from a qualified setup',()=>{
 assert.equal(stateLabel({setup_qualified:false},'TRIGGERED'),'LEVEL CROSSED · UNQUALIFIED');
 assert.equal(stateLabel({setup_qualified:true},'TRIGGERED'),'TRIGGERED');
 assert.equal(stateLabel({},'PASS'),'SKIP');
});
test('quote provenance exposes source timing without inventing freshness',()=>{
 const p=quoteProvenance({source:'CBOE delayed options',option_timestamp:'2026-09-30T13:45:00Z',collected_at:'2026-09-30T14:00:00Z',minimum_delay_minutes:15,timestamp_basis:'EXCHANGE_REPORTED'});
 assert.equal(p.source_class,'DELAYED_RESEARCH');assert.equal(p.minimum_delay_minutes,15);assert.equal(p.freshness,'UNKNOWN');
 assert.equal(quoteProvenance({source:'Robinhood'}).source_class,'BROKER_SOURCE');
});
test('matching run required',()=>{assert.equal(requestPublished({scan_id:'other'},'requested'),false);assert.equal(requestPublished({scan_id:'requested'},'requested'),true);});
test('price filters include retained higher-priced contracts',()=>{const r={eligible_contracts:[{side:'call',delta:.4,delta_verified:true,ask:.4,quote_valid:true,delta_ok:true,tight_spread:true}]};assert.equal(selectableContracts(r).length,0);assert.equal(selectableContracts(r,.1,.5).length,1);});
test('journal and risk use fees and open positions',()=>{const t={ticker:'TEST',contract:'C',time:'2026-09-30T13:30:00Z',entry:.2,exit:.3,qty:2,fees:1.3};assert(validTrade(t));assert(Math.abs(tradePL(t)-18.7)<1e-8);assert(!validTrade({...t,qty:1.5}));const r=riskSummary({perTrade:20,maxExposure:50},[{...t,exit:null}],.25,1,new Date(now));assert.equal(r.alerts.length,2);});
test('worker rejects invalid requests before GitHub access',async()=>{const r=await worker.fetch(new Request('https://example.org/refresh',{method:'POST',headers:{Origin:'https://carooch62.github.io','Content-Type':'application/json'},body:JSON.stringify({request_id:'bad'})}),{GITHUB_TOKEN:'test'});assert.equal(r.status,400);});
test('worker passes request id and filters run status',async()=>{const old=globalThis.fetch;let body;globalThis.fetch=async(url,opts)=>{if(url.endsWith('/dispatches')){body=JSON.parse(opts.body);return new Response(null,{status:204});}return Response.json({workflow_runs:[{id:1,display_title:'Scan other-run (manual)',status:'completed'},{id:2,display_title:'Scan wanted-id (manual)',status:'in_progress'}]});};try{const r=await worker.fetch(new Request('https://example.org/refresh',{method:'POST',headers:{Origin:'https://carooch62.github.io','Content-Type':'application/json'},body:JSON.stringify({request_id:'wanted-id'})}),{GITHUB_TOKEN:'test'});assert.equal(r.status,202);assert.equal(body.inputs.request_id,'wanted-id');const h=await worker.fetch(new Request('https://example.org/health?request_id=wanted-id'),{GITHUB_TOKEN:'test'});assert.equal((await h.json()).latestRun.id,2);}finally{globalThis.fetch=old;}});
test('worker CORS preflight has empty 204 body',async()=>{const r=await worker.fetch(new Request('https://example.org/refresh',{method:'OPTIONS',headers:{Origin:'https://carooch62.github.io'}}),{});assert.equal(r.status,204);assert.equal(await r.text(),'');});

import {refreshProgress,publishedReceipt} from '../refresh-progress.js';
const step=(name,status,conclusion=null)=>({name,status,conclusion});
test('refresh progress follows actual scan and publication steps',()=>{
 const scan=step('Scan, enrich, and validate','in_progress');
 let p=refreshProgress({run:{status:'in_progress',steps:[scan]}});
 assert.equal(p[2].state,'done');assert.equal(p[3].state,'active');assert.equal(p[4].state,'waiting');
 p=refreshProgress({run:{status:'completed',conclusion:'success',steps:[{...scan,status:'completed',conclusion:'success'},step('Publish validated data or failure health','completed','success')]}});
 assert.equal(p[4].state,'done');assert.equal(p[5].state,'active');
 assert(refreshProgress({published:true}).every(s=>s.state==='done'));
});
test('failed scan cannot appear published by failure-health commit',()=>{
 const p=refreshProgress({run:{status:'completed',conclusion:'failure',steps:[step('Scan, enrich, and validate','completed','failure'),step('Publish validated data or failure health','completed','success')]}});
 assert.equal(p[3].state,'failed');assert.equal(p[4].state,'waiting');assert.equal(p[5].state,'waiting');
});
test('missing job details do not invent a failed stage',()=>{
 const p=refreshProgress({run:{status:'completed',conclusion:'success',steps:[]}});
 assert(!p.some(s=>s.state==='failed'));assert.equal(p[5].state,'active');
});
test('uncertain dispatch remains pending; prior published requests remain verifiable',()=>{
 assert.equal(refreshProgress({requestStatus:'unknown'})[0].state,'active');
 assert.equal(publishedReceipt({scan_id:'newer'},[{scan_id:'mine',generated_at:'time'}],'mine').generated_at,'time');
 assert.equal(publishedReceipt({scan_id:'newer'},[],'mine'),null);
});

import {dataStatus} from '../dashboard-logic.js';
import {scheduledScan,regularWeekday} from '../worker.js';
test('stale bars, stale snapshots and missing downloads have distinct explanations',()=>{
 assert.equal(dataStatus({bar_end:'2026-09-30T13:45:00Z'},data,now).state,'STALE PRICE DATA');
 assert.match(dataStatus({bar_end:'2026-09-30T13:45:00Z'},data,now).detail,/15.0 min/);
 assert.equal(dataStatus({bar_end:data.generated_at},{...data,generated_at:'2026-09-30T13:45:00Z'},now).state,'STALE SCAN');
 assert.equal(dataStatus({bar_end:data.generated_at},{...data,generated_at:null},now).state,'DATA UNAVAILABLE');
 assert.equal(dataStatus({bar_end:data.generated_at},data,now),null);
});
test('scheduler respects New York hours in winter and summer',()=>{
 assert(regularWeekday(new Date('2026-09-30T13:31:00Z')));
 assert(!regularWeekday(new Date('2026-09-30T20:01:00Z')));
 assert(!regularWeekday(new Date('2026-12-01T14:01:00Z')));
 assert(regularWeekday(new Date('2026-12-01T14:31:00Z')));
 assert(!regularWeekday(new Date('2026-10-03T15:00:00Z')));
});
test('scheduler skips queued/recent runs and dispatches when overdue',async()=>{
 const old=globalThis.fetch;let runs=[],sent=0;
 globalThis.fetch=async(url,opts)=>{if(url.endsWith('/dispatches')){sent++;assert.match(JSON.parse(opts.body).inputs.request_id,/^scheduled-/);return new Response(null,{status:204});}return Response.json({workflow_runs:runs});};
 try{
 const env={GITHUB_TOKEN:'test'},clock=new Date(now);
 assert.equal(await scheduledScan(env,clock),'dispatched');assert.equal(sent,1);
 runs=[{status:'queued',created_at:'2026-09-30T13:00:00Z'}];assert.equal(await scheduledScan(env,clock),'already-running');
 runs=[{status:'completed',display_title:'Scan scheduled-'+Math.floor(now/300000)+' (manual)'}];assert.equal(await scheduledScan(env,clock),'already-requested');assert.equal(sent,1);
 runs=[{status:'completed',display_title:'Scan user-request (manual)',created_at:'2026-09-30T13:58:00Z'}];assert.equal(await scheduledScan(env,clock),'dispatched');assert.equal(sent,2);
 assert.equal(await scheduledScan(env,new Date('2026-09-30T22:00:00Z')),'outside-session');
 }finally{globalThis.fetch=old;}
});

import {contractExplanation,contractRank} from '../dashboard-logic.js';
test('contract messages distinguish coverage, missing delta and low delta',()=>{
 assert.match(contractExplanation({chain_status:'NOT_SCANNED'}),/not scanned/);
 assert.match(contractExplanation({chain_status:'SOURCE_FAILURE'}),/source failed/);
 assert.match(contractExplanation({chain_status:'NO_EXPIRATION_TODAY'}),/no contracts expiring today/);
 const base={ask:.2,bid:.19,side:'put',delta:-.1,delta_verified:true,quote_valid:true,tight_spread:true,volume:100,near_atm:true,direction_aligned:true,expiry_verified:true};
 assert.match(contractExplanation({options:[base]}),/1 absolute delta outside 0.30–0.50/);
 assert(!contractExplanation({options:[base]}).includes('delta missing'));
 assert.match(contractExplanation({options:[{...base,delta:null,delta_verified:false}]}),/1 delta missing/);
 assert.match(contractExplanation({options:[{...base,ask:.8}]}),/None of the 1 returned/);
 assert.equal(contractRank({chain_status:'NOT_SCANNED'}),0);
 assert.equal(contractRank({chain_status:'SUCCESS',options:[base]}),1);
});

import {recordedState,matchesState,robinhoodStockUrl,snapshotUsable} from '../dashboard-logic.js';
test('stale data retains recorded status without making it current',()=>{
 const row={execution_state:'TRIGGERED',bar_end:data.generated_at},later=now+10*60000;
 assert.equal(recordedState(row),'TRIGGERED');
 assert.equal(displayState(row,data,later),'STALE PRICE DATA');
 assert(matchesState(row,data,'TRIGGERED',later));
 assert(!matchesState(row,data,'STALE PRICE DATA',later));
 assert(!snapshotUsable(data,later));
});
test('Robinhood links target a stock page and reject invalid symbols',()=>{
 assert.equal(robinhoodStockUrl('spy'),'https://robinhood.com/stocks/SPY');
 assert.equal(robinhoodStockUrl('BRK.B'),'https://robinhood.com/stocks/BRK.B');
 assert.equal(robinhoodStockUrl('SPY?order=buy'),null);
 assert.equal(robinhoodStockUrl(''),null);
});

test('recorded setup survives unavailable execution data without becoming a live signal',()=>{
 const row={execution_state:'DATA UNAVAILABLE',bar_end:data.generated_at,last_status:{state:'TRIGGERED',observed_at:data.generated_at}};
 assert.equal(recordedState(row),'TRIGGERED');
 assert(matchesState(row,data,'TRIGGERED',now+10*60000));
 assert.equal(displayState(row,data,now+10*60000),'STALE PRICE DATA');
 assert.equal(recordedState({execution_state:'DATA UNAVAILABLE'}),'NO RECORDED STATUS');
});

import {closedReceipt} from '../refresh-progress.js';
test('closed request finishes without pretending a new snapshot was published',()=>{
 const health={status:'CLOSED',request_id:'wanted',updated_at:'2026-10-01T00:57:00Z'};
 assert.equal(closedReceipt([],health,'other'),null);
 const receipt=closedReceipt([],health,'wanted');assert.equal(receipt.status,'CLOSED');
 assert.equal(closedReceipt([{...receipt,scan_id:'wanted'}],{...health,request_id:'later'},'wanted').status,'CLOSED');
 assert.equal(publishedReceipt({},[receipt],'wanted'),null);
 const steps=refreshProgress({closed:true});
 assert(!steps.some(s=>s.state==='active'));
 assert.equal(steps.find(s=>s.id==='scan').state,'skipped');
 assert.equal(steps.at(-1).label,'Market closed');
});

import {refreshBlocksNewRequest,publicationCheckExpired} from '../refresh-progress.js';
test('completed run never locks refresh buttons while publication is checked',()=>{
 const request={started:now-10000,run:{status:'completed',conclusion:'success'},verificationStarted:now-90000};
 assert.equal(refreshBlocksNewRequest(request,now),false);
 assert.equal(publicationCheckExpired(request,now),true);
 assert.equal(publicationCheckExpired({...request,verificationStarted:now-10000},now),false);
 assert.equal(refreshBlocksNewRequest({...request,run:{status:'in_progress'}},now),true);
 assert.equal(refreshBlocksNewRequest({...request,started:now-21*60000,run:{status:'queued'}},now),false);
});

import {followExistingScan,verifiedRefresh} from '../refresh-progress.js';
test('saved unverified refresh reconciles with matching late closed health',()=>{
 const saved={id:'old-request',unverified:true,finished:now,started:now-120000};
 const result=verifiedRefresh(saved,{},[],{status:'CLOSED',request_id:saved.id,updated_at:new Date(now-60000).toISOString()},now);
 assert.equal(result.unverified,false);assert.equal(result.closed.status,'CLOSED');
 assert.equal(result.finished,now-60000);assert.equal(result.receipt,null);
 assert.equal(saved.unverified,true);
 assert.equal(verifiedRefresh(saved,{},[],{status:'CLOSED',request_id:'unrelated'},now),null);
});
test('saved unverified refresh resolves from late receipt after newer scan replaces health',()=>{
 const saved={id:'old-request',unverified:true,finished:now};
 const result=verifiedRefresh(saved,{scan_id:'newer'},[{scan_id:saved.id,generated_at:new Date(now-60000).toISOString(),coverage:{stocks_received:200}}],{status:'CLOSED',request_id:'newer'},now);
 assert.equal(result.unverified,false);assert.equal(result.receipt.scan_id,saved.id);assert.equal(result.closed,null);
 assert.equal(verifiedRefresh(saved,{scan_id:'newer'},[],null,now),null);
});

import {contractShortlist} from '../dashboard-logic.js';
const pickOption={contract_id:'A',side:'call',strike:100,expiry:'2026-09-30',ask:.25,bid:.23,spread:.02,spread_pct:8,delta:.3,delta_verified:true,quote_valid:true,delta_ok:true,tight_spread:true,expiry_verified:true,near_atm:true,volume:100,distance_pct:1};
test('shortlist ranks preferred delta then spread and obeys budget and direction',()=>{
 const row={direction:'UP',execution_state:'WATCH',bar_end:data.generated_at,eligible_contracts:[pickOption,{...pickOption,contract_id:'B',delta:.45,spread_pct:10},{...pickOption,contract_id:'C',delta:.4,spread_pct:5},{...pickOption,contract_id:'PUT',side:'put',delta:-.5},{...pickOption,contract_id:'COST',ask:.8,delta:.5}]};
 const picks=contractShortlist(row,data,.1,.3,now);
 assert.deepEqual(picks.map(p=>p.option.contract_id),['C','B','A']);assert.equal(picks[0].label,'PRIMARY WATCH');
 assert(!contractShortlist({...row,direction:'NEUTRAL'},data,.1,.3,now).length);
 assert.equal(contractShortlist({...row,direction:'DOWN'},data,.1,.3,now)[0].option.side,'put');
 assert(!contractShortlist(row,data,.1,.2,now).length);
});
test('shortlist never marks stale expired or pass setup as primary watch',()=>{
 const row={direction:'UP',execution_state:'PASS',bar_end:data.generated_at,eligible_contracts:[pickOption]};
 assert.equal(contractShortlist(row,data,.1,.3,now)[0].label,'CONTRACT TO MONITOR');
 assert.equal(contractShortlist({...row,execution_state:'TRIGGERED'},data,.1,.3,now+10*60000)[0].label,'HISTORICAL MATCH');
 assert.equal(contractShortlist(row,data,.1,.3,now+86400000)[0].label,'EXPIRED · HISTORY ONLY');
});
test('shortlist rejects bad quotes and unverified delta and deduplicates contracts',()=>{
 const row={direction:'UP',execution_state:'WATCH',bar_end:data.generated_at,eligible_contracts:[pickOption,pickOption,{...pickOption,contract_id:'X',delta_verified:false},{...pickOption,contract_id:'Y',bid:0}]};
 assert.equal(contractShortlist(row,data,.1,.3,now).length,1);
});

test('opening wait completes request without claiming published market data',()=>{
 const now=Date.now(),request={id:'opening',started:now-10000,unverified:true};
 const health={status:'WAITING_FOR_BAR',request_id:'opening',updated_at:new Date(now).toISOString(),retry_after:'2026-10-01T13:35:00Z'};
 const result=verifiedRefresh(request,{},[],health,now);
 assert.equal(result.waiting.status,'WAITING_FOR_BAR');assert.equal(result.receipt,null);assert.equal(result.failed,false);assert.equal(result.unverified,false);
 const receipt={scan_id:request.id,status:health.status,completed_at:health.updated_at,retry_after:health.retry_after};
 assert.equal(publishedReceipt({},[receipt],request.id),null);
 assert.equal(verifiedRefresh(request,{},[receipt],{request_id:'later'},now).waiting.status,'WAITING_FOR_BAR');
 assert.equal(verifiedRefresh(request,{},[],{...health,request_id:'other'},now),null);
 const steps=refreshProgress({waiting:true});
 assert.equal(steps.find(s=>s.id==='scan').state,'skipped');assert.equal(steps.at(-1).label,'Waiting for first bar');
 assert.equal(refreshBlocksNewRequest({...result,run:{status:'completed'}},now),false);
});

test('a busy refresh follows the exact existing scan to its publication',()=>{
 const request={id:'manual-request',started:1000,requestStatus:'sending'};
 const following=followExistingScan(request,'scheduled-123456');
 assert.equal(following.id,'scheduled-123456');
 assert.equal(refreshProgress({following:following.following})[0].label,'Following existing scan');
 assert.equal(verifiedRefresh(following,{scan_id:'scheduled-123457'},[],null),null);
 assert.equal(verifiedRefresh(following,{scan_id:'scheduled-123456'},[],null).receipt.scan_id,'scheduled-123456');
 const busy=followExistingScan(request,undefined,2000);
 assert.equal(busy.finished,2000);
 assert.equal(busy.busy,true);
 assert.equal(busy.following,false);
});

import {contractGapLabel} from '../dashboard-logic.js';
test('contract gaps distinguish unchecked, unavailable and screened chains',()=>{
 assert.equal(contractGapLabel({chain_status:'NOT_SCANNED'}),'Option chain not checked');
 assert.equal(contractGapLabel({chain_status:'SOURCE_FAILURE'}),'Option source unavailable');
 assert.equal(contractGapLabel({chain_status:'NO_EXPIRATION_TODAY'}),'No same-day expiration');
 assert.equal(contractGapLabel({chain_status:'EMPTY_UNVERIFIED'}),'Option coverage unverified');
 assert.equal(contractGapLabel({chain_status:'SUCCESS'}),'No qualifying contract');
});


test('watch states exclude skipped setups by default while preserving audit views',()=>{
 const skipped={execution_state:'PASS'},watch={execution_state:'WATCH'};
 assert(!matchesState(skipped,{},'ACTIVE'));
 assert(matchesState(watch,{},'ACTIVE'));
 assert(matchesState(skipped,{},'PASS'));
 assert(matchesState(skipped,{},'ALL'));
});

test('dashboard research shortlist uses both inclusive ask controls up to one dollar',()=>{
 const priced=(id,ask,extra={})=>({...pickOption,contract_id:id,ask,bid:ask-.01,...extra});
 const row={direction:'UP',execution_state:'WATCH',bar_end:data.generated_at,eligible_contracts:[
  priced('low',.09),priced('lo',.10),priced('middle',.65),priced('hi',1),priced('high',1.01),priced('unverified',.75,{delta_verified:false})
 ]};
 const ids=(a,b)=>contractShortlist(row,data,a,b,now).map(x=>x.option.contract_id).sort();
 assert.deepEqual(ids(.10,.30),['lo']);
 assert.deepEqual(ids(.10,1),['hi','lo','middle']);
 assert.deepEqual(ids(.65,1),['hi','middle']);
 assert.deepEqual(ids(1,.10),[]);
});

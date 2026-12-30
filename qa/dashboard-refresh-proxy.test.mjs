import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {assertDashboardProgress,dashboardSnapshotBase,dashboardSnapshotKey,dashboardPlanCurrent,loadDashboardSnapshot} from '../dashboard-delivery.js';
import {isDashboardDataPath,serveDashboardData} from '../dashboard-data-proxy.js';

const origin='https://0dte-options-command-center.h69htk56cq.workers.dev';
const request=(path,method='GET')=>new Request(origin+path,{method});
const snapshot=(id,time,window)=>({scan_id:id,generated_at:time,candidates:[],...(window?{delivery_window:window}:{})});
const early='2026-12-30T18:57:27Z',late='2026-12-30T19:02:33Z';

test('only the production origin uses the same-origin snapshot route',()=>{
 assert.equal(dashboardSnapshotBase({origin,hostname:new URL(origin).hostname}),'/data/');
 assert.equal(dashboardSnapshotBase({origin:'http://localhost:8080',hostname:'localhost'}),'./data/');
 assert.equal(dashboardSnapshotBase({origin:'http://127.0.0.1:8080',hostname:'127.0.0.1'}),'./data/');
 for(const host of ['carooch62.github.io','0dte-options-command-center-test.h69htk56cq.workers.dev','0dte-options-command-center.h69htk56cq.workers.dev.example']){
  assert.match(dashboardSnapshotBase({origin:'https://'+host,hostname:host}),/^https:\/\/raw\.githubusercontent\.com\//);
 }
});

test('proxy forwards only allowlisted public paths to the fixed upstream without caller credentials or query',async()=>{
 const calls=[];
 const res=await serveDashboardData(new Request(origin+'/data/market-dashboard-today.json?redirect=https://example.com',{
  headers:{Authorization:'not-forwarded',Cookie:'not-forwarded'}
 }),{now:()=>123,fetcher:async(url,options)=>{
  calls.push({url,options});return Response.json({scan_id:'new'});
 }});
 assert.equal(calls.length,1);
 assert.equal(calls[0].url,'https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/main/data/market-dashboard-today.json?v=123');
 assert.equal(calls[0].options.method,'GET');
 assert.equal(calls[0].options.cf.cacheTtl,0);
 assert.equal(calls[0].options.redirect,'manual');
 assert.equal(calls[0].options.headers,undefined);
 assert.match(res.headers.get('Cache-Control'),/no-store/);
 assert.equal(res.headers.get('Content-Type'),'application/json');
 assert.deepEqual(await res.json(),{scan_id:'new'});
});

test('unknown paths and write methods never contact the upstream',async()=>{
 let calls=0;const deps={fetcher:async()=>{calls++;throw Error('unexpected');}};
 for(const path of ['/data/private.json','/data/market-dashboard.json/extra','/data/market-dashboard-today.json.bak']){
  assert.equal(isDashboardDataPath(path),false);
  assert.equal((await serveDashboardData(request(path),deps)).status,404);
 }
 assert.equal((await serveDashboardData(request('/data/market-dashboard.json','POST'),deps)).status,405);
 assert.equal(calls,0);
});

test('HEAD, missing files and upstream failures retain honest status',async()=>{
 const head=await serveDashboardData(request('/data/market-dashboard.json','HEAD'),{fetcher:async(_,opts)=>{
  assert.equal(opts.method,'HEAD');return new Response(null,{status:200});
 }});
 assert.equal(head.status,200);assert.equal(await head.text(),'');
 const missing=await serveDashboardData(request('/data/market-dashboard-today.json'),{fetcher:async()=>new Response('missing',{status:404})});
 assert.equal(missing.status,404);
 const failed=await serveDashboardData(request('/data/market-dashboard.json'),{fetcher:async()=>{throw Error('timeout');}});
 assert.equal(failed.status,502);assert.deepEqual(await failed.json(),{error:'Dashboard data source unavailable'});
});

test('same-origin delivery preserves complete snapshots and only falls back when today is missing',async()=>{
 const paths=[];
 const read=async url=>{
  const path=new URL(url,origin).pathname;paths.push(path);
  return serveDashboardData(request(path),{fetcher:async upstream=>
   upstream.includes('market-dashboard-today.json')?new Response(null,{status:404}):Response.json(snapshot('later',late))
  });
 };
 assert.deepEqual(await loadDashboardSnapshot('/data/','today',read),snapshot('later',late));
 assert.deepEqual(paths,['/data/market-dashboard-today.json','/data/market-dashboard.json']);
 let count=0;
 await assert.rejects(loadDashboardSnapshot('/data/','today',async()=>{count++;return new Response(null,{status:502});}),/HTTP 502/);
 assert.equal(count,1);
});

test('newer reruns require the same workflow identity; stale or ambiguous publications fail closed',()=>{
 const a={...snapshot('a',early),workflow_run_id:'run-1'},b={...snapshot('b',late),workflow_run_id:'run-2'};
 const rerun={...a,generated_at:late};
 assert.doesNotThrow(()=>assertDashboardProgress(null,a));
 assert.doesNotThrow(()=>assertDashboardProgress(a,b));
 assert.doesNotThrow(()=>assertDashboardProgress(a,rerun));
 assert.notEqual(dashboardSnapshotKey(a),dashboardSnapshotKey(rerun));
 assert.doesNotThrow(()=>assertDashboardProgress(rerun,{...rerun,delivery_window:'today'}));
 assert.throws(()=>assertDashboardProgress(b,a),/older/);
 assert.throws(()=>assertDashboardProgress(rerun,a),/older/);
 assert.throws(()=>assertDashboardProgress(a,{...rerun,workflow_run_id:'run-2'}),/Conflicting/);
 assert.throws(()=>assertDashboardProgress({...a,workflow_run_id:null},{...rerun,workflow_run_id:null}),/Conflicting/);
 assert.throws(()=>assertDashboardProgress(b,snapshot('c',late)),/Conflicting/);
 assert.throws(()=>assertDashboardProgress(b,snapshot('c','not-a-date')),/Invalid/);
});

test('entry-plan confirmation is bound to the exact publication, including reruns',()=>{
 const a={...snapshot('a',early),workflow_run_id:'run-1'},rerun={...a,generated_at:late};
 const plan={scanId:a.scan_id,scanGeneratedAt:a.generated_at,checked:true};
 assert.equal(dashboardPlanCurrent(plan,a),true);
 assert.equal(dashboardPlanCurrent(plan,rerun),false);
 assert.equal(dashboardPlanCurrent({scanId:'a',checked:true},a),false);
 assert.equal(dashboardPlanCurrent(null,a),false);
});

test('redirects never escape the fixed public proxy',async()=>{
 for(const status of [300,301,302,304,307,308]){
  const res=await serveDashboardData(request('/data/market-dashboard.json'),{
   fetcher:async(_,opts)=>{assert.equal(opts.redirect,'manual');return new Response(null,{status,headers:{Location:'https://example.com/private'}});}
  });
  assert.equal(res.status,502);assert.equal(res.headers.get('Location'),null);
  assert.deepEqual(await res.json(),{error:'Dashboard data source redirected'});
 }
});

test('both dashboard entry modules use the guarded same-origin path and Worker serves it',async()=>{
 const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
 for(const name of ['dashboard-clean-app.js','dashboard-app.js']){
  const src=await read(name);
  assert.match(src,/const SNAPSHOT_DATA=dashboardSnapshotBase\(location\)/);
  assert.match(src,/loadDashboardSnapshot\(SNAPSHOT_DATA,/);
  assert.match(src,/assertDashboardProgress\(data,d\)/);
 }
 const worker=await read('worker.js');
 assert.match(worker,/isDashboardDataPath\(url\.pathname\)\)return serveDashboardData\(request\)/);
});

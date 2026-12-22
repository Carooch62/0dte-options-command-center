import test from 'node:test';
import assert from 'node:assert/strict';
import {createIsolatedPacketReader} from '../isolated-quote-packet.js';
import worker from '../worker.js';
const at=Date.parse('2026-12-09T15:05:00Z');
const iso=ms=>new Date(ms).toISOString();
const health={scan_id:'test-new',market_session:'OPEN',generated_at:iso(at-1000),session_open_at:iso(at-60000),session_close_at:iso(at+600000)};
const batch={scan_id:health.scan_id,market_session:'OPEN',generated_at:health.generated_at,format:'candidate-identities-v1',selection_policy:'private-delta-handoff-v2',environment:'isolated_test',max_per_ticker:2,candidates:[],included_contracts:0,total_contracts:0,qualifying_contracts:0,omitted_contracts:0};
function fixture({format='isolated-quote-publication-v1',h=health,b=batch,readTime=()=>at}={}){
 const urls=[];
 const read=createIsolatedPacketReader(async (url,options)=>{
  urls.push(url);
  assert.equal(options.headers.Authorization,undefined);
  assert.equal(options.redirect,'manual');
  return Response.json({format,health:h,batch:b});
 },readTime);
 return {read,urls};
}
test('fetches one atomic public packet and derives its immutable content identity',async()=>{
 const f=fixture();
 const out=await f.read();
 assert.match(out.revision,/^sha256:[a-f0-9]{64}$/);assert.equal(out.batch.scan_id,'test-new');
 assert.equal(f.urls.length,1);assert.match(f.urls[0],/^https:\/\/raw\.githubusercontent\.com\/.*\/isolated-quote-publication\.json$/);
 await f.read();assert.equal(f.urls.length,1);
});
test('refuses invalid publications, mismatched source pair, non-open and stale artifacts',async()=>{
 for(const row of [{format:'wrong'},{b:{...batch,scan_id:'test-other'}},
  {b:{...batch,environment:'production'}},{h:{...health,market_session:'CLOSED'}},{readTime:()=>at+9*60000}]){
  const f=fixture(row);await assert.rejects(f.read);const before=f.urls.length;
  await assert.rejects(f.read);assert.equal(f.urls.length,before);
 }
});
test('does not present expired cached data',async()=>{
 let now=at;
 const f=fixture({readTime:()=>now});await f.read();
 now=at+9*60000;await assert.rejects(f.read,/Stale/);
});
test('endpoint is absent in production and never accepts post requests',async()=>{
 const url='https://example.test/data/isolated-quote-packet.json';
 assert.equal((await worker.fetch(new Request(url),{})).status,404);
 assert.equal((await worker.fetch(new Request(url,{method:'POST'}),{APP_ENV:'preview'})).status,405);
});

test('simultaneous reads own their fetches and reuse only settled packets',async()=>{
 const f=fixture();
 const [a,b]=await Promise.all([f.read(),f.read()]);
 assert.deepEqual(a,b);assert.equal(f.urls.length,2);
 await f.read();assert.equal(f.urls.length,2);
});
test('failure reason is stable on retries and never includes the underlying exception',async()=>{
 let attempts=0;
 const read=createIsolatedPacketReader(async()=>{attempts++;throw Error('internal URL or transport detail');},()=>at);
 for(let i=0;i<2;i++)await assert.rejects(read,{code:'PUBLICATION_READ_FETCH',message:'Isolated packet unavailable'});
 assert.equal(attempts,1);
 const mismatch=fixture({b:{...batch,scan_id:'test-other'}});
 await assert.rejects(mismatch.read,{code:'PAIR_INVALID'});
 const stale=fixture({readTime:()=>at+9*60000});
 await assert.rejects(stale.read,{code:'STALE'});
});

test('older Worker-compatible manual redirect mode refuses redirect responses',async()=>{
 let attempts=0;
 const read=createIsolatedPacketReader(async(_url,options)=>{
  attempts++;assert.equal(options.redirect,'manual');
  return Response.redirect('https://example.test/not-an-approved-source');
 },()=>at);
 await assert.rejects(read,{code:'PUBLICATION_READ_REDIRECT'});
 assert.equal(attempts,1);
});

test('upstream refusal identifies the stage without disclosing the response',async()=>{
 const read=createIsolatedPacketReader(async()=>new Response('not safe to expose',{status:403}),()=>at);
 await assert.rejects(read,{code:'PUBLICATION_READ_FORBIDDEN',message:'Isolated packet unavailable'});
});

test('isolated publishing drops mismatches and commits only the matching public fields',async()=>{
 const {mkdtemp,writeFile,readFile,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {writeIsolatedPublication}=await import('../scripts/write-candidate-batch.mjs');
 const dir=await mkdtemp(join(tmpdir(),'isolated-publication-'));
 try{
  await writeFile(join(dir,'scan-health.json'),JSON.stringify({...health,nonpublic:'not for publication'}));
  assert.equal(await writeIsolatedPublication(dir,batch),true);
  const target=join(dir,'isolated-quote-publication.json');
  const payload=JSON.parse(await readFile(target,'utf8'));
  assert.deepEqual(payload.health,health);
  assert.equal(await writeIsolatedPublication(dir,{...batch,scan_id:'test-wrong'}),false);
  await assert.rejects(readFile(target),{code:'ENOENT'});
 }finally{await rm(dir,{recursive:true,force:true});}
});


test('an aging branch response uses the commit-pinned isolated publication',async()=>{
 const sha='a'.repeat(40), calls=[];
 const old={...health,scan_id:'test-old',generated_at:iso(at-6*60000),session_open_at:iso(at-60*60000)};
 const read=createIsolatedPacketReader(async url=>{
  calls.push(url);
  if(url.startsWith('https://api.github.com/'))return Response.json({ref:'refs/heads/test/post-20261119',object:{type:'commit',sha}});
  const h=url.includes(sha)?health:old;
  return Response.json({format:'isolated-quote-publication-v1',health:h,batch:{...batch,scan_id:h.scan_id,generated_at:h.generated_at}});
 },()=>at);
 assert.equal((await read()).batch.scan_id,'test-new');
 assert.equal(calls.length,3);
 assert.ok(calls[2].endsWith('/'+sha+'/data/isolated-quote-publication.json'));
 await read();assert.equal(calls.length,3);
});
test('a denied ref preserves usable data and cannot rescue an expired packet',async()=>{
 let now=at, refs=0;
 const old={...health,scan_id:'test-old',generated_at:iso(at-7*60000),session_open_at:iso(at-60*60000)};
 const read=createIsolatedPacketReader(async url=>{
  if(url.startsWith('https://api.github.com/')){refs++;return new Response(null,{status:403});}
  return Response.json({format:'isolated-quote-publication-v1',health:old,batch:{...batch,scan_id:old.scan_id,generated_at:old.generated_at}});
 },()=>now);
 assert.equal((await read()).batch.scan_id,'test-old');
 now+=31_000; assert.equal((await read()).batch.scan_id,'test-old');assert.equal(refs,1);
 now+=30_000;await assert.rejects(read,{code:'STALE'});assert.equal(refs,2);
});

test('a prior-bar branch packet can miss a published follow-up before five minutes elapse',async()=>{
 const sha='c'.repeat(40),calls=[];
 let conflict=false;
 // Replay the timing of the isolated Dec 22 pair with synthetic public identifiers.
 const stamp=s=>Date.parse('2026-12-22T16:'+s+'Z');
 let now=stamp('44:10');
 const publication=latest=>{
  const h={...health,scan_id:latest?'test-102':'test-101',
   generated_at:iso(stamp(latest?'45:57':'43:17')),session_open_at:iso(stamp('00:00')),
   session_close_at:'2026-12-22T21:00:00Z'};
  return {format:'isolated-quote-publication-v1',health:h,batch:{...batch,scan_id:h.scan_id,generated_at:h.generated_at}};
 };
 const reader=createIsolatedPacketReader(async url=>{
  calls.push(url);
  if(url.startsWith('https://api.github.com/'))
   return Response.json({ref:'refs/heads/test/post-20261119',object:{type:'commit',sha}});
  const data=publication(url.includes(sha)||conflict);
  if(conflict)data.health.scan_id=data.batch.scan_id='test-conflict';
  return Response.json(data);
 },()=>now);
 assert.equal((await reader()).health.scan_id,'test-101');
 assert.equal(calls.length,1);
 now=stamp('46:25');
 const updated=await reader();
 assert.equal(updated.health.scan_id,'test-102');
 assert.equal(updated.batch.scan_id,updated.health.scan_id);
 assert.equal(updated.health.generated_at,iso(stamp('45:57')));
 assert.equal(calls.length,4);
 now=stamp('46:45');
 assert.equal((await reader()).revision,updated.revision);
 assert.equal(calls.length,4);
 now=stamp('47:00');
 assert.equal((await reader()).revision,updated.revision);
 assert.equal(calls.length,5,'only the branch is read during the ref cooldown');
 now=stamp('47:26');
 assert.equal((await reader()).revision,updated.revision);
 assert.equal(calls.length,8,'ref check resumes at the original retry time');
 conflict=true;now=stamp('47:57');
 await assert.rejects(reader,{code:'STALE'});
 conflict=false;now=stamp('53:58');
 await assert.rejects(reader,{code:'STALE'});
});

test('early ref check waits for the publication buffer and honors the retry limit',async()=>{
 let now=at+29000,refs=0;
 const reader=createIsolatedPacketReader(async url=>{
  if(url.startsWith('https://api.github.com/')){refs++;return new Response(null,{status:403});}
  return Response.json({format:'isolated-quote-publication-v1',health,batch});
 },()=>now);
 assert.equal((await reader()).health.scan_id,health.scan_id);
 assert.equal(refs,0);
 now+=31000;
 assert.equal((await reader()).health.scan_id,health.scan_id);
 assert.equal(refs,1);
 now+=31000;
 assert.equal((await reader()).health.scan_id,health.scan_id);
 assert.equal(refs,1);
});

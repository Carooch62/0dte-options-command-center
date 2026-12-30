import test from 'node:test';
import assert from 'node:assert/strict';
import {runSyntheticScenario,scenarios} from '../quote-bridge-preview-fixture.js';
import worker from '../quote-bridge-preview-worker.js';

test('synthetic bridge exercises success and fails closed on incomplete evidence',async()=>{
 const expected={fresh:'SUGGESTION_FOR_REVIEW',missing_quote:'QUOTE_COVERAGE_INCOMPLETE',
  stale_quote:'QUOTE_COVERAGE_INCOMPLETE',wrong_identity:'BROKER_UNAVAILABLE',
  unqualified:'STOCK_NOT_QUALIFIED_OR_CURRENT',route_disabled:'ROUTE_DISABLED'};
 for(const scenario of scenarios){
  const result=await runSyntheticScenario(scenario);
  assert.equal(result.status,expected[scenario],scenario);
  if(scenario==='fresh'){assert.equal(result.suggestion.side,'call');assert.equal(result.suggestion.strike,100);}
  else assert.equal(result.suggestion,null,scenario);
 }
});
test('preview has no outbound network or private route',async()=>{
 const original=globalThis.fetch;globalThis.fetch=()=>{throw Error('Outbound network forbidden');};
 try{
  const origin='https://preview.example';
  const page=await worker.fetch(new Request(origin+'/'));assert.equal(page.status,200);
  assert.match(await page.text(),/SYNTHETIC ONLY/);
  const health=await worker.fetch(new Request(origin+'/health'));assert.deepEqual(await health.json(),
   {synthetic:true,live_connection:false,provider_calls:0});
  for(const scenario of scenarios){
   const r=await worker.fetch(new Request(origin+'/check?scenario='+scenario,{method:'POST',
    headers:{Origin:origin,'X-Requested-With':'SyntheticPreview'}}));
   const data=await r.json();assert.equal(data.synthetic,true);assert.equal(data.live_connection,false);assert.equal(data.provider_calls,0);
  }
  assert.equal((await worker.fetch(new Request(origin+'/private/production-suggestion',{method:'POST'}))).status,404);
  assert.equal((await worker.fetch(new Request(origin+'/check?scenario=fresh',{method:'POST',
   headers:{Origin:'https://other.example','X-Requested-With':'SyntheticPreview'}}))).status,400);
  assert.equal((await worker.fetch(new Request(origin+'/check?scenario=anything',{method:'POST',
   headers:{Origin:origin,'X-Requested-With':'SyntheticPreview'}}))).status,400);
 }finally{globalThis.fetch=original;}
});
test('preview configuration has no bindings, routes or schedules',async()=>{
 const {readFile}=await import('node:fs/promises');
 const c=await readFile(new URL('../wrangler.quote-bridge-preview.toml',import.meta.url),'utf8');
 assert.match(c,/name = "0dte-alpaca-rh-preview-8c42e1"/);
 assert.doesNotMatch(c,/^\s*\[\[(?:kv_namespaces|durable_objects|d1_databases|r2_buckets)/m);
 assert.doesNotMatch(c,/^\s*\[(?:triggers|routes|observability)/m);
 assert.doesNotMatch(c,/^\s*(?:route|routes|crons|services|queues|secrets)\s*=/m);
});

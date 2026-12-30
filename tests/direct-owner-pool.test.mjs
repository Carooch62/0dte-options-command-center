import test from 'node:test';
import assert from 'node:assert/strict';
import {projectCandidates} from '../private-candidates.js';
import {prepareDirectOwnerPool} from '../direct-owner-pool.js';
import {pinPool,preparePoolDisplay} from '../alpaca-pool-display.js';

const start=Date.parse('2026-12-17T18:20:00Z'),at=ms=>new Date(start+ms).toISOString();
const expiry='2026-12-18',revision='sha256:'+'a'.repeat(64),ticker='FIX';
const id=n=>'22222222-2222-4222-8222-222222222'+n;
function fixture(){
 const row={ticker,setup_qualified:true,trigger_crossed:true,direction:'UP',execution_state:'TRIGGERED',
  bar_end:at(0),bar_complete:true,price:100,chain_status:'NOT_SCANNED',chain_attempted:false,
  chain_stop_reason:'DEFERRED_TO_ALPACA_ON_DEMAND',option_route:'ALPACA_ON_DEMAND',options:[],qualification_reasons:[],
  qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:true}};
 const stock={scan_id:'test-42',generated_at:at(5000),market_session:'OPEN',option_route:'ALPACA_ON_DEMAND',candidates:[row]};
 const batch={...projectCandidates(stock,{environment:'isolated_test',includeStopReasons:true}),scan_revision:revision,
  session_open_at:'2026-12-17T14:30:00Z',session_close_at:'2026-12-17T21:00:00Z'};
 const publications={batch,stock,sourceCommit:'b'.repeat(40),build:'c'.repeat(40)};
 const input={format:'isolated-direct-owner-pool-v1',scan_id:stock.scan_id,scan_revision:revision,generated_at:stock.generated_at,
  ticker,mode:'week',range:{ask_min:.10,ask_max:.30}};
 const strikes=[101,102],metadata=strikes.map(n=>({id:'fixture-'+n,symbol:'FIX261218C00'+n+'000',
  root_symbol:ticker,underlying_symbol:ticker,underlying_asset_id:'asset',status:'active',tradable:true,style:'american',
  type:'call',strike_price:String(n),expiration_date:expiry,size:'100',multiplier:'100',close_price:'0.99',
  deliverables:[{type:'equity',symbol:ticker,asset_id:'asset',amount:'100',allocation_percentage:'100',delayed_settlement:false}]}));
 const instruments=strikes.map(n=>({id:id(n),chain_symbol:ticker,expiration_date:expiry,type:'call',strike_price:String(n),
  state:'active',tradability:'tradable',trade_value_multiplier:100,sellout_datetime:'2026-12-18T20:45:00Z'}));
 const quotes=strikes.map(n=>({quote:{instrument_id:id(n),updated_at:at(11500),bid_price:.24,ask_price:.26,bid_size:4,ask_size:6,
  delta:n===101?.33:.4,theta:-.05,volume:25,extra:'never copied'}}));
 const calls=[];let now=start+7000;
 const env={isolatedTest:true,enabled:true,providerPermission:true,now:()=>now,
  verifyOwner:async()=>{calls.push('owner');return true;},readCurrent:async()=>{calls.push('current');return publications;},
  readPage:async q=>{calls.push('discover');assert.equal(q.underlying_symbols,ticker);assert.equal(q.type,'call');
   assert.equal(q.expiration_date_gte,'2026-12-18');assert.equal(q.expiration_date_lte,'2026-12-24');
   now=start+10000;return {option_contracts:metadata,next_page_token:null};},
  resolve:async req=>{calls.push('resolve');assert.deepEqual(req.contracts,strikes.map(strike=>({ticker,expiry,side:'call',strike})));
   now=start+11000;return {ok:true,source:'Robinhood MCP metadata',resolved_at:at(11000),
    results:req.contracts.map((contract,i)=>({contract,status:'EXACT_METADATA_MATCH',instrument:instruments[i]}))};},
  quote:async req=>{calls.push('quote');assert.deepEqual(req,{kind:'option',instrument_ids:strikes.map(id)});
   now=start+14000;return {ok:true,source:'Robinhood MCP',received_at:at(12000),missing:[],observations:quotes,accounts:[{private:'never copied'}]};}
 };
 return {env,input,calls,publications,row,metadata,quotes};
}
const providerCalls=f=>f.calls.filter(x=>['discover','resolve','quote'].includes(x));
test('atomic owner-only runner is inert by default and has no direct UUID request surface',async()=>{
 for(const key of ['isolatedTest','enabled','providerPermission']){
  const f=fixture();f.env[key]=false;
  assert.deepEqual(await prepareDirectOwnerPool(f.input,f.env),{status:'DIRECT_ROUTE_DISABLED'});
  assert.deepEqual(f.calls,[]);
 }
 const f=fixture();f.env.verifyOwner=async()=>false;
 assert.deepEqual(await prepareDirectOwnerPool(f.input,f.env),{status:'OWNER_REQUIRED'});assert.deepEqual(f.calls,[]);
 const g=fixture();g.input.instrument_ids=[id(101)];
 assert.deepEqual(await prepareDirectOwnerPool(g.input,g.env),{status:'INVALID_SELECTION'});assert.deepEqual(g.calls,['owner']);
});
test('a complete synthetic owner pool reaches existing displayed-rank validator without copying extra data',async()=>{
 const f=fixture(),r=await prepareDirectOwnerPool(f.input,f.env);
 assert.equal(r.status,'POOL_READY_FOR_CLIENT_REVIEW');assert.deepEqual(providerCalls(f),['discover','resolve','quote']);
 assert.equal(r.pack.observations.length,2);assert.equal(r.pack.retrieved_at,at(12000));
 assert.equal(r.pack.observations[0].quote.updated_at,at(11500));assert.equal(r.pack.observations[0].quote.extra,undefined);
 assert.deepEqual(r.pack.accounts,[]);assert.deepEqual(r.pack.bars,[]);
 const pin=pinPool({batch:f.publications.batch,stock:f.publications.stock,discovery:r.discovery,symbol:ticker,mode:'week',
  range:f.input.range,build:f.publications.build},Date.parse(r.requested_at));
 const display=preparePoolDisplay(pin,r.pack,start+14000,start+14000);
 assert.equal(display.status,'DISPLAY');assert.match(display.label,/rank 1.*FIX.*102 call/);
});
for(const [name,mutate] of [
 ['wrong revision',f=>f.input.scan_revision='sha256:'+'e'.repeat(64)],
 ['unqualified stock',f=>f.row.setup_qualified=false],
 ['no crossing',f=>f.row.trigger_crossed=false],
 ['no catalyst',f=>f.row.qualification_checks.catalyst_confirmed=false],
 ['stale stock clock',f=>f.env.now=()=>start+480001],
 ['wrong environment',f=>f.publications.batch.environment='production'],
 ['ambiguous stock row',f=>f.publications.stock.candidates.push({...f.row})],
 ['unexpected stock source',f=>f.publications.stock.option_route='NASDAQ']
]){
 test('reject '+name+' before any provider operation',async()=>{
  const f=fixture();mutate(f);
  assert.equal((await prepareDirectOwnerPool(f.input,f.env)).status,'DIRECT_POOL_UNAVAILABLE');
  assert.deepEqual(providerCalls(f),[]);
 });
}
test('incomplete metadata and changed immutable commit cannot reach resolution',async()=>{
 const f=fixture();f.env.readPage=async()=>{f.calls.push('discover');return {option_contracts:f.metadata};};
 assert.equal((await prepareDirectOwnerPool(f.input,f.env)).status,'DISCOVERY_INCOMPLETE');assert.deepEqual(providerCalls(f),['discover']);
 const g=fixture(),read=g.env.readPage;g.env.readPage=async q=>{const r=await read(q);g.publications.sourceCommit='d'.repeat(40);return r;};
 assert.equal((await prepareDirectOwnerPool(g.input,g.env)).status,'DISCOVERY_INCOMPLETE');assert.deepEqual(providerCalls(g),['discover']);
});
test('a true complete empty discovery is distinguished from incomplete and does not request a quote',async()=>{
 const f=fixture();f.metadata.length=0;
 assert.deepEqual(await prepareDirectOwnerPool(f.input,f.env),{status:'NO_DISCOVERED_CONTRACT'});
 assert.deepEqual(providerCalls(f),['discover']);
});
test('expired or changed selection during resolution cannot reach quotes; partial quote never becomes a pool',async()=>{
 const f=fixture(),resolve=f.env.resolve;f.env.resolve=async req=>{const r=await resolve(req);f.publications.stock.candidates[0].bar_end=at(-1000);return r;};
 assert.equal((await prepareDirectOwnerPool(f.input,f.env)).status,'DIRECT_POOL_UNAVAILABLE');
 assert.deepEqual(providerCalls(f),['discover','resolve']);
 const g=fixture();g.quotes.pop();
 assert.deepEqual(await prepareDirectOwnerPool(g.input,g.env),{status:'DIRECT_POOL_UNAVAILABLE'});
 assert.deepEqual(providerCalls(g),['discover','resolve','quote']);
});

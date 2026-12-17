import test from 'node:test';
import assert from 'node:assert/strict';
import {discoveryStock,discoverOptionWatch} from '../private-option-discovery.js';
const now=Date.parse('2026-11-24T15:00:00Z'),ticker='ABC',chainId='11111111-1111-1111-1111-111111111111',id='22222222-2222-2222-2222-222222222222';
const stock={ticker,price:100,direction:'UP',execution_state:'TRIGGERED',setup_qualified:true,bar_end:'2026-11-24T14:59:00Z'};
const snapshot={market_session:'OPEN',generated_at:'2026-11-24T14:59:00Z',session_open_at:'2026-11-24T14:30:00Z',session_close_at:'2026-11-24T21:00:00Z',candidates:[stock]};
const instrument={id,chain_id:chainId,chain_symbol:ticker,expiration_date:'2026-11-25',type:'call',strike_price:'101',trade_value_multiplier:'100',state:'active',tradability:'tradable',sellout_datetime:'2026-11-25T20:30:00Z'};
const quote={instrument_id:id,bid_price:'.18',ask_price:'.20',bid_size:3,ask_size:2,delta:'.40',theta:'-.02',volume:100,updated_at:'2026-11-24T14:59:40Z'};
const provider=async(name)=>name==='get_option_chains'?{chains:[{id:chainId,can_open_position:true,trade_value_multiplier:'100',expiration_dates:['2026-11-25']}]}:name==='get_option_instruments'?{instruments:[instrument]}:{results:[{quote}]};
test('finds a verified next-day call when public same-day coverage is empty',async()=>{
 assert.equal(discoveryStock(snapshot,ticker,now),stock);
 const result=await discoverOptionWatch(stock,provider,now);
 assert.equal(result.status,'VERIFIED_WATCH');assert.equal(result.expiry,'2026-11-25');assert.equal(result.best.contract_id,id);assert.equal(result.complete_chain,true);
});
test('requires a live ask within the requested ten-to-thirty-cent purchase band',async()=>{
 for(const [ask,bid,status] of [['.09','.08','NO_QUALIFYING_QUOTE'],['.10','.09','VERIFIED_WATCH'],['.30','.29','VERIFIED_WATCH'],['.31','.30','NO_QUALIFYING_QUOTE']]){
  const priced={...quote,bid_price:bid,ask_price:ask};
  const result=await discoverOptionWatch(stock,async name=>name==='get_option_quotes'?{results:[{quote:priced}]}:provider(name),now);
  assert.equal(result.status,status,`ask ${ask}`);
  assert.equal(result.best?.ask??null,status==='VERIFIED_WATCH'?Number(ask):null);
 }
});
test('fails closed on stale setup, incomplete pagination or missing quotes',async()=>{
 assert.equal(discoveryStock(snapshot,ticker,now+9*60000),null);
 assert.equal(discoveryStock({...snapshot,session_close_at:'2026-11-24T15:00:00Z'},ticker,now),null);
 assert.equal(discoveryStock({...snapshot,session_close_at:null},ticker,now),null);
 assert.equal((await discoverOptionWatch(stock,async name=>name==='get_option_chains'?{chains:[{id:chainId,can_open_position:true,trade_value_multiplier:'100',expiration_dates:['2026-11-25']}]}:name==='get_option_instruments'?{instruments:[instrument],next:'cursor'}:{results:[{quote}]},now,1)).status,'COVERAGE_UNVERIFIED');
 assert.equal((await discoverOptionWatch(stock,async name=>name==='get_option_quotes'?{results:[]}:provider(name),now)).status,'QUOTE_UNVERIFIED');
 assert.equal((await discoverOptionWatch(stock,async name=>name==='get_option_quotes'?{results:[{quote:{...quote,updated_at:'2026-11-24T14:58:00Z'}}]}:provider(name),now)).status,'NO_QUALIFYING_QUOTE');
});

test('does not call sampled near-ATM coverage a best contract',async()=>{
 const contracts=Array.from({length:31},(_,i)=>({...instrument,id:`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,strike_price:String(97+i*.2)}));
 let requested=[];
 const call=async(name,args)=>{
  if(name==='get_option_chains')return {chains:[{id:chainId,can_open_position:true,trade_value_multiplier:'100',expiration_dates:['2026-11-25']}]};
  if(name==='get_option_instruments')return {instruments:contracts};
  requested=args.instrument_ids;
  return {results:requested.map(instrument_id=>({quote:{...quote,instrument_id,ask_price:instrument_id===target.id?'.20':'1.00'}}))};
 };
 const result=await discoverOptionWatch(stock,call,now);
 assert.equal(requested.length,0);
 assert.equal(result.status,'COVERAGE_UNVERIFIED');
 assert.equal(result.near_atm,31);
 assert.equal(result.best,undefined);
});
test('conflicting duplicate contract metadata cannot produce a best watch',async()=>{
 const call=async(name)=>name==='get_option_instruments'?{instruments:[instrument,{...instrument,strike_price:'102'}]}:provider(name);
 const result=await discoverOptionWatch(stock,call,now);
 assert.equal(result.status,'COVERAGE_UNVERIFIED');
 assert.equal(result.reason,'Conflicting contract metadata');
});

test('a dashboard range changes live ask selection before ranking, without weakening quality gates',async()=>{
 const observations=[
  {ask_price:'.09',bid_price:'.08'},
  {ask_price:'.10',bid_price:'.09'},
  {ask_price:'.30',bid_price:'.29'},
  {ask_price:'.65',bid_price:'.62'},
  {ask_price:'1.00',bid_price:'.98'},
  {ask_price:'1.01',bid_price:'.98'},
  {ask_price:'.60',bid_price:'.49',delta:'.40'},
  {ask_price:'.70',bid_price:'.68',delta:'.55'},
  {ask_price:'.75',bid_price:'.73',updated_at:'2026-11-24T14:58:00Z'},
 ];
 const instruments=observations.map((_,i)=>({...instrument,id:`22222222-2222-2222-2222-${String(i+1).padStart(12,'0')}`,strike_price:String(100+i*.25)}));
 const mocked=async(name)=>name==='get_option_instruments'?{instruments}:name==='get_option_quotes'?{results:observations.map((x,i)=>({quote:{...quote,...x,instrument_id:instruments[i].id}}))}:provider(name);
 const select=async(r)=>{const x=await discoverOptionWatch(stock,mocked,now,12,r);return [x.best,...x.alternates].filter(Boolean).map(y=>y.ask);};
 assert.deepEqual((await select(undefined)).sort((a,b)=>a-b),[.10,.30]);
 assert.deepEqual((await select({ask_min:.65,ask_max:1})).sort((a,b)=>a-b),[.65,1]);
 const expanded=await select({ask_min:.10,ask_max:1});
 assert(expanded.some(x=>x>.30));assert(expanded.every(x=>[.10,.30,.65,1].includes(x)));
 assert.equal((await discoverOptionWatch(stock,()=>assert.fail('invalid range must not call broker'),now,12,{ask_min:1,ask_max:.1})).status,'INVALID_ASK_RANGE');
});

test('validates a quote updated during the request against actual receipt, never a later quote',async()=>{
 const requestAt=now, receivedAt=now+2000;
 for(const [stamp,expected] of [[now+1400,'VERIFIED_WATCH'],[now+2100,'NO_QUALIFYING_QUOTE'],[receivedAt-60001,'NO_QUALIFYING_QUOTE']]){
  const call=async name=>name==='get_option_quotes'?{results:[{quote:{...quote,updated_at:new Date(stamp).toISOString()}}]}:provider(name);
  const result=await discoverOptionWatch(stock,call,requestAt,12,undefined,()=>receivedAt);
  assert.equal(result.status,expected);
  if(result.best)assert.equal(result.best.quote_received_at,new Date(receivedAt).toISOString());
 }
});
test('does not recommend a quote with missing or zero book depth',async()=>{
 for(const depth of [{bid_size:0},{ask_size:undefined}]){
  const call=async name=>name==='get_option_quotes'?{results:[{quote:{...quote,...depth}}]}:provider(name);
  const result=await discoverOptionWatch(stock,call,now);
  assert.equal(result.status,'NO_QUALIFYING_QUOTE');
  assert.equal(result.best,null);
 }
});

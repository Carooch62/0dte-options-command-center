import test from 'node:test';
import assert from 'node:assert/strict';
import {captureEntry,saveEntry} from '../scripts/adaptive-entry.mjs';
import {mkdtempSync,rmSync,statSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

function fixture(){
 const base=Date.parse('2026-12-24T15:40:00Z'),time=s=>new Date(base+s*1000).toISOString();
 const row={ticker:'FIX',price:2.6102,direction:'DOWN',bar_end:time(0),bar_complete:true,
  setup_qualified:true,trigger_crossed:true,execution_state:'TRIGGERED',qualification_reasons:[],
  qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,acceleration_confirmed:true}};
 const scan={scan_id:'test-123',market_session:'OPEN',session_open_at:time(-4200),session_close_at:time(8400),
  generated_at:time(10),candidates:[row]};
 const expiry='2026-12-31',id=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
 const chain={symbol:'FIX',id:id(0),expiration_dates:['2026-12-24',expiry],can_open_position:true,
  cash_component:null,settle_on_open:false,trade_value_multiplier:'100',underlying_instruments:[{symbol:'FIX'}]};
 const page={instruments:[2,2.5,3,3.5].map((strike,n)=>({id:id(n+1),chain_id:id(0),chain_symbol:'FIX',
  strike_price:String(strike),expiration_date:expiry,type:'put',state:'active',tradability:'tradable',
  underlying_type:'equity',trade_value_multiplier:'100',sellout_datetime:'2026-12-31T20:30:00Z'}))};
 const quote={instrument_id:id(2),bid_price:'0.18',ask_price:'0.20',bid_size:5,ask_size:7,volume:28,
  open_interest:200,delta:'-0.40',theta:'-0.03',updated_at:time(20),irrelevant:'omit'};
 const calls=[],state={now:21,delay:1};
 const read=async(tool,args)=>{
  calls.push([tool,args]);
  if(tool==='get_option_chains')return {chains:[chain]};
  if(tool==='get_option_instruments')return page;
  assert.equal(tool,'get_option_quotes');
  state.now+=state.delay;
  return {results:[{quote,close:{price:'999'}}]};
 };
 return {row,scan,quote,page,chain,calls,state,time,read,run:()=>captureEntry(scan,'FIX',read,()=>base+state.now*1000)};
}
test('one exact request, original clocks, no promotion, private exclusive file',async()=>{
 const f=fixture(),x=await f.run();
 assert.equal(x.status,'OBSERVED_ONLY');assert.equal(x.strike,2.5);
 assert.deepEqual(f.calls.at(-1),['get_option_quotes',{instrument_ids:[f.quote.instrument_id]}]);
 assert.equal(f.calls.length,3);assert.equal(x.received_at,f.time(22));
 assert.equal(x.updated_at,f.time(20));assert.equal(x.strategy_credit,false);
 assert.deepEqual([x.bid,x.ask,x.delta,x.theta,x.bid_size,x.ask_size,x.volume,x.open_interest],[.18,.2,-.4,-.03,5,7,28,200]);
 const dir=mkdtempSync(join(tmpdir(),'entry-')),path=join(dir,'test.json');
 try{saveEntry(path,x);assert.equal(statSync(path).mode&511,384);
  assert.doesNotMatch(readFileSync(path,'utf8'),/omit|999/);assert.throws(()=>saveEntry(path,x));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('crossed trigger and all stock gates required before metadata',async()=>{
 for(const mutate of [f=>f.row.execution_state='WATCH',f=>f.row.trigger_crossed=false,f=>f.row.price=10,
  f=>f.row.qualification_checks.catalyst_confirmed=false,f=>f.state.now=480,f=>f.scan.session_close_at=f.time(20)]){
  const f=fixture();mutate(f);await assert.rejects(f.run);assert.equal(f.calls.length,0);
 }
});
test('no quote for a strict alternative, uncertain gap or incomplete identity set',async()=>{
 for(const [price,status] of [[2.51,'STRICT_AVAILABLE'],[2.9,'OUTSIDE_LIMIT']]){
  const f=fixture();f.row.price=price;assert.equal((await f.run()).status,status);assert.equal(f.calls.length,2);
 }
 for(const mutate of [f=>f.page.next='more',f=>f.page.instruments[1].trade_value_multiplier=10,
  f=>f.chain.expiration_dates.push('2026-12-30'),f=>f.page.instruments[0].type='call']){
  const f=fixture();mutate(f);await assert.rejects(f.run);assert.ok(!f.calls.some(([k])=>k==='get_option_quotes'));
 }
});
test('a rejected price or liquidity screen remains visible for unbiased comparison',async()=>{
 const f=fixture();Object.assign(f.quote,{bid_price:'0.01',ask_price:'0.50',delta:'-0.20',volume:0});
 const x=await f.run();assert.ok(Object.values(x.checks).every(v=>v===false));assert.equal(x.eligibility_effect,'NONE');
});
test('mismatches, late arrival, bad Greeks, absent depth and stale quotes fail closed',async()=>{
 for(const change of [{instrument_id:'wrong'},{delta:0.4},{theta:null},{bid_size:0},{ask_size:0},{volume:null},
  {open_interest:-1},{bid_price:1},{updated_at:'2026-12-24T15:40:23Z'}]){
  const f=fixture();Object.assign(f.quote,change);await assert.rejects(f.run);
 }
 for(const delay of [60,459]){const f=fixture();f.state.delay=delay;await assert.rejects(f.run);}
 const f=fixture();f.state.delay=59;assert.equal((await f.run()).status,'OBSERVED_ONLY');
});
test('call side selects the nearest higher strike',async()=>{
 const f=fixture();f.row.direction='UP';f.row.price=2.89;f.page.instruments.forEach(i=>i.type='call');
 f.quote.instrument_id=f.page.instruments[2].id;f.quote.delta='0.40';
 const entry=await f.run();assert.equal(entry.strike,3);assert.equal(entry.side,'call');
});

import {openStudy} from '../scripts/adaptive-checkpoints.mjs';
async function follow(){
 const f=fixture(),e=await f.run(),clock=()=>Date.parse(f.time(f.state.now));
 const study=openStudy(e,clock);
 const read=async(name,args)=>{
  assert.equal(name,'get_option_quotes');assert.deepEqual(args,{instrument_ids:[e.instrument_id]});
  return {results:[{quote:{...f.quote,updated_at:f.time(f.state.now),bid_price:'0.22',ask_price:'0.24'}}]};
 };
 return {...f,e,study,clock,read};
}
test('anchor to receipt, use bid versus ask and keep results private',async()=>{
 const {study,e,state,read}=await follow();
 for(const m of [5,10,15]){
  state.now=22+m*60;
  const r=await study.capture(m,read),x=r.observations.find(x=>+x.key===m);
  assert.equal(x.status,'CAPTURED');assert.equal(x.gross_change_per_standard_contract,2);
  assert.equal(x.gross_change_pct,10);assert.equal(r.strategy_credit,false);
  assert.ok(!JSON.stringify(r).includes(e.instrument_id));
  await assert.rejects(study.capture(m,read));
 }
 const dir=mkdtempSync(join(tmpdir(),'study-')),path=join(dir,'result.json');
 try{study.save(path);assert.equal(statSync(path).mode&511,384);assert.throws(()=>study.save(path));}
 finally{rmSync(dir,{recursive:true,force:true});}
});
test('never backfill, retry or request a checkpoint beyond the cutoff',async()=>{
 const {study,state,e,clock,time}=await follow();
 const limited=openStudy({...e,deadline:time(622)},clock);
 assert.equal(limited.report().observations.length,1);
 let count=0;const fail=async()=>{count++;throw Error('transport');};
 state.now=321;await assert.rejects(study.capture(5,fail));
 state.now=383;await assert.rejects(study.capture(5,fail));
 assert.equal(study.report().observations[0].status,'MISSING');
 state.now=622;await assert.rejects(limited.capture(10,fail));
 assert.equal((await study.capture(10,fail)).observations[1].status,'READ_FAILED');
 await assert.rejects(study.capture(10,fail));assert.equal(count,1);
});
test('wrong IDs, stale or future books, shallow quotes and late responses produce no return',async()=>{
 for(const change of [{instrument_id:'other'},{bid_size:0},{ask_size:0},{bid_price:1},{updated_at:'invalid'},
  {updated_at:'2026-12-24T15:45:21Z'},{updated_at:'2026-12-24T15:45:23Z'},{late:true},{duplicate:true}]){
  const {study,state,read}=await follow();state.now=322;
  const r=await study.capture(5,async(...args)=>{
   const d=await read(...args);Object.assign(d.results[0].quote,change);
   if(change.late)state.now+=61;
   if(change.duplicate)d.results.push(d.results[0]);
   return d;
  });
  assert.notEqual(r.observations[0].status,'CAPTURED');
  assert.equal(r.observations[0].gross_change_pct,undefined);
 }
});
test('mutations cannot redirect a pending read and overlapping calls are blocked',async()=>{
 const {study,state,e,quote}=await follow();state.now=322;e.instrument_id='changed';
 let resolve;
 const pending=study.capture(5,(_,args)=>{assert.equal(args.instrument_ids[0],quote.instrument_id);
  return new Promise(r=>{resolve=r;});});
 await assert.rejects(study.capture(5,()=>{}));
 resolve({results:[]});await pending;
 assert.equal(study.report().observations[0].status,'IDENTITY_MISMATCH');
});

import {validationSession} from '../scripts/adaptive-session.mjs';
function session(f){
 const clock=()=>Date.parse(f.time(f.state.now)),start=Date.parse(f.time(10));
 return validationSession({start,entryStop:start+1800000,stop:start+2700000,read:f.read,clock});
}
test('one session binds all four reads and refuses retries',async()=>{
 const f=fixture(),s=session(f);
 const [x]=await s.examine(f.scan);
 assert.equal(x.record.status,'OBSERVED_ONLY');
 assert.equal(s.plan().length,3);
 await assert.rejects(s.examine(f.scan));
 for(const m of [5,10,15]){
  f.state.now=22+m*60;f.quote.updated_at=f.time(f.state.now);
  const r=await s.checkpoint(m);
  assert.equal(r.observations.find(x=>x.key===String(m)).status,'CAPTURED');
  await assert.rejects(s.checkpoint(m));
 }
 assert.equal(f.calls.filter(x=>x[0]==='get_option_quotes').length,4);
});
test('same bar republication and more than five distinct triggers consume no extra budget',async()=>{
 const f=fixture(),s=session(f);f.row.price=2.51;
 for(let i=0;i<7;i++){
  f.scan.scan_id='test-'+i;f.row.bar_end=f.time(i);
  assert.equal((await s.examine(f.scan)).length,i<5?1:0);
  f.scan.scan_id+='-again';assert.deepEqual(await s.examine(f.scan),[]);
 }
 assert.equal(f.calls.length,10);
});
test('a late close, expired session or failed quote cannot cause another request',async()=>{
 const f=fixture(),s=session(f);f.scan.session_close_at=f.time(800);
 assert.equal((await s.examine(f.scan))[0].status,'INSUFFICIENT_TIME');
 assert.equal(f.calls.length,0);
 f.scan.session_close_at=f.time(8400);f.quote.bid_size=0;
 assert.equal((await s.examine(f.scan))[0].status,'ENTRY_FAILED');
 await assert.rejects(s.examine(f.scan));await assert.rejects(s.checkpoint(5));
 assert.equal(f.calls.length,3);
 const x=fixture(),session2=session(x);x.state.now+=1800;
 await assert.rejects(session2.examine(x.scan));assert.equal(x.calls.length,0);
});

test('ignore pre-window scans without consuming a trigger or reading metadata',async()=>{
 const f=fixture(),s=session(f);
 f.scan.generated_at=f.time(9);
 assert.deepEqual(await s.examine(f.scan),[{status:'OUTSIDE_SCAN_WINDOW'}]);
 assert.equal(f.calls.length,0);
 f.scan.generated_at=f.time(10);
 assert.equal((await s.examine(f.scan))[0].record.status,'OBSERVED_ONLY');
});

test('preserve the one quote attempt if sellout prevents a full observation',async()=>{
 const f=fixture(),s=session(f);
 f.page.instruments[1].sellout_datetime=f.time(921);
 assert.equal((await s.examine(f.scan))[0].record.status,'INSUFFICIENT_TIME');
 assert.equal(f.calls.length,2);
 f.scan.scan_id='test-later';f.row.bar_end=f.time(1);
 f.page.instruments[1].sellout_datetime=f.time(2000);
 assert.equal((await s.examine(f.scan))[0].record.status,'OBSERVED_ONLY');
 assert.equal(f.calls.filter(([tool])=>tool==='get_option_quotes').length,1);
});

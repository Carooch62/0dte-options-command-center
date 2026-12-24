import test from 'node:test';
import assert from 'node:assert/strict';
import {study} from '../scripts/strike-spacing-study.mjs';
import {buildDiscoveryHandoff} from '../alpaca-discovery-handoff.js';

const ladder=Array.from({length:13},(_,i)=>(i+1)/2);
const sample={price:'2.6102',side:'put',complete:true,grids:[{dte:7,strikes:ladder}]};
const reason=(price,side='put',strikes=ladder)=>study({...sample,price,side,grids:[{dte:1,strikes}]}).reason;

test('coarse grid yields one count only and no usable contract or approval',()=>{
 const result=study(sample);
 assert.deepEqual(result,{study:'spacing-v1',reason:'SHADOW_ONLY',baseline:0,added:1,
  eligibility_effect:'NONE',ranking_effect:'NONE',quote_verified:false});
 assert.equal(reason(2.6102,'call'),'OUTSIDE_LIMIT');
 assert.equal(reason(2.89,'call'),'SHADOW_ONLY');
 assert.deepEqual(study({...sample,grids:[{dte:7,strikes:ladder.toReversed()}]}),result);
});
test('exact 3% remains strict, exact 5% is included, and a finer step wins',()=>{
 assert.equal(reason(5,'put',[4.35,4.85,5.35,5.85]),'STRICT_AVAILABLE');
 assert.equal(reason(5,'put',[4.25,4.75,5.25,5.75]),'SHADOW_ONLY');
 assert.equal(reason(5,'put',[4.149,4.749,5.349,5.949]),'OUTSIDE_LIMIT');
 assert.equal(reason(2.6102,'put',[2.4,2.5,2.6,2.7,2.8]),'STRICT_AVAILABLE');
 assert.equal(reason(2.68,'put',[2.4,2.6,2.8,3]),'STRICT_AVAILABLE');
 assert.equal(reason(2.71,'put',[2.4,2.6,2.8,3]),'OUTSIDE_LIMIT');
 assert.equal(reason(10,'call',[8.5,9.5,10.5,11.5]),'OUT_OF_SCOPE');
});
test('incomplete, duplicated, malformed, irregular and one-sided grids abstain',()=>{
 for(const bad of [{complete:false},{side:'up'},{price:NaN},{price:0},{grids:[]},
  ...[0,8,1.5].map(dte=>({grids:[{dte,strikes:ladder}]})),
  ...[[2,2.5,2.5,3],[2,null,3],[2,true,3],[2,2.5001,3]].map(strikes=>({grids:[{dte:1,strikes}]}))])
  assert.throws(()=>study({...sample,...bad}));
 assert.equal(reason(2.61,'put',[2,2.5,3,4]),'UNCERTAIN_SPACING');
 assert.equal(reason(2.61,'put',[1,1.5,2,2.5]),'UNBRACKETED');
});
test('one strict match anywhere suppresses expansion and tied dates abstain',()=>{
 const two=strikes=>study({...sample,grids:[...sample.grids,{dte:2,strikes}]});
 assert.equal(two([2.6]).reason,'STRICT_AVAILABLE');
 assert.equal(two(ladder).reason,'AMBIGUOUS_EXPIRY');
 assert.throws(()=>study({...sample,grids:[...sample.grids,...sample.grids]}));
});
test('real isolated discovery still excludes the wider strike',()=>{
 const t='2026-12-24T15:40:00Z',now=Date.parse(t)+10000,revision='sha256:'+'a'.repeat(64);
 const shared={scan_id:'test-123',generated_at:t,market_session:'OPEN'};
 const batch={...shared,environment:'isolated_test',scan_revision:revision,session_open_at:'2026-12-24T14:30:00Z',
  session_close_at:'2026-12-24T18:00:00Z',trigger_stops:{rows:[{ticker:'FIX',passed:true,screened:0,published:0}]}};
 const stock={...shared,candidates:[{ticker:'FIX',price:2.6102,execution_state:'TRIGGERED',direction:'DOWN',
  setup_qualified:true,bar_end:t,bar_complete:true,chain_status:'SOURCE_FAILURE'}]};
 const discovery={format:'alpaca-discovery-only-v1',source:'alpaca_indicative',research_only:true,
  quote_verification:'robinhood_on_demand_required',complete:true,scan:{...shared,revision,source_commit:'b'.repeat(40),
   bar_end:t,ticker:'FIX',mode:'week',discovered_at:t},
  contracts:[{ticker:'FIX',expiry:'2026-12-31',strike:2.5,side:'put',occ_symbol:'FIX261231P00002500'}]};
 const check=()=>buildDiscoveryHandoff(batch,stock,discovery,'FIX','week',now);
 assert.equal(check().offers.length,0);
 assert.equal(study(sample).added,1);
 assert.equal(check().offers.length,0);
 stock.candidates[0].price=2.51;
 assert.equal(check().offers.length,1);
});
test('synthetic sweep preserves all strict counts and adds at most one per empty grid',()=>{
 for(const [step,expectedStrict,expectedExtra] of [[10,1774,20],[25,1560,74],[50,1156,169],[100,594,192]]){
  const strikes=Array.from({length:Math.ceil(1200/step)},(_,i)=>(i+1)*step/100);
  let strict=0,extra=0;
  for(let cents=100;cents<1000;cents++)for(const side of ['put','call']){
   const result=study({price:cents/100,side,complete:true,grids:[{dte:7,strikes}]});
   const count=strikes.filter(k=>Math.abs(Math.round(k*100)-cents)*100<=3*cents).length;
   assert.equal(result.baseline,count);
   assert.ok(result.added===0||(!count&&result.added===1));
   strict+=Number(count>0);
   extra+=result.added;
  }
  assert.deepEqual([strict,extra],[expectedStrict,expectedExtra]);
 }
});

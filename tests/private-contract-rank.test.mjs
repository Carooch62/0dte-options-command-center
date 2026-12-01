import test from 'node:test';
import assert from 'node:assert/strict';
import {bestVerifiedContract} from '../private-contract-rank.js';

const now=Date.parse('2026-11-24T15:00:00Z');
const context={scan_id:'scan',bar_end:'2026-11-24T14:58:00Z',execution_state:'TRIGGERED',setup_qualified:true,qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:true,acceleration_confirmed:false},qualification_reasons:[],direction:'UP',side:'call',dte:0,near_atm:true,volume:30};
const batch={scan_id:'scan',generated_at:'2026-11-24T14:59:00Z',market_session:'OPEN',candidates:[{ticker:'ABC',options:[{contract_id:'a',setup_context:context},{contract_id:'b',setup_context:context}]}]};
const quote=(contract,delta,other={})=>({contract,status:'QUOTE_CHECK_PASSED',premium_status:'WITHIN_LIMIT',delta_check:'PREFERRED_RANGE',age_seconds:10,bid:.18,ask:.20,delta,spread_pct:10,...other});
test('ranks current verified candidates by delta fit then spread',()=>{
 assert.equal(bestVerifiedContract(batch,[quote('a',.32),quote('b',.41)],now)?.contract,'b');
 assert.equal(bestVerifiedContract(batch,[quote('a',.4,{bid:.19,spread_pct:5}),quote('b',.4)],now)?.contract,'a');
});
test('never promotes stale, unmatched, wrong-direction or unverified candidates',()=>{
 assert.equal(bestVerifiedContract({...batch,candidates:[{ticker:'ABC',options:[{contract_id:'a',setup_context:{...context,execution_state:'WATCH'}}]}]},[quote('a',.4)],now),null);
 assert.equal(bestVerifiedContract(batch,[quote('a',.4,{age_seconds:65})],now),null);
 assert.equal(bestVerifiedContract(batch,[quote('a',.4,{delta_check:'UNAVAILABLE'})],now),null);
 assert.equal(bestVerifiedContract(batch,[quote('a',.4,{ask:.31})],now),null);
 assert.equal(bestVerifiedContract(batch,[quote('a',.4,{bid:.08,ask:.09})],now),null);
 assert.equal(bestVerifiedContract(batch,[quote('a',.4,{bid:.13})],now),null);
 assert.equal(bestVerifiedContract(batch,[quote('other',.4)],now),null);
 assert.equal(bestVerifiedContract(batch,[quote('a',.4)],now+9*60000),null);
 assert.equal(bestVerifiedContract({...batch,candidates:[{ticker:'ABC',options:[{contract_id:'a',setup_context:{...context,direction:'DOWN'}}]}]},[quote('a',.4)],now),null);
 for(const check of ['current_session_data','direction_confirmed','catalyst_confirmed']){
  const inconsistent={...context,qualification_checks:{...context.qualification_checks,[check]:false}};
  assert.equal(bestVerifiedContract({...batch,candidates:[{ticker:'ABC',options:[{contract_id:'a',setup_context:inconsistent}]}]},[quote('a',.4)],now),null);
 }
 const noMomentum={...context,qualification_checks:{...context.qualification_checks,momentum_confirmed:false,acceleration_confirmed:false}};
 assert.equal(bestVerifiedContract({...batch,candidates:[{ticker:'ABC',options:[{contract_id:'a',setup_context:noMomentum}]}]},[quote('a',.4)],now),null);
 assert.equal(bestVerifiedContract({...batch,candidates:[{ticker:'ABC',options:[{contract_id:'a',setup_context:{...context,qualification_reasons:['Directional momentum not confirmed']}}]}]},[quote('a',.4)],now),null);
});

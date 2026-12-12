import test from 'node:test';
import assert from 'node:assert/strict';
import {publicOptionSuggestions,topContractReview} from '../production-option-suggestions.js';
import {contractShortlist} from '../dashboard-logic.js';
const now=Date.parse('2026-12-08T16:19:30Z');
const data={generated_at:'2026-12-08T16:19:28Z',market_date:'2026-12-08',market_session:'OPEN',session_open_at:'2026-12-08T14:30:00Z',session_close_at:'2026-12-08T21:00:00Z'};
const option={source:'Nasdaq public chain',side:'call',strike:100,expiry:'2026-12-08',dte:0,bid:.27,ask:.30,volume:20,delta:0,greeks_verified:false,delta_ok:false,quote_valid:true,tight_spread:true};
const row={ticker:'TEST',direction:'UP',chain_status:'SUCCESS',market_date:data.market_date,bar_complete:true,bar_end:'2026-12-08T16:15:00Z',price:100,options:[option],eligible_contracts:[]};
const run=(values={},min=.1,max=.3,packet=data,clock=now)=>publicOptionSuggestions({...row,...values},packet,min,max,clock);
test('returns a suggestion at the ask boundary without making it eligible',()=>{
 assert.equal(run()[0].option,option);
 assert.equal(run({},.3,.3).length,1);
 assert.equal(run({},.31,1).length,0);
 assert.equal(run({},.1,.29).length,0);
 assert.deepEqual(contractShortlist(row,data,.1,.3,now),[]);
 assert.deepEqual(row.eligible_contracts,[]);
});
test('only missing public delta can receive the fallback; other gates still apply',()=>{
 for(const patch of [{delta_verified:true},{delta:.20},{source:'unknown'},{side:'put'},{strike:104},{expiry:'2026-12-09',dte:1},{volume:19},{bid:.24},{quote_valid:false},{tight_spread:false},{bid:.31}])
   assert.equal(run({options:[{...option,...patch}]}).length,0,JSON.stringify(patch));
 for(const values of [{theta_limit_pct:10},{direction:'FLAT'},{bar_complete:false},{chain_status:'SOURCE_FAILURE'},{market_date:'2026-12-07'}])
   assert.equal(run(values).length,0,JSON.stringify(values));
 assert.equal(run({},.1,.3,{...data,generated_at:null}).length,0);
 assert.equal(run({},.1,.3,data,now+10*60000).length,0);
});
test('later expiration, decay cap and deterministic order',()=>{
 const later={...option,expiry:'2026-12-18',dte:10};
 assert.equal(run({expiration_window:'two_weeks',options:[later]}).length,1);
 assert.equal(run({expiration_window:'week',options:[later]}).length,0);
 assert.equal(run({theta_limit_pct:10,options:[{...option,theta_available:true,theta:-.02}]}).length,1);
 const better={...option,strike:101,bid:.29};
 assert.equal(run({options:[option,better]})[0].option,better);
});
test('conflicting duplicates are never ranked; exact duplicates count once',()=>{
 assert.equal(run({options:[option,{...option}]}).length,1);
 assert.equal(run({options:[option,{...option,bid:.28}]}).length,0);
});

test('historical display only retains same-session candidates that were valid when published',()=>{
 const apply=(packet,clock=now+10*60000)=>publicOptionSuggestions(row,packet,.1,.3,clock,{allowHistorical:true});
 assert.equal(apply(data)[0].historical,true);
 assert.equal(apply(data,now)[0].historical,false);
 assert.equal(apply(data,now+61*60000).length,0);
 assert.equal(apply({...data,session_close_at:'2026-12-08T16:21:00Z'}).length,0);
 assert.equal(apply({...data,generated_at:'2026-12-08T16:30:00Z'},now+20*60000).length,0);
 assert.equal(apply({...data,generated_at:null}).length,0);
});

test('production chooses one low-friction side match while keeping trigger and quote verification distinct',()=>{
 const tight={...option,strike:101,bid:.29,volume:40};
 const picks=run({options:[option,tight]});
 const a=topContractReview({...row,setup_qualified:true,execution_state:'TRIGGERED'},data,[],picks,now);
 assert.equal(a.option,tight);assert.equal(a.triggered,true);assert.equal(a.publicOnly,true);
 assert.equal(topContractReview({...row,setup_qualified:false,execution_state:'TRIGGERED'},data,[],picks,now).triggered,false);
 assert.equal(topContractReview(row,data,[],picks,now+15*60000),null);
 assert.equal(topContractReview(row,data,[],picks.map(p=>({...p,historical:true})),now),null);
 assert.equal(topContractReview({...row,direction:'DOWN'},data,[],picks,now),null);
 assert.equal(topContractReview(row,data,[{option,label:'PRIMARY WATCH'}],picks,now).publicOnly,false);
 assert.equal(topContractReview(row,data,[{option,label:'PRIMARY WATCH'},{option:tight,label:'BACKUP WATCH'}],picks,now).option,option);
 assert.equal(topContractReview(row,data,[{option,label:'HISTORICAL MATCH'}],picks,now).option,tight);
});

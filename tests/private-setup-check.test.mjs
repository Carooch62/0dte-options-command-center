import test from 'node:test';
import assert from 'node:assert/strict';
import {privateSetupCheck,qualificationNextAction} from '../private-setup-check.js';
const now=Date.parse('2026-11-24T18:00:00Z');
const batch={scan_id:'s',generated_at:'2026-11-24T17:58:00Z',market_session:'OPEN'};
const context={scan_id:'s',bar_end:'2026-11-24T17:57:00Z',execution_state:'TRIGGERED',setup_qualified:true,qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:false,acceleration_confirmed:true},qualification_reasons:[],direction:'UP',side:'call',dte:0,near_atm:true,volume:80};
const quote={status:'QUOTE_CHECK_PASSED',premium_status:'WITHIN_LIMIT',delta_check:'PREFERRED_RANGE',age_seconds:2,bid:.19,ask:.20};
test('same scan core status requires all fresh and verified evidence',()=>{
 assert.match(privateSetupCheck(batch,context,quote,now).label,/Headline relevance/);
 assert.equal(privateSetupCheck(batch,context,quote,now).research_quote_pass,true);
 assert.equal(privateSetupCheck(batch,{...context,execution_state:'WATCH'},quote,now).label,'Qualified watch · stock trigger pending');
 assert.match(privateSetupCheck(batch,{...context,execution_state:'SECOND-WAVE'},quote,now).label,/Qualified watch/);
 for(const changed of [{scan_id:'other'},{setup_qualified:false},{volume:1},{side:'put'}])assert.doesNotMatch(privateSetupCheck(batch,{...context,...changed},quote,now).label,/Headline relevance/);
 assert.doesNotMatch(privateSetupCheck(batch,context,{...quote,delta_check:'OUTSIDE_PREFERRED_RANGE'},now).label,/Headline relevance/);
 assert.doesNotMatch(privateSetupCheck(batch,context,quote,now+9*60000).label,/Headline relevance/);
 for(const changed of [{dte:15},{dte:undefined}])assert.doesNotMatch(privateSetupCheck(batch,{...context,...changed},quote,now).label,/Headline relevance/);
 for(const changed of [{bid:.13},{bid:.16,ask:.20},{bid:undefined},{ask:.31},{bid:.08,ask:.09}])assert.doesNotMatch(privateSetupCheck(batch,context,{...quote,...changed},now).label,/Headline relevance/);
});

test('near-miss actions distinguish stale scans, pending triggers and quote failures',()=>{
 const action=(c,q,time=now)=>qualificationNextAction(privateSetupCheck(batch,c,q,time),q,true);
 assert.match(action(context,quote,now+9*60000),/Load a current/);
 assert.match(action({...context,execution_state:'WATCH'},quote),/Wait for a completed/);
 assert.match(action(context,{...quote,status:'UNVERIFIED',reasons:['STALE_QUOTE']}),/Import a fresh quote-only/);
 assert.match(action(context,{...quote,premium_status:'ABOVE_LIMIT'}),/Skip this quote/);
 assert.match(action(context,quote),/catalyst direction, pattern confirmation, theta and exit costs/);
});

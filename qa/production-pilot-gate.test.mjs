import test from 'node:test';
import assert from 'node:assert/strict';
import {PILOT,pilotOpen} from '../production-pilot-window.js';
import {PRODUCTION_PILOT_ORIGIN as ORIGIN,PRODUCTION_PILOT_PATH as PATH,
 productionPilotConfiguration,evaluateProductionPilotGate,productionPilotPreflight} from '../production-pilot-gate.js';
import {handleProductionPilot} from '../production-pilot-route.js';
const url=ORIGIN+PATH;
const env={ROBINHOOD_CONNECTION_ENABLED:'true',ROBINHOOD_REDIRECT_URI:PILOT.callback,
 ROBINHOOD_CLIENT_ID:'synthetic-client',ROBINHOOD_COORDINATOR:{},
 ALPACA_KEY_ID:'synthetic-key',ALPACA_SECRET_KEY:'synthetic-secret'};
const enabled={...PILOT,enabled:true,opens:100,closes:200};
test('canonical static gate agrees with the one-shot window boundaries',()=>{
 for(const [at,state,ready] of [[99,'NOT_STARTED',false],[100,'OPEN',true],[199,'OPEN',true],[200,'EXPIRED',false]]){
  const g=evaluateProductionPilotGate(url,env,at,enabled);
  assert.equal(g.window_state,state);assert.equal(g.static_gate_ready,ready);assert.equal(g.route_matches,true);
 }
 for(const at of [PILOT.opens-1,PILOT.opens,PILOT.closes-1,PILOT.closes]){
  assert.equal(evaluateProductionPilotGate(url,env,at).static_gate_ready,pilotOpen(at));
 }
});
test('disabled, expired, incomplete configuration are distinct and safe',()=>{
 const g=evaluateProductionPilotGate(url,{},200,{...enabled,enabled:false});
 assert.deepEqual(g.blockers,['PILOT_DISABLED','WINDOW_EXPIRED','CONFIGURATION_INCOMPLETE']);
 assert.deepEqual(g.missing_configuration,['connection_flag','callback','client','coordinator','market_data']);
 assert.equal(g.static_gate_ready,false);
 assert.equal(productionPilotConfiguration({...env,APP_ENV:'preview'}).ready,false);
 assert.equal(productionPilotConfiguration({...env,ALPACA_SECRET_KEY:''}).ready,false);
 assert(!JSON.stringify(g).includes('synthetic'));
});
test('rejects noncanonical routes and invalid clocks without leaking input',()=>{
 for(const bad of ['not a URL','https://example.invalid'+PATH,ORIGIN+'/wrong',url+'?x=1',url+'#fragment',
  'https://user:pass@'+new URL(ORIGIN).host+PATH]){
  const g=evaluateProductionPilotGate(bad,env,150,enabled);
  assert.equal(g.route_matches,false);assert(g.blockers.includes('ROUTE_MISMATCH'));
  assert(!JSON.stringify(g).includes('pass'));
 }
 for(const at of [NaN,Infinity,1e20,null,'150']){
  const g=evaluateProductionPilotGate(url,env,at,enabled);
  assert.equal(g.window_state,'INVALID_CLOCK');assert.equal(g.static_gate_ready,false);
 }
 assert.equal(evaluateProductionPilotGate(url,env,150,{...enabled,closes:100}).window_state,'INVALID_CLOCK');
});
test('preflight is presence-only, no broker, and cannot enable the pilot',()=>{
 const p=productionPilotPreflight(env,PILOT.opens);
 assert.equal(p.mode,'NO_BROKER');assert.equal(p.scope,'CANONICAL_GET_STATIC_GATES');
 assert.equal(p.provider_checked,false);assert.equal(p.configuration_ready,true);
 assert.equal(p.static_gate_ready,PILOT.enabled);assert.equal(p.blockers.includes('PILOT_DISABLED'),!PILOT.enabled);
 assert.equal(p.checked_at,new Date(PILOT.opens).toISOString());
 assert(!JSON.stringify(p).includes('synthetic'));
 assert.equal(productionPilotPreflight(env,NaN).checked_at,null);
});
test('real route rejects the pre-window pilot before auth, network or broker access',async()=>{
 let calls=0;const forbidden=()=>{calls++;throw Error('unexpected side effect');};
 const r=await handleProductionPilot(new Request(url),env,{now:()=>PILOT.opens-1,fetcher:forbidden,
  verifyOwner:forbidden,openBroker:forbidden});
 assert.equal(r.status,404);assert.deepEqual(await r.json(),{status:'PILOT_DISABLED'});assert.equal(calls,0);
});

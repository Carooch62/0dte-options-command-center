// Pure, side-effect-free production pilot gates. Never contacts a provider or claims a run.
import {PILOT} from './production-pilot-window.js';
export const PRODUCTION_PILOT_ORIGIN='https://0dte-options-command-center.h69htk56cq.workers.dev';
export const PRODUCTION_PILOT_PATH='/private/plaid/robinhood/production-pilot';

export function productionPilotConfiguration(env={},pilot=PILOT){
 const checks={production:env.APP_ENV!=='preview',connection_flag:env.ROBINHOOD_CONNECTION_ENABLED==='true',
  callback:env.ROBINHOOD_REDIRECT_URI===pilot.callback,client:!!env.ROBINHOOD_CLIENT_ID,
  coordinator:!!env.ROBINHOOD_COORDINATOR,market_data:!!env.ALPACA_KEY_ID&&!!env.ALPACA_SECRET_KEY};
 const missing=Object.keys(checks).filter(k=>!checks[k]);
 return {ready:missing.length===0,missing};
}

// This is the same initial gate used by the real route. No credentials, tokens,
// provider payloads, URLs supplied by callers, or exception text are returned.
export function evaluateProductionPilotGate(url,env={},at=Date.now(),pilot=PILOT){
 let target;try{target=new URL(url);}catch{}
 const routeMatches=!!target&&target.origin===PRODUCTION_PILOT_ORIGIN&&target.pathname===PRODUCTION_PILOT_PATH&&
  !target.search&&!target.hash&&!target.username&&!target.password;
 const clockValid=Number.isFinite(at)&&Number.isFinite(new Date(at).getTime())&&Number.isFinite(pilot.opens)&&
  Number.isFinite(pilot.closes)&&pilot.opens<pilot.closes;
 const windowState=!clockValid?'INVALID_CLOCK':at<pilot.opens?'NOT_STARTED':at>=pilot.closes?'EXPIRED':'OPEN';
 const enabled=pilot.enabled===true,configuration=productionPilotConfiguration(env,pilot);
 const blockers=[];
 if(!routeMatches)blockers.push('ROUTE_MISMATCH');
 if(!enabled)blockers.push('PILOT_DISABLED');
 if(windowState!=='OPEN')blockers.push('WINDOW_'+windowState);
 if(!configuration.ready)blockers.push('CONFIGURATION_INCOMPLETE');
 return {static_gate_ready:blockers.length===0,route_matches:routeMatches,pilot_enabled:enabled,
  window_state:windowState,configuration_ready:configuration.ready,missing_configuration:configuration.missing,blockers};
}

// Owner-authenticated diagnostic only. Evaluates the fixed canonical GET route in
// memory; it does not execute that route, claim the pilot, read a scan or call a broker.
export function productionPilotPreflight(env={},at=Date.now()){
 const gate=evaluateProductionPilotGate(PRODUCTION_PILOT_ORIGIN+PRODUCTION_PILOT_PATH,env,at);
 const date=new Date(at);
 return {mode:'NO_BROKER',scope:'CANONICAL_GET_STATIC_GATES',
  checked_at:Number.isFinite(at)&&Number.isFinite(date.getTime())?date.toISOString():null,provider_checked:false,...gate};
}

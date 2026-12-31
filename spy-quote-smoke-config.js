export const SPY_SMOKE=Object.freeze({
 enabled:false,
 id:'spy-option-transport-20261231-v1',
 origin:'https://0dte-options-command-center.h69htk56cq.workers.dev',
 path:'/private/plaid/robinhood/spy-quote-smoke',
 callback:'https://0dte-options-command-center.h69htk56cq.workers.dev/private/plaid/robinhood/callback',
 contract:Object.freeze({ticker:'SPY',expiry:'2027-01-08',side:'call',strike:720,occ_symbol:'SPY270108C00720000'}),
 // Only regular-session windows within the explicitly approved period.
 windows:Object.freeze([
  Object.freeze([Date.parse('2026-12-31T20:45:00Z'),Date.parse('2026-12-31T21:00:00Z')]),
  Object.freeze([Date.parse('2027-01-04T14:30:00Z'),Date.parse('2027-01-04T21:00:00Z')])
 ])
});
export function spySmokeDeadline(now=Date.now(),config=SPY_SMOKE){
 if(config.enabled!==true||!Number.isFinite(now))return null;
 const window=config.windows.find(([start,end])=>now>=start&&now<end);
 return window?window[1]:null;
}

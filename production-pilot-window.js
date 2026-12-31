// One owner-initiated test only. A consumed claim or expired window disables it.
export const PILOT=Object.freeze({
 enabled:false,id:'owner-pilot-20261231-v1',
 opens:Date.parse('2026-12-31T15:45:00Z'),
 closes:Date.parse('2026-12-31T16:15:00Z'),
 callback:'https://0dte-options-command-center.h69htk56cq.workers.dev/private/plaid/robinhood/callback'
});
export function pilotOpen(now=Date.now()){
 return PILOT.enabled===true&&Number.isFinite(now)&&now>=PILOT.opens&&now<PILOT.closes;
}

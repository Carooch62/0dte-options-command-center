// Proposed owner-initiated quote review. No scheduled or automatic calls.
// One-shot owner review disabled after the approved attempt or window.
export const PILOT=Object.freeze({
 enabled:false,id:'owner-quote-review-20261231-v2',
 opens:Date.parse('2026-12-31T17:30:00Z'),
 closes:Date.parse('2026-12-31T18:15:00Z'),
 callback:'https://0dte-options-command-center.h69htk56cq.workers.dev/private/plaid/robinhood/callback'
});
export function pilotOpen(now=Date.now()){
 return PILOT.enabled===true&&Number.isFinite(now)&&now>=PILOT.opens&&now<PILOT.closes;
}

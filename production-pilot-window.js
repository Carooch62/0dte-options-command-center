// Owner-only pilot shutdown. No scheduled or automatic calls.
// Preserve the bounded window and identity; the flag disables it immediately.
export const PILOT=Object.freeze({
 enabled:false,id:'owner-quote-review-20261231-v3',
 opens:Date.parse('2026-12-31T20:00:00Z'),
 closes:Date.parse('2026-12-31T20:35:00Z'),
 callback:'https://0dte-options-command-center.h69htk56cq.workers.dev/private/plaid/robinhood/callback'
});
export function pilotOpen(now=Date.now()){
 return PILOT.enabled===true&&Number.isFinite(now)&&now>=PILOT.opens&&now<PILOT.closes;
}

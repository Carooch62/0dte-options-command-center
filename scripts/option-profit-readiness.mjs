// Offline option outcome audit. No provider calls, rank changes, or order actions.
const horizons=[5,10,15], minute=60000;
const positive=x=>typeof x==='number'&&Number.isFinite(x)&&x>0;
const instant=x=>typeof x==='string'&&/(Z|[+-][0-9]{2}:[0-9]{2})$/.test(x)?Date.parse(x):NaN;
const legalMoney=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;

function exactContract(row,quote){
 return typeof row?.contract_id==='string'&&row.contract_id.length>0&&quote?.contract_id===row.contract_id;
}
function bookClock(quote,minimum,deadline){
 const at=instant(quote?.quote_at),received=instant(quote?.received_at);
 return quote?.timing_verified===true&&Number.isFinite(at)&&Number.isFinite(received)&&
    at>=minimum&&at<=received&&received<=deadline&&received-at<=minute;
}
function usableBook(quote){
 return positive(quote?.bid)&&positive(quote?.ask)&&quote.bid<=quote.ask;
}
export function measuredOutcome(row,horizon){
 const decision=instant(row?.decision_at),entry=row?.entry_quote,exit=row?.markouts?.[horizon];
 if(!horizons.includes(horizon)||!Number.isFinite(decision)||!exactContract(row,entry)||
    !usableBook(entry)||!(Number.isInteger(entry.ask_size)&&entry.ask_size>=1)||
    !bookClock(entry,decision-minute,decision))return {status:'MISSING_TIMED_ENTRY'};
 const goal=decision+horizon*minute, open=instant(row.session_open_at), close=instant(row.session_close_at);
 if(!Number.isFinite(open)||!Number.isFinite(close)||decision<open||goal>=close||
    typeof row.expiry!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(row.expiry)||
    typeof row.market_date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(row.market_date)||row.expiry<row.market_date) return {status:'INVALID_SESSION_OR_EXPIRATION'};
 if(!exactContract(row,exit)||!usableBook(exit)||!(Number.isInteger(exit.bid_size)&&exit.bid_size>=1)||
    !bookClock(exit,goal,Math.min(goal+minute,close-1)))return {status:'MISSING_TIMED_EXIT'};
 if(row.standard_contract!==true||!Number.isInteger(row.contract_multiplier)||row.contract_multiplier!==100||
    !legalMoney(row.round_trip_fees_per_contract))return {status:'MISSING_COST_OR_MULTIPLIER'};
 const net=((exit.bid-entry.ask)*row.contract_multiplier-row.round_trip_fees_per_contract);
 if(!Number.isFinite(net))return {status:'INVALID_OUTCOME'};
 const net_per_contract=Math.round((net+Number.EPSILON)*1e6)/1e6;
 return {status:'MEASURED_QUOTE_OUTCOME',net_per_contract,profitable:net_per_contract>0};
}
export function audit(rows){
 if(!Array.isArray(rows))throw new TypeError('Expected an array of observations.');
 const counts=Object.fromEntries(horizons.map(h=>[h,{retained_marks:0,timing_flagged:0,fees_flagged:0,measured:0,positive:0,net_sum:0,missing:{}}]));
 const sessions=new Set();
 for(const row of rows){
  if(typeof row?.market_date==='string')sessions.add(row.market_date);
  for(const h of horizons){
   const m=row?.markouts?.[h],b=counts[h];
   b.retained_marks+=Number(Boolean(m));b.timing_flagged+=Number(m?.timing_verified===true);b.fees_flagged+=Number(m?.fees_included===true);
   const r=measuredOutcome(row,h);
   if(r.status==='MEASURED_QUOTE_OUTCOME'){
    b.measured++;b.positive+=Number(r.profitable);b.net_sum+=r.net_per_contract;
   }else b.missing[r.status]=(b.missing[r.status]||0)+1;
  }
 }
 return {observations:rows.length,market_sessions:sessions.size,horizons:counts,
  interpretation:'Quote-based outcome for one displayed contract, not a fill, win probability, or recommendation.',
  release:'SHADOW_ONLY: retain all same-trigger candidate alternatives, freeze feature inputs, and compare a ranked baseline by session before estimating probabilities.'};
}

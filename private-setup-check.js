import {askInRange,quoteBatchAskRange} from './contract-ask-range.js?v=20261209-uncapped-qa';
// A bounded, same-scan status for the private quote page. It does not approve a trade.
export function privateSetupCheck(batch,context,quote,now=Date.now()){
 if(!context||context.scan_id!==batch?.scan_id)return {stage:'scan',label:'Stock setup unavailable · verify separately'};
 const generated=Date.parse(batch.generated_at),bar=Date.parse(context.bar_end);
 if(batch.market_session!=='OPEN'||!Number.isFinite(generated)||!Number.isFinite(bar)||generated>now||bar>now||now-generated>8*60000||now-bar>8*60000)return {stage:'scan',label:'Stock scan stale · wait for fresh scan'};
 if(context.setup_qualified!==true)return {stage:'setup',label:'Stock setup not confirmed'};
 const checks=context.qualification_checks;
 if(!checks||checks.current_session_data!==true||checks.direction_confirmed!==true||checks.catalyst_confirmed!==true||
    checks.momentum_confirmed!==true&&checks.acceleration_confirmed!==true||
    !Array.isArray(context.qualification_reasons)||context.qualification_reasons.length)
  return {stage:'setup',label:'Stock qualification checks incomplete or inconsistent'};
 if(['WATCH','SECOND-WAVE'].includes(context.execution_state))return {stage:'trigger',label:'Qualified watch · stock trigger pending'};
 if(!['TRIGGERED','CONFIRMED'].includes(context.execution_state))return {stage:'setup',label:'Stock setup not confirmed'};
 if(context.direction!==(context.side==='call'?'UP':'DOWN')||context.near_atm!==true||!(context.volume>=20)||!Number.isInteger(context.dte)||context.dte<0||context.dte>14)return {stage:'contract',label:'Stock direction, expiry or contract liquidity fail'};
 if(quote.status!=='QUOTE_CHECK_PASSED'||quote.premium_status!=='WITHIN_LIMIT'||quote.delta_check!=='PREFERRED_RANGE'||!Number.isFinite(quote.age_seconds)||quote.age_seconds<0||quote.age_seconds>60)return {stage:'quote',label:'Private quote, price or delta not confirmed'};
 const bid=quote.bid,ask=quote.ask,range=quoteBatchAskRange(batch);
 if(!Number.isFinite(bid)||!Number.isFinite(ask)||bid<=0||ask<bid||!askInRange(ask,range)||ask-bid>.05+1e-9||100*(ask-bid)/((ask+bid)/2)>20+1e-9)return {stage:'quote',label:`Ask fails ${range.ask_max===null?'valid positive price':`$${range.ask_min.toFixed(2)}–$${range.ask_max.toFixed(2)} range`}, preferred spread exceeds $0.05 or 20%, or two-sided quote fails`};
 return {stage:'review',label:'Headline relevance + quote pass · catalyst direction/pattern unverified',research_quote_pass:true};
}

export function qualificationNextAction(setup,row,preview){
 switch(setup.stage){
 case 'scan': return 'Load a current regular-session scan.';
 case 'setup': return 'Skip this snapshot. Recheck when the stock setup changes.';
 case 'trigger': return 'Wait for a completed stock bar to confirm the trigger.';
 case 'contract': return 'Skip this contract. Review another identity that passes the scanner checks.';
 case 'review': return 'Review catalyst direction, pattern confirmation, theta and exit costs.';
 case 'quote':
  if(row.premium_status==='ABOVE_LIMIT'||row.premium_status==='BELOW_FLOOR'||row.delta_check==='OUTSIDE_PREFERRED_RANGE'||row.spread>.05+1e-9||row.spread_pct>20+1e-9)
   return 'Skip this quote. Review a new observation only if the price, delta or spread changes.';
  if(row.reasons?.includes('AMBIGUOUS_CONTRACT'))return 'Resolve the exact broker instrument before reviewing a quote.';
  return preview?'Import a fresh quote-only observation for the exact contract.':row.instrument_id?'Refresh the matched broker quote.':'Match the exact broker contract and fetch its quote.';
 default: return '';
 }
}

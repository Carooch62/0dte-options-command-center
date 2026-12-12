// Private comparison only. No score, eligibility or execution mutations.
import {millis} from './robinhood-review.js';
import {quoteRequestTiming} from './quote-timing.js';
const number=v=>typeof v==='number'||typeof v==='string'&&v.trim()!==''?Number(v):NaN;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Optional provider evidence: sizes are contracts; mark is not an independent benchmark.
// Keep missing/invalid fields absent, and preserve a reported zero size.
export function providerBookEvidence(quote){
 const result={};
 for(const key of ['bid_size','ask_size'])if(typeof quote?.[key]==='number'&&Number.isSafeInteger(quote[key])&&quote[key]>=0)result[key]=quote[key];
 const rawMark=quote?.mark_price;
 const mark=typeof rawMark==='number'||typeof rawMark==='string'&&/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(rawMark.trim())?number(rawMark):NaN;
 if(Number.isFinite(mark)&&mark>0)result.mark_price=mark;
 return result;
}
export function candidateQuotes(snapshot,observations,now=Date.now(),{manualGreeks=false}={}){
 if(!Array.isArray(snapshot?.candidates)||!Array.isArray(observations)||!Number.isFinite(now))throw Error('Scanner snapshot and Robinhood observations required');
 const rows=[];
 for(const c of snapshot.candidates){
 const contracts=[...(c.options||[]),...Object.values(c.expiry_groups||{}).flatMap(g=>g?.options||[])];
 for(const o of contracts){
 const matches=observations.filter(x=>x.instrument?.chain_symbol===c.ticker&&x.instrument?.type===o.side&&x.instrument?.expiration_date===o.expiry&&number(x.instrument?.strike_price)>0&&number(x.instrument?.strike_price)===number(o.strike));
 const ids=new Set(matches.map(x=>x.instrument.id));
 const row={contract:o.contract_id||`${c.ticker} ${o.strike} ${o.side} ${o.expiry}`,instrument_id:null,status:'UNVERIFIED',premium_status:'UNKNOWN',premium_limit:0.30,...(manualGreeks?{greeks_status:'UNVERIFIED',delta:null,theta:null}:{}),reasons:[],ranking_effect:'NONE',eligibility_effect:'NONE'};
 if(ids.size!==1){row.reasons.push(ids.size?'AMBIGUOUS_CONTRACT':'NO_CONTRACT_MATCH');rows.push(row);continue;}
 const x=[...matches].sort((a,b)=>millis(b.received_at)-millis(a.received_at))[0],i=x.instrument,q=x.quote||{};
 row.instrument_id=i.id;
 const latestCopies=matches.filter(value=>millis(value.received_at)===millis(x.received_at));
 const signature=value=>JSON.stringify([value.instrument?.id,value.instrument?.state,value.instrument?.tradability,number(value.instrument?.trade_value_multiplier),value.instrument?.sellout_datetime,value.quote?.instrument_id,value.quote?.updated_at,number(value.quote?.bid_price),number(value.quote?.ask_price),...(manualGreeks?[number(value.quote?.delta),number(value.quote?.theta)]:[]),providerBookEvidence(value.quote),quoteRequestTiming(value.request_timing)]);
 if(new Set(latestCopies.map(signature)).size>1){
  if(manualGreeks){
   row.received_at=x.received_at;
   if(latestCopies.every(copy=>copy.quote?.updated_at===q.updated_at))row.observed_at=q.updated_at;
  }
  row.reasons.push('CONFLICTING_QUOTE_OBSERVATIONS');row.status='REQUIRES_RECHECK';rows.push(row);continue;
 }
 // Retain the exact evaluated observation clocks and allowlisted timings.
 row.observed_at=q.updated_at;row.received_at=x.received_at;
 Object.assign(row,providerBookEvidence(q));
 row.request_timing=quoteRequestTiming(x.request_timing);
 if(!uuid.test(i.id)||q.instrument_id!==i.id)row.reasons.push('QUOTE_ID_MISMATCH');
 const multiplier=number(i.trade_value_multiplier);
 row.metadata_multiplier=Number.isFinite(multiplier)&&multiplier>0?multiplier:null;
 if(multiplier!==100)row.reasons.push('NONSTANDARD_OR_UNKNOWN_MULTIPLIER');
 if(i.state!=='active'||i.tradability!=='tradable')row.reasons.push('CONTRACT_NOT_ACTIVE');
 const end=millis(i.sellout_datetime);
 if(!Number.isFinite(end)||end<=now)row.reasons.push('DEADLINE_UNKNOWN_OR_PASSED');
 const updated=millis(q.updated_at),received=millis(x.received_at);
 row.age_seconds=(now-updated)/1000;
 if(!Number.isFinite(updated)||!Number.isFinite(received)||updated>received||received>now||row.age_seconds<0)row.reasons.push('INVALID_QUOTE_CLOCK');
 else if(row.age_seconds>60)row.reasons.push('STALE_QUOTE');
 const bid=number(q.bid_price),ask=number(q.ask_price);
 if(!Number.isFinite(bid)||!Number.isFinite(ask)||bid<=0||ask<=0||bid>ask)row.reasons.push('INVALID_BOOK');
 else{row.bid=bid;row.ask=ask;row.spread=ask-bid;row.spread_pct=100*(ask-bid)/((ask+bid)/2);if(row.spread>.10+1e-9||row.spread_pct>30+1e-9)row.reasons.push('WIDE_SPREAD');}
 row.status=row.reasons.length?'REQUIRES_RECHECK':'QUOTE_CHECK_PASSED';
 row.premium_status=row.reasons.length?'UNKNOWN':ask<=.30?'WITHIN_LIMIT':'ABOVE_LIMIT';
 if(manualGreeks){
  const delta=number(q.delta),theta=number(q.theta);
  row.delta=Number.isFinite(delta)?delta:null;
  row.theta=Number.isFinite(theta)&&theta<=0?theta:null;
  const signed=Number.isFinite(delta)&&(o.side==='call'?delta>0&&delta<=1:o.side==='put'&&delta<0&&delta>=-1);
  if(row.status==='QUOTE_CHECK_PASSED'){
   row.greeks_status=!signed?'DELTA_UNVERIFIED':Math.abs(delta)<.30||Math.abs(delta)>.50?'DELTA_OUTSIDE_RANGE':row.theta===null?'THETA_UNVERIFIED':'GREEKS_CHECK_PASSED';
  }
 }
 rows.push(row);
 }}return rows;
}



import {candidateQuotes} from './candidate-quotes.js';
import {contractRequest, validIsolatedRevision} from './private-candidates.js';
import {validateRobinhoodPack,millis} from './robinhood-review.js';

const ageLimit=8*60_000;
const key=x=>[x.ticker,x.expiry,x.side,x.strike].join(':');
const result=(status,details={})=>({status,ranking_effect:'NONE',eligibility_effect:'NONE',...details});
export function scanIsFresh(batch, now=Date.now()){
 const start=millis(batch?.session_open_at), end=millis(batch?.session_close_at), generated=millis(batch?.generated_at);
 return Number.isFinite(now)&&batch?.environment==='isolated_test'&&batch.market_session==='OPEN'&&
  /^test-[A-Za-z0-9_-]+$/.test(batch.scan_id||'')&&validIsolatedRevision(batch.scan_revision)&&
  Number.isFinite(start)&&Number.isFinite(end)&&Number.isFinite(generated)&&start<=generated&&generated<=now&&now<end&&now-generated<=ageLimit;
}
export function stockBarDeadline(batch,barEnd){
 const bar=millis(barEnd), generated=millis(batch?.generated_at), open=millis(batch?.session_open_at), close=millis(batch?.session_close_at);
 if(![bar,generated,open,close].every(Number.isFinite)||bar<open||bar>generated)return null;
 return Math.min(bar+ageLimit,generated+ageLimit,close);
}
export function quoteSubjects(batch){
 if(batch?.environment!=='isolated_test'||!Array.isArray(batch.candidates)||batch.candidates.length>20)return [];
 const rows=batch.candidates.flatMap(c=>(c.options||[]).map(o=>{
  const [identity]=contractRequest({contracts:[{...o,ticker:c.ticker}]});
  return {...identity,selector:key(identity),contract_id:o.contract_id||key(identity),bar_end:o.setup_context?.bar_end};
 }));
 const counts=new Map();for(const x of rows)counts.set(x.selector,(counts.get(x.selector)||0)+1);
 return rows.filter(x=>counts.get(x.selector)===1);
}
export function exactQuoteRequestFile(batch, selector, now=Date.now()){
 if(!scanIsFresh(batch,now))throw Error('Load a fresh isolated scan first.');
 const x=quoteSubjects(batch).find(o=>o.selector===selector);
 if(!x)throw Error('Select one exact scanner contract.');
 const deadline=stockBarDeadline(batch,x.bar_end);
 if(deadline===null||now>deadline)throw Error('The selected contract’s stock bar is no longer current.');
 return {format:'on-demand-exact-candidate-v1',source:'isolated_test',scan_id:batch.scan_id,scan_revision:batch.scan_revision,
  generated_at:batch.generated_at,candidates:[{ticker:x.ticker,options:[{contract_id:x.contract_id,expiry:x.expiry,side:x.side,strike:x.strike}]}]};
}
export function acceptOnDemandQuotePack(input){
 const p=validateRobinhoodPack(input);
 if(input?.format!=='robinhood-research-v1'||p.coverage_mode!=='observations_only'||p.accounts.length||p.bars.length)
  throw Error('Import a quote-only file from the signed-in Quotes page, without account records or bars.');
 return {observations:p.observations};
}
export function reviewOnDemandQuote(batch, selector, evidence, now=Date.now()){
 if(!scanIsFresh(batch,now))return result('SCAN_NOT_CURRENT');
 const x=quoteSubjects(batch).find(o=>o.selector===selector);
 if(!x)return result('NO_EXACT_SELECTION');
 const generated=millis(batch.generated_at), deadline=stockBarDeadline(batch,x.bar_end);
 if(deadline===null||now>deadline)return result('BAR_NOT_CURRENT');
 if(!evidence)return result('QUOTE_NOT_IMPORTED');
 const sameScan=evidence.observations.filter(o=>o.scan_id===batch.scan_id);
 if(!sameScan.length)return result('QUOTE_NOT_VERIFIED',{reasons:['QUOTE_NOT_TIED_TO_THIS_SCAN']});
 const [book]=candidateQuotes({...batch,candidates:[{ticker:x.ticker,options:[x]}]},sameScan,now);
 const quoteAt=millis(book.observed_at);
 const reasons=[...book.reasons];
 if(Number.isFinite(quoteAt)&&quoteAt<generated)reasons.push('QUOTE_PREDATES_SCAN');
 if(book.status==='QUOTE_CHECK_PASSED'){
  if(!(book.bid_size>0)||!(book.ask_size>0))reasons.push('MISSING_OR_ZERO_SIZE');
  if(book.delta_check==='UNAVAILABLE')reasons.push('SIGNED_DELTA_UNAVAILABLE');
  if(!Number.isFinite(book.theta))reasons.push('THETA_UNAVAILABLE');
 }
 if(reasons.length)return result('QUOTE_NOT_VERIFIED',{reasons});
 // Quote verification is not contract eligibility. Finite signed delta can still be outside the strategy band.
 return result('FRESH_QUOTE_MATCHED',{quote:{bid:book.bid,ask:book.ask,bid_size:book.bid_size,ask_size:book.ask_size,
  delta:book.delta,theta:book.theta,delta_check:book.delta_check,observed_at:book.observed_at,received_at:book.received_at}});
}

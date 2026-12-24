// Private, offline adapter. Retain only normalized books for the original stock
// and exact contract. Validate each at receipt, never at end-of-study time.
import {acceptOnDemandQuotePack} from '../on-demand-option-quote.js';
import {candidateQuotes} from '../candidate-quotes.js';
import {millis} from '../robinhood-review.js';

export function poolHistory(frozen,pack){
 if(frozen?.rank_version!=='isolated-alpaca-pool-v1'||frozen.cohort!=='ISOLATED_DISPLAY')
  throw Error('Expected a prospective isolated pool display');
 const {observations}=acceptOnDemandQuotePack(pack);
 if(observations.length>2000)throw Error('Too many checkpoint observations');
 const {ticker,expiry,side,strike}=frozen.contract;
 const projection={candidates:[{ticker,options:[{expiry,side,strike}]}]};
 const books=[],ids=new Set();
 for(const o of observations){
  const now=millis(o.received_at);
  if(o.scan_id!==frozen.scan_id||now>millis(pack.retrieved_at))continue;
  const [q]=candidateQuotes(projection,[o],now);
  if(q.status!=='QUOTE_CHECK_PASSED'||!(q.bid_size>0))continue;
  ids.add(q.instrument_id.toLowerCase());
  books.push({source:'Robinhood Quotes',contract_id:q.contract,quote_check:q.status,
   multiplier:q.metadata_multiplier,bid:q.bid,ask:q.ask,bid_size:q.bid_size,ask_size:q.ask_size,
   observed_at:q.observed_at,received_at:q.received_at});
 }
 if(ids.size>1)throw Error('Conflicting broker identities for the same contract');
 return books;
}

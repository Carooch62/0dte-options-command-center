// Private, offline adapter. Retain only normalized books for the original stock
// and exact contract. Validate each at receipt, never at end-of-study time.
import {acceptOnDemandQuotePack} from '../on-demand-option-quote.js';
import {candidateQuotes} from '../candidate-quotes.js';
import {millis} from '../robinhood-review.js';
import {createHash} from 'node:crypto';

// Store a scan-specific equality check in the private frozen file. Never export
// raw broker IDs in the browser handoff, normalized books or benchmark.
export const poolRank='isolated-alpaca-pool-v1';
const binding=(scan,id)=>createHash('sha256').update(JSON.stringify([scan,id.toLowerCase()])).digest('hex');
const project=({ticker,expiry,side,strike})=>({candidates:[{ticker,options:[{expiry,side,strike}]}]});

export function bindPoolEntry({display:d,quote,trade_by},pack){
 const {observations}=acceptOnDemandQuotePack(pack);
 const rendered=millis(d.rendered_at),requested=millis(d.requested_at),retrieved=millis(pack.retrieved_at);
 if(!observations.length||observations.length>20||observations.length!==d.pool_size||
    !(millis(d.discovered_at)<=requested&&requested<=retrieved&&retrieved<=rendered)||
    observations.some(o=>o.scan_id!==d.scan_id||!(requested<=millis(o.received_at)&&millis(o.received_at)<=retrieved))||
    new Set(observations.map(o=>o.instrument.id.toLowerCase())).size!==observations.length)
  throw Error('Missing or inconsistent original entry pool');
 const [q]=candidateQuotes(project(d.contract),observations,rendered);
 const row=observations.find(o=>o.instrument.id===q.instrument_id);
 if(!row||q.status!=='QUOTE_CHECK_PASSED'||q.delta_check!=='PREFERRED_RANGE'||
    q.ask!==d.displayed_ask||q.contract!==quote?.contract_id||
    !(q.bid_size>0&&q.ask_size>0)||row.instrument.sellout_datetime!==trade_by||
    ['bid','ask','bid_size','ask_size','observed_at','received_at'].some(k=>q[k]!==quote[k]))
  throw Error('Entry observation does not match the displayed winner');
 return binding(d.scan_id,q.instrument_id);
}

export function poolHistory(frozen,pack){
 if(frozen?.rank_version!==poolRank||frozen.cohort!=='ISOLATED_DISPLAY'||!frozen.entry_binding)
  throw Error('Expected a prospective isolated pool display');
 const {observations}=acceptOnDemandQuotePack(pack);
 if(observations.length>2000)throw Error('Too many checkpoint observations');
 const projection=project(frozen.contract),books=[];
 for(const o of observations){
  const now=millis(o.received_at);
  if(o.scan_id!==frozen.scan_id||now>millis(pack.retrieved_at))continue;
  const [q]=candidateQuotes(projection,[o],now);
  if(q.status!=='QUOTE_CHECK_PASSED'||!(q.bid_size>0))continue;
  if(binding(frozen.scan_id,q.instrument_id)!==frozen.entry_binding)
   throw Error('Conflicting broker identities for the same contract');
  books.push({source:'Robinhood Quotes',contract_id:q.contract,quote_check:q.status,
   multiplier:q.metadata_multiplier,bid:q.bid,ask:q.ask,bid_size:q.bid_size,ask_size:q.ask_size,
   observed_at:q.observed_at,received_at:q.received_at});
 }
 return books;
}

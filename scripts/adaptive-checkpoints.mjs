// One private study per original entry. No timer, retry, order, or strategy credit.
import {suggestionIntradayWindows} from '../isolated-suggestion-handoff.js';
import {millis} from '../robinhood-review.js';
import {writeFileSync} from 'node:fs';

const positive=x=>Number.isFinite(x)&&x>0;
const cents=x=>Math.round(x*100)/100;
const stamp=x=>new Date(x).toISOString();
const price=x=>typeof x==='number'||typeof x==='string'&&/^\d+(?:\.\d+)?$/.test(x)?Number(x):NaN;
const sized=x=>Number.isSafeInteger(x)&&x>0;

export function openStudy(entry,clock=Date.now){
 const e=structuredClone(entry),anchor=millis(e.received_at),end=millis(e.deadline);
 const quoteAt=millis(e.updated_at),bar=millis(e.bar_end),generated=millis(e.generated_at);
 if(e.format!=='private-spacing-entry-v1'||e.status!=='OBSERVED_ONLY'||e.strategy_credit!==false||
    typeof e.instrument_id!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(e.instrument_id)||
    !positive(e.ask)||!positive(e.bid)||e.bid>e.ask||!sized(e.ask_size)||!sized(e.bid_size)||
    !(bar<=generated&&generated<=millis(e.started_at)&&millis(e.started_at)<=millis(e.requested_at)&&
      millis(e.requested_at)<=anchor&&generated<=quoteAt&&quoteAt<=anchor&&anchor-quoteAt<=60000&&
      anchor<bar+480000&&anchor<end&&anchor<=clock()))throw Error('Invalid private study entry');
 const windows=suggestionIntradayWindows(anchor,end,end);
 const records=new Map();
 function report(){
  const now=clock();
  return {format:'private-spacing-followup-v1',strategy_credit:false,ranking_effect:'NONE',
   scan_id:e.scan_id,ticker:e.ticker,expiry:e.expiry,side:e.side,strike:e.strike,
   entry_received_at:e.received_at,entry_ask:e.ask,
   observations:windows.map(w=>({...w,...(records.get(w.key)??{status:now>millis(w.to)?'MISSING':
    now>=millis(w.from)?'OPEN':'UPCOMING'})}))};
 }
 async function capture(minutes,read){
  const w=windows.find(x=>x.key===String(minutes)),start=clock();
  if(!w||!(millis(w.from)<=start&&start<=millis(w.to))||records.has(w.key))
   throw Error('Unavailable or already attempted checkpoint');
  const requested_at=stamp(start);
  records.set(w.key,{status:'PENDING',requested_at});
  let response;
  try{response=await read('get_option_quotes',{instrument_ids:[e.instrument_id]});}
  catch{records.set(w.key,{status:'READ_FAILED',requested_at});return report();}
  const received=clock(),rows=response?.results,q=rows?.[0]?.quote,updated=millis(q?.updated_at);
  const bid=price(q?.bid_price),ask=price(q?.ask_price);
  let status='CAPTURED';
  if(!Array.isArray(rows)||rows.length!==1||q?.instrument_id!==e.instrument_id)status='IDENTITY_MISMATCH';
  else if(!(start<=received&&received<=millis(w.to)&&millis(w.from)<=updated&&updated<=received&&received-updated<=60000))
   status='INVALID_CLOCK';
  else if(!positive(bid)||!positive(ask)||bid>ask||!sized(q.bid_size)||!sized(q.ask_size))status='INVALID_BOOK';
  records.set(w.key,{status,requested_at,received_at:stamp(received),...(status==='CAPTURED'?{
   bid,ask,bid_size:q.bid_size,ask_size:q.ask_size,updated_at:q.updated_at,
   gross_change_per_standard_contract:cents((bid-e.ask)*100),
   gross_change_pct:cents((bid/e.ask-1)*100)}:{})});
  return report();
 }
 return {report,capture,save(path){
  writeFileSync(path,JSON.stringify(report())+'\n',{flag:'wx',mode:0o600});
 }};
}

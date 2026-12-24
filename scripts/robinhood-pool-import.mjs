// Private offline adapter. No network, automatic lookups, ranking or execution.
import {isDeepStrictEqual} from 'node:util';
import {pinPool} from '../alpaca-pool-display.js';
import {discoveryQuoteRequest} from '../alpaca-discovery-handoff.js';
import {candidateQuotes} from '../candidate-quotes.js';
import {millis} from '../robinhood-review.js';
import {isolatedPacketLoader} from '../private-candidates.js';
import {pathToFileURL} from 'node:url';
import {readFileSync,writeFileSync} from 'node:fs';

const requireCheck=(ok,reason)=>{if(!ok)throw Error(reason);};
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const decimal=x=>typeof x==='number'&&Number.isFinite(x)||
 typeof x==='string'&&/^-?\d+(?:\.\d+)?$/.test(x)&&Number.isFinite(Number(x));
const standard=x=>decimal(x)&&Number(x)===100;
const pick=(x,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(x,k)).map(k=>[k,x[k]]));
const fields=['id','chain_symbol','expiration_date','type','strike_price','state','tradability','trade_value_multiplier','sellout_datetime'];
const book=['instrument_id','updated_at','bid_price','ask_price','bid_size','ask_size','volume','delta','theta'];

// Use the data payloads of a symbol lookup and one exact, unpaginated
// instrument lookup per contract. Return no usable subset on disagreement.
export function matchBrokerContracts(symbol,options,chainData,pages,now){
 const chains=chainData?.chains;
 requireCheck(Array.isArray(options)&&options.length>0&&options.length<=20&&
  Array.isArray(chains)&&chains.length>0&&chains.every(c=>c&&Array.isArray(c.expiration_dates))&&
  Array.isArray(pages)&&pages.length===options.length,'Incomplete metadata');
 const instruments=pages.map(page=>{
  requireCheck(page&&[undefined,null,''].includes(page.next)&&Array.isArray(page.instruments)&&
   page.instruments.length===1&&page.instruments[0],'Ambiguous or paginated lookup');
  return page.instruments[0];
 });
 const used=new Set();
 return options.map(({expiry,side,strike})=>{
  const matches=chains.filter(c=>c.expiration_dates.includes(expiry));
  const c=matches[0];
  requireCheck(matches.length===1&&uuid(c.id)&&c.symbol===symbol&&c.can_open_position===true&&
   c.cash_component===null&&c.settle_on_open===false&&standard(c.trade_value_multiplier)&&
   Array.isArray(c.underlying_instruments)&&c.underlying_instruments.length===1&&
   c.underlying_instruments[0]&&['',symbol].includes(c.underlying_instruments[0].symbol),'Unverified standard chain');
  const rows=instruments.filter(i=>i.chain_id===c.id&&i.chain_symbol===symbol&&i.expiration_date===expiry&&
   i.type===side&&decimal(i.strike_price)&&Number(i.strike_price)===strike);
  const i=rows[0];
  requireCheck(rows.length===1&&uuid(i.id)&&!used.has(i.id.toLowerCase())&&i.underlying_type==='equity'&&
   standard(i.trade_value_multiplier)&&i.state==='active'&&i.tradability==='tradable'&&
   millis(i.sellout_datetime)>now,'Unverified contract identity or deadline');
  used.add(i.id.toLowerCase());
  return pick(i,fields);
 });
}

// Rebuild the strict selection at both the original request and the current time.
// Section 3 has no embedded request clock, so require its recorded download time.
export function resolveRequest({selection,request,downloadedAt,chainData,pages},now=Date.now(),limit=1){
 const {batch,stock,discovery,symbol,mode}=selection;
 const sample=request?.format==='on-demand-exact-candidate-v1';
 const at=millis(sample?downloadedAt:request?.requested_at);
 requireCheck(at<=now&&Number.isSafeInteger(limit)&&limit>=1&&limit<=20,'Invalid request time or scope');
 const pin=pinPool(selection,at);
 pinPool(selection,now);
 const expected=sample?discoveryQuoteRequest(batch,stock,discovery,symbol,mode,
  request.candidates?.[0]?.options?.[0]?.contract_id,at):pin.manifest;
 requireCheck(isDeepStrictEqual(request,expected),'Request differs from pinned selection');
 const options=expected.candidates[0].options;
 requireCheck(options.length<=limit,'Quote count exceeds scope');
 return matchBrokerContracts(symbol,options,chainData,pages,now);
}

// Use the request and receipt clocks measured around ONE quote batch. Never
// use the official prior close, a mark, or an import timestamp as a live book.
export function buildPrivatePack(input,receipt,now=Date.now(),limit=1){
 const instruments=resolveRequest(input,now,limit);
 const {request,downloadedAt}=input;
 const {started_at,received_at,data}=receipt;
 const received=millis(received_at);
 requireCheck(millis(request.requested_at??downloadedAt)<=millis(started_at)&&
  millis(started_at)<=received&&received<=now,'Inconsistent quote request clocks');
 const rows=data?.results;
 requireCheck(Array.isArray(rows)&&rows.length===instruments.length,'Missing or extra quote');
 const observations=instruments.map(instrument=>{
  const matches=rows.filter(x=>x?.quote?.instrument_id===instrument.id);
  requireCheck(matches.length===1,'Ambiguous or missing quote ID');
  const q=matches[0].quote;
  requireCheck(millis(q.updated_at)>=millis(request.generated_at)&&
   ['bid_price','ask_price','delta','theta'].every(k=>decimal(q[k]))&&
   Number.isSafeInteger(q.volume)&&q.volume>=0,'Missing quote fields or pre-scan update');
  return {scan_id:request.scan_id,received_at,instrument,quote:pick(q,book)};
 });
 const checked=candidateQuotes(request,observations,now);
 // A wide book remains a valid observation for coverage. The dashboard
 // rejects it for selection using the original spread and strategy rules.
 requireCheck(checked.every(x=>x.reasons.every(r=>r==='WIDE_SPREAD')&&x.bid_size>0&&x.ask_size>0&&
  x.delta_check!=='UNAVAILABLE'&&Number.isFinite(x.theta)),'Unusable quote or stale receipt');
 return {format:'robinhood-research-v1',coverage_mode:'observations_only',accounts:[],bars:[],
  retrieved_at:received_at,observations};
}

// The local command accepts one exact quote only. It never prints IDs or data.
export async function readSelection(input,now=Date.now()){
 const {packet,stock,discovery,range,build,request,downloadedAt,chainData,pages}=input;
 const load=isolatedPacketLoader(async()=>packet,()=>now);
 const batch=await load();
 const {ticker:symbol,mode}=discovery.scan;
 return {selection:{batch,stock,discovery,symbol,mode,range,build},request,downloadedAt,chainData,pages};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const [,,command,output]=process.argv;
  requireCheck((command==='check'&&!output)||(command==='pack'&&output),'Invalid arguments');
  const raw=JSON.parse(readFileSync(0,'utf8'));
  const input=await readSelection(raw);
  if(command==='check'){
   resolveRequest(input);
   console.log('One exact identity matched. No quote requested.');
  }else{
   const pack=buildPrivatePack(input,raw.receipt);
   writeFileSync(output,JSON.stringify(pack)+'\n',{flag:'wx',mode:0o600});
   console.log('Private observation written. Dashboard review pending.');
  }
 }catch{
  console.error('Import refused. Check scope, pinned inputs, metadata, quote clocks and output path.');
  process.exitCode=1;
 }
}

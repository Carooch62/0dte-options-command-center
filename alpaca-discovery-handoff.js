// Test-only seam between discovery metadata and existing private Robinhood review.
import {scanIsFresh, stockBarDeadline, acceptOnDemandQuotePack} from './on-demand-option-quote.js';
import {reviewManualFallback,needsOnDemandDiscovery} from './manual-quote-fallback.js';

const key=(ticker,expiry,side,strike)=>[ticker,expiry,side,Number(strike)].join(':');
const assert=(condition,message)=>{if(!condition)throw Error(message);};
const parseDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s||'')&&Number.isFinite(Date.parse(s))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s?Date.parse(s):NaN;
const nyDate=t=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t));
const allowed=['occ_symbol','ticker','expiry','side','strike'];

function ready(batch,snapshot,ticker,now){
 assert(batch?.environment==='isolated_test'&&scanIsFresh(batch,now)&&
   snapshot?.scan_id===batch.scan_id&&snapshot.generated_at===batch.generated_at&&snapshot.market_session==='OPEN','SCAN_NOT_CURRENT');
 const rows=snapshot.candidates?.filter(x=>x.ticker===ticker);
 const row=rows?.length===1?rows[0]:null;
 const stops=batch.trigger_stops?.rows?.filter(x=>x.ticker===ticker);
 const deadline=stockBarDeadline(batch,row?.bar_end);
 assert(row&&['TRIGGERED','CONFIRMED'].includes(row.execution_state)&&row.setup_qualified===true&&row.bar_complete===true&&
   ['UP','DOWN'].includes(row.direction)&&needsOnDemandDiscovery(batch,snapshot,row)&&
   Number.isFinite(Number(row.price))&&Number(row.price)>0&&
   stops?.length===1&&stops[0].passed===true&&stops[0].published===0&&stops[0].screened===0&&
   deadline!==null&&now<=deadline,'STOCK_NOT_READY');
 return {row,deadline};
}

export function buildDiscoveryHandoff(batch,snapshot,discovery,ticker,mode,now=Date.now()){
 const {row,deadline}=ready(batch,snapshot,ticker,now);
 assert(['today','week'].includes(mode),'INVALID_EXPIRATION_FILTER');
 assert(discovery?.format==='alpaca-discovery-only-v1'&&discovery.source==='alpaca_indicative'&&
   discovery.research_only===true&&discovery.quote_verification==='robinhood_on_demand_required'&&
   Array.isArray(discovery.contracts)&&discovery.contracts.length<=20,'INVALID_DISCOVERY');
 const origin=discovery.scan;
 const observed=Date.parse(origin?.discovered_at), at=Date.parse(batch.generated_at);
 assert(origin?.scan_id===batch.scan_id&&origin.revision===batch.scan_revision&&
   /^sha256:[a-f0-9]{64}$/.test(origin.revision)&&/^[a-f0-9]{40}$/.test(origin.source_commit)&&origin.generated_at===batch.generated_at&&
   origin.bar_end===row.bar_end&&origin.ticker===ticker&&origin.mode===mode&&
   Number.isFinite(observed)&&at<=observed&&observed<=now&&observed<=deadline,'DISCOVERY_SCAN_MISMATCH');
 const side=row.direction==='UP'?'call':'put', found=[], keys=new Set();
 for(const i of discovery.contracts){
   assert(i&&Object.keys(i).length===allowed.length&&allowed.every(k=>Object.hasOwn(i,k))&&
     i.ticker===ticker&&i.side===side,'INVALID_DISCOVERY_IDENTITY');
   const n=Number(i.strike),expiry=parseDate(i.expiry),days=(expiry-parseDate(nyDate(now)))/86400000;
   const mt=Math.round(n*1000);
   assert(Number.isFinite(n)&&n>0&&mt<=99999999&&Math.abs(mt-n*1000)<1e-6&&Number.isFinite(expiry)&&
     i.occ_symbol===ticker+i.expiry.slice(2).replaceAll('-','')+(side==='call'?'C':'P')+String(mt).padStart(8,'0'),
     'INVALID_DISCOVERY_IDENTITY');
   const k=key(ticker,i.expiry,side,n);
   assert(!keys.has(k),'DUPLICATE_DISCOVERY_IDENTITY');
   keys.add(k);
   if((mode==='today'?days===0:days>=1&&days<=7)&&Math.abs(n-Number(row.price))/Number(row.price)<=.03)
     found.push(Object.freeze({...i,strike:n}));
 }
 const offers=Object.freeze(found);
 return Object.freeze({scan_id:batch.scan_id,scan_revision:batch.scan_revision,generated_at:batch.generated_at,
    ticker,mode,bar_end:row.bar_end,deadline,complete:discovery.complete===true,offers});
}

export function discoveryQuoteRequest(batch,snapshot,discovery,ticker,mode,occ,now=Date.now()){
 const h=buildDiscoveryHandoff(batch,snapshot,discovery,ticker,mode,now);
 const option=h.offers.find(x=>x.occ_symbol===occ);
 assert(option,'SELECT_EXACT_DISCOVERED_CONTRACT');
 return {format:'on-demand-exact-candidate-v1',source:'isolated_test',scan_id:h.scan_id,scan_revision:h.scan_revision,
   generated_at:h.generated_at,candidates:[{ticker,options:[{contract_id:option.occ_symbol,expiry:option.expiry,
   side:option.side,strike:option.strike}]}]};
}

export function reviewDiscoveryHandoff(batch,snapshot,discovery,file,ticker,mode,range,now=Date.now()){
 let offer;
 try{offer=buildDiscoveryHandoff(batch,snapshot,discovery,ticker,mode,now);}
 catch(e){return {status:e.message,checked:0};}
 if(!offer.offers.length)return {status:offer.complete?'NO_DISCOVERED_MATCH':'DISCOVERY_COVERAGE_INCOMPLETE',checked:0};
 let pack;
 try{pack=acceptOnDemandQuotePack(file);}
 catch{return {status:'INVALID_FILE',checked:0};}
 const exact=new Set(offer.offers.map(i=>key(i.ticker,i.expiry,i.side,i.strike)));
 if(pack.observations.some(o=>o.scan_id!==offer.scan_id||Date.parse(o.received_at)<Date.parse(discovery.scan.discovered_at)||!exact.has(key(o.instrument.chain_symbol,o.instrument.expiration_date,o.instrument.type,o.instrument.strike_price))))
   return {status:'NOT_DISCOVERED_EXACT_CONTRACT',checked:0};
 return reviewManualFallback(batch,snapshot,file,ticker,mode,range,now);
}


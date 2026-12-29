// Test-only seam between discovery metadata and existing private Robinhood review.
import {scanIsFresh, stockBarDeadline, acceptOnDemandQuotePack, reviewOnDemandQuote} from './on-demand-option-quote.js';
import {reviewManualFallback,needsOnDemandDiscovery} from './manual-quote-fallback.js';
import {normalizeAskRange,askInRange} from './contract-ask-range.js';
import {isDirectMetadataDiscovery} from './direct-alpaca-metadata.js';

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


// Separate technical test: a real crossing may exercise transport without passing the strategy.
// Do not change setup_qualified, passed, ranks, or any published scanner field.
function technicalReady(batch,snapshot,ticker,now){
 assert(batch?.environment==='isolated_test'&&/^test-[0-9]+$/.test(batch.scan_id||'')&&scanIsFresh(batch,now)&&
   snapshot?.scan_id===batch.scan_id&&snapshot.generated_at===batch.generated_at&&snapshot.market_session==='OPEN','SCAN_NOT_CURRENT');
 const rows=snapshot.candidates?.filter(x=>x.ticker===ticker), stops=batch.trigger_stops?.rows?.filter(x=>x.ticker===ticker);
 const row=rows?.length===1?rows[0]:null, stop=stops?.length===1?stops[0]:null;
 const deadline=stockBarDeadline(batch,row?.bar_end);
 assert(row&&stop&&['TRIGGERED','CONFIRMED'].includes(row.execution_state)&&row.trigger_crossed===true&&row.bar_complete===true&&
   row.qualification_checks?.current_session_data===true&&row.qualification_checks?.direction_confirmed===true&&
   typeof row.setup_qualified==='boolean'&&stop.passed===row.setup_qualified&&['UP','DOWN'].includes(row.direction)&&
   snapshot.option_route==='ALPACA_ON_DEMAND'&&row.option_route==='ALPACA_ON_DEMAND'&&needsOnDemandDiscovery(batch,snapshot,row)&&
   row.chain_status==='NOT_SCANNED'&&Number.isFinite(Number(row.price))&&Number(row.price)>0&&
   stop.published===0&&stop.screened===0&&deadline!==null&&now<=deadline,'TECHNICAL_TRIGGER_NOT_READY');
 return {row,deadline};
}
const TECHNICAL='technical_transfer_only';

function buildHandoff(batch,snapshot,discovery,ticker,mode,now,purpose){
 const technical=purpose===TECHNICAL;
 const {row,deadline}=(technical?technicalReady:ready)(batch,snapshot,ticker,now);
 assert(['today','week'].includes(mode),'INVALID_EXPIRATION_FILTER');
 const legacy=discovery?.format===(technical?'alpaca-technical-discovery-v1':'alpaca-discovery-only-v1')&&discovery.source==='alpaca_indicative';
 const direct=!technical&&isDirectMetadataDiscovery(discovery)&&discovery.format==='alpaca-direct-contract-discovery-v1'&&discovery.source==='alpaca_contracts';
 assert((legacy||direct)&&
   discovery.research_only===true&&discovery.quote_verification==='robinhood_on_demand_required'&&
   Array.isArray(discovery.contracts)&&discovery.contracts.length<=20,'INVALID_DISCOVERY');
 const origin=discovery.scan;
 const observed=Date.parse(origin?.discovered_at), at=Date.parse(batch.generated_at);
 assert((technical?origin?.purpose===TECHNICAL:origin?.purpose===undefined)&&origin?.scan_id===batch.scan_id&&origin.revision===batch.scan_revision&&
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
    ticker,mode,bar_end:row.bar_end,deadline,complete:discovery.complete===true,offers,...(technical?{purpose:TECHNICAL,strict_capture_ready:false,ranking_effect:'NONE',eligibility_effect:'NONE'}:{})});
}

export function buildDiscoveryHandoff(batch,snapshot,discovery,ticker,mode,now=Date.now()){
 return buildHandoff(batch,snapshot,discovery,ticker,mode,now,'strict');
}
export function buildTechnicalHandoff(batch,snapshot,discovery,ticker,mode,now=Date.now()){
 return buildHandoff(batch,snapshot,discovery,ticker,mode,now,TECHNICAL);
}
export function technicalQuoteRequest(batch,snapshot,discovery,ticker,mode,occ,now=Date.now()){
 const h=buildTechnicalHandoff(batch,snapshot,discovery,ticker,mode,now);
 const option=h.offers.find(x=>x.occ_symbol===occ);
 assert(option,'SELECT_EXACT_DISCOVERED_CONTRACT');
 return {format:'on-demand-exact-candidate-v1',source:'isolated_test',purpose:TECHNICAL,scan_id:h.scan_id,scan_revision:h.scan_revision,
   generated_at:h.generated_at,candidates:[{ticker,options:[{contract_id:option.occ_symbol,expiry:option.expiry,side:option.side,strike:option.strike}]}]};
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


const technicalResult=(status,details={})=>({status,ranking_effect:'NONE',eligibility_effect:'NONE',strict_capture_ready:false,...details});
export function reviewTechnicalHandoff(batch,snapshot,discovery,file,ticker,mode,request,requestAt,range,now=Date.now()){
 let offer,p;
 try{offer=buildTechnicalHandoff(batch,snapshot,discovery,ticker,mode,now);}
 catch(e){return technicalResult(e.message,{checked:0});}
 if(!offer.offers.length)return technicalResult(offer.complete?'NO_DISCOVERED_MATCH':'DISCOVERY_COVERAGE_INCOMPLETE',{checked:0});
 const option=offer.offers.find(x=>x.occ_symbol===request?.candidates?.[0]?.options?.[0]?.contract_id);
 if(!option||!Number.isFinite(requestAt)||requestAt<Date.parse(discovery.scan.discovered_at)||requestAt>now||requestAt>offer.deadline)
   return technicalResult('TECHNICAL_EXACT_REQUEST_REQUIRED',{checked:0});
 const expected=technicalQuoteRequest(batch,snapshot,discovery,ticker,mode,option.occ_symbol,now);
 if(JSON.stringify(request)!==JSON.stringify(expected))return technicalResult('TECHNICAL_EXACT_REQUEST_MISMATCH',{checked:0});
 try{p=acceptOnDemandQuotePack(file);}catch{return technicalResult('INVALID_FILE',{checked:0});}
 if(p.observations.length!==1)return technicalResult('INVALID_FILE',{checked:0});
 const o=p.observations[0], i=o.instrument, received=Date.parse(o.received_at);
 if(o.scan_id!==offer.scan_id||key(i.chain_symbol,i.expiration_date,i.type,i.strike_price)!==key(ticker,option.expiry,option.side,option.strike)||
   !Number.isFinite(received)||received<requestAt||received>now)return technicalResult('NOT_DISCOVERED_EXACT_CONTRACT',{checked:0});
 const askRange=normalizeAskRange(range);
 if(!askRange)return technicalResult('INVALID_RANGE',{checked:0});
 const synthetic={...batch,candidates:[{ticker,options:[{expiry:option.expiry,side:option.side,strike:option.strike,setup_context:{bar_end:offer.bar_end}}]}]};
 const review=reviewOnDemandQuote(synthetic,key(ticker,option.expiry,option.side,option.strike),p,now);
 if(review.status!=='FRESH_QUOTE_MATCHED')return technicalResult('TECHNICAL_QUOTE_NOT_VERIFIED',{checked:0,reasons:review.reasons??[]});
 return technicalResult('TECHNICAL_QUOTE_MATCHED',{checked:1,priceMatches:askInRange(review.quote.ask,askRange)?1:0});
}

// Test-only: rank a single ticker's fully observed discovered pool using the
// existing private-quote gate. No provider I/O, alerts, order, or trade output.
import {buildDiscoveryHandoff} from './alpaca-discovery-handoff.js';
import {acceptOnDemandQuotePack} from './on-demand-option-quote.js';
import {candidateQuotes} from './candidate-quotes.js';
import {bestVerifiedContract} from './private-contract-rank.js';
import {normalizeAskRange,askInRange} from './contract-ask-range.js';

const key=(expiry,side,strike)=>[expiry,side,Number(strike)].join(':');
const no=(status,extra={})=>({status,researchLeader:null,eligibility_effect:'NONE',...extra});
const day=str=>Date.parse(str+'T00:00:00Z');
export function reviewDiscoveredPool(batch,snapshot,discovery,brokerFile,ticker,mode,askRange,now=Date.now()){
 let handoff;
 try{handoff=buildDiscoveryHandoff(batch,snapshot,discovery,ticker,mode,now);}catch(e){return no(e.message);}
 const range=normalizeAskRange(askRange);
 if(!range)return no('INVALID_RANGE');
 // Ranking needs the entire declared cohort, including contracts removed by range checks.
 if(!handoff.complete||discovery.identified!==discovery.contracts.length||
    handoff.offers.length!==discovery.contracts.length)return no('DISCOVERY_INCOMPLETE');
 if(!handoff.offers.length)return no('NO_DISCOVERED_MATCH');
 let observations;
 try{({observations}=acceptOnDemandQuotePack(brokerFile));}catch{return no('INVALID_FILE');}
 const required=new Map(handoff.offers.map(o=>[key(o.expiry,o.side,o.strike),o]));
 const got=new Map(),instrumentIds=new Set(), discovered=Date.parse(discovery.scan.discovered_at);
 for(const observation of observations){
  const i=observation.instrument,q=observation.quote, k=key(i.expiration_date,i.type,i.strike_price);
  // One broker instrument must not supply evidence for two distinct contracts.
  const brokerId=typeof i.id==='string'?i.id.toLowerCase():null;
  if(!brokerId||instrumentIds.has(brokerId)||i.chain_symbol!==ticker||observation.scan_id!==batch.scan_id||!required.has(k)||got.has(k)||
       !q||Date.parse(observation.received_at)<discovered||Date.parse(q.updated_at)<Date.parse(batch.generated_at))
   return no('QUOTE_MISMATCH');
  instrumentIds.add(brokerId);
  got.set(k,observation);
 }
 if(got.size!==required.size)return no('QUOTE_COVERAGE_INCOMPLETE',{observed:got.size,needed:required.size});
 const stock=snapshot.candidates.find(x=>x.ticker===ticker);
 const today=day(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now)));
 const options=handoff.offers.map(({occ_symbol,ticker:_,expiry,side,strike})=>{
   const volume=got.get(key(expiry,side,strike)).quote.volume;
   return {contract_id:occ_symbol,expiry,side,strike,setup_context:{scan_id:batch.scan_id,bar_end:stock.bar_end,
     execution_state:stock.execution_state,setup_qualified:stock.setup_qualified,direction:stock.direction,
     qualification_checks:stock.qualification_checks,qualification_reasons:stock.qualification_reasons,
     side,dte:(day(expiry)-today)/86400000,near_atm:true,volume:volume==null||volume===''?null:Number(volume)}};
 });
 const synthetic={...batch,candidates:[{ticker,options}]};
 const rows=candidateQuotes(synthetic,observations,now);
 for(let ix=0;ix<rows.length;ix++){
  const q=rows[ix];
  if(!Number.isFinite(q.age_seconds)||q.age_seconds<0||q.age_seconds>60||
       q.reasons?.some(x=>x!=='WIDE_SPREAD')||!(q.bid_size>0&&q.ask_size>0)||
       !Number.isFinite(q.theta)||q.delta_check==='UNAVAILABLE'||
       !Number.isFinite(options[ix].setup_context.volume)||options[ix].setup_context.volume<0)
   return no('QUOTE_COVERAGE_INCOMPLETE',{observed:got.size,needed:required.size});
 }
 const best=bestVerifiedContract(synthetic,rows.filter(q=>askInRange(q.ask,range)),now);
 if(!best)return no('NO_CONTRACT_PASSED');
 return {...no('RESEARCH_LEADER'),researchLeader:{occ_symbol:best.contract,ask:best.ask,
   bid:best.bid,observed_at:best.observed_at},strict_capture_ready:false};
}

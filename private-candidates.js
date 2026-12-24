import {ISOLATED_QA_UNCAPPED,isolatedQaAskRange,askInRange} from './contract-ask-range.js?v=20261209-uncapped-qa';
// Private, read-only candidate projection and exact provider metadata matching.
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const num=v=>typeof v==='number'||typeof v==='string'&&v.trim()!==''?Number(v):NaN;
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
export function contractRequest(body){
 if(!Array.isArray(body?.contracts)||!body.contracts.length||body.contracts.length>20)throw Error('Supply 1–20 exact contracts');
 const rows=body.contracts.map(c=>{
  if(!/^[A-Z][A-Z0-9.-]{0,9}$/.test(c.ticker||'')||!date(c.expiry)||!['call','put'].includes(c.side)||!Number.isFinite(num(c.strike))||num(c.strike)<=0||num(c.strike)>1000000)throw Error('Invalid contract identity');
  return {ticker:c.ticker,expiry:c.expiry,side:c.side,strike:num(c.strike)};
 });
 const keys=rows.map(c=>JSON.stringify(c));if(new Set(keys).size!==keys.length)throw Error('Duplicate contract identity');return rows;
}
export function projectCandidates(snapshot,{environment='production',source='main / market-dashboard.json',includeStopReasons=false}={}){
 if(!Array.isArray(snapshot?.candidates)||!Number.isFinite(Date.parse(snapshot.generated_at)))throw Error('Scanner snapshot is invalid');
 const qa=environment==='isolated_test'?ISOLATED_QA_UNCAPPED:null;
 const selected=[],seen=new Set(),groups=[],stops=[];
 const collect=environment==='isolated_test'&&includeStopReasons===true;let total=0,priceQualifying=0,eligible=0;
 for(const c of snapshot.candidates){
  const screened=[];
  const trigger=collect&&['TRIGGERED','CONFIRMED'].includes(c.execution_state)&&/^[A-Z0-9.-]{1,12}$/.test(c.ticker);
  const rejected={};
  const miss=reason=>{if(trigger)rejected[reason]=(rejected[reason]||0)+1;};
  for(const o of [...(c.options||[]),...Object.values(c.expiry_groups||{}).flatMap(g=>g?.options||[])]){
   let identity;try{identity=contractRequest({contracts:[{...o,ticker:c.ticker}]})[0];}catch{miss('IDENTITY');continue;}
   const key=JSON.stringify(identity);if(seen.has(key))continue;seen.add(key);total++;
   const ask=num(o.ask);if(!(qa?askInRange(ask,qa):ask>0&&ask<=.30)){miss('ASK');continue;}priceQualifying++;
   // Reuse published research screens; never turn absent evidence into a pass.
   if(['UP','DOWN'].includes(c.direction)&&o.side!==(c.direction==='UP'?'call':'put')){miss('SIDE');continue;}
   if(!Number.isInteger(o.dte)||o.dte<0||o.dte>14){miss('EXPIRY');continue;}
   if(o.quote_valid!==true||o.near_atm!==true){miss('BOOK_OR_STRIKE');continue;}
   if(!(num(o.volume)>=20)){miss('VOLUME');continue;}
   if(o.usable_spread!==true){miss('SPREAD');continue;}
   // A missing public Greek may be verified privately; an observed out-of-range delta cannot.
   const pendingDelta=o.delta_ok!==true&&o.greeks_verified===false&&num(o.delta)===0;
   if(o.delta_ok!==true&&!pendingDelta){miss('DELTA');continue;}
   eligible++;screened.push({identity,option:o,ask,stock:c});
  }
  // Spend the two verification slots on contracts aligned with the stock move first.
  const aligned=item=>item.stock.direction===(item.option.side==='call'?'UP':'DOWN')?1:0;
  screened.sort((a,b)=>aligned(b)-aligned(a)||(Number.isFinite(num(b.option.contract_score))?num(b.option.contract_score):-Infinity)-(Number.isFinite(num(a.option.contract_score))?num(a.option.contract_score):-Infinity));
  if(screened.length)groups.push(screened);
  if(trigger)stops.push({ticker:c.ticker,passed:c.setup_qualified===true,screened:screened.length,rejected,
   // Display timing only. Discovery still validates the pinned full stock row.
   ...(c.setup_qualified===true && c.bar_complete===true && typeof c.bar_end==='string' &&
       /^test-[0-9]+$/.test(snapshot.scan_id) && snapshot.option_route==='ALPACA_ON_DEMAND' &&
       c.option_route===snapshot.option_route && c.chain_attempted===false && c.chain_status==='NOT_SCANNED' &&
       c.chain_stop_reason==='DEFERRED_TO_ALPACA_ON_DEMAND' && Array.isArray(c.options) && !c.options.length &&
       !screened.length ? {discovery_bar_end:c.bar_end}:{}),
   ...(environment==='isolated_test' && c.trigger_crossed===true && c.bar_complete===true && typeof c.bar_end==='string' &&
       c.qualification_checks?.current_session_data===true && c.qualification_checks?.direction_confirmed===true &&
       ['UP','DOWN'].includes(c.direction) && typeof c.setup_qualified==='boolean' &&
       /^test-[0-9]+$/.test(snapshot.scan_id) && snapshot.option_route==='ALPACA_ON_DEMAND' &&
       c.option_route===snapshot.option_route && c.chain_attempted===false && c.chain_status==='NOT_SCANNED' &&
       c.chain_stop_reason==='DEFERRED_TO_ALPACA_ON_DEMAND' && Array.isArray(c.options) && !c.options.length &&
       !screened.length ? {technical_bar_end:c.bar_end}:{}),
   stock_reasons:(Array.isArray(c.qualification_reasons)?c.qualification_reasons:[]).filter(v=>typeof v==='string').slice(0,4).map(v=>v.slice(0,110))});
 }
 // Prefer a confirmed stock setup within the bounded verification cohort.
 const priority=group=>group[0].stock.setup_qualified===true?(['TRIGGERED','CONFIRMED'].includes(group[0].stock.execution_state)?2:1):0;
 groups.sort((a,b)=>priority(b)-priority(a));
 const setup_rejection_counts={};
 for(const group of groups){const stock=group[0].stock;for(const reason of stock.qualification_reasons||[])if(typeof reason==='string')setup_rejection_counts[reason]=(setup_rejection_counts[reason]||0)+1;}
 const perTicker=new Map();
 for(const group of groups)for(const {identity,option,ask,stock} of group){
  if(selected.length>=20)break;
  if((perTicker.get(identity.ticker)||0)>=2)continue;
  perTicker.set(identity.ticker,(perTicker.get(identity.ticker)||0)+1);
  selected.push({ticker:identity.ticker,options:[{contract_id:option.contract_id||`${identity.ticker} ${identity.strike} ${identity.side} ${identity.expiry}`,...identity,scanner_ask:ask,setup_context:{scan_id:snapshot.scan_id??null,bar_end:stock.bar_end??null,...(environment==='isolated_test'?{bar_complete:stock.bar_complete===true}:{}),execution_state:stock.execution_state??null,setup_qualified:stock.setup_qualified===true,qualification_checks:Object.fromEntries(['current_session_data','direction_confirmed','momentum_confirmed','acceleration_confirmed','catalyst_confirmed'].map(k=>[k,stock.qualification_checks?.[k]===true])),qualification_reasons:(stock.qualification_reasons||[]).filter(v=>typeof v==='string').slice(0,5),direction:stock.direction??null,side:option.side,dte:option.dte,near_atm:option.near_atm===true,volume:num(option.volume)}}]});
 }
 const coverage=snapshot.coverage?.chain_status_counts;
 const coverageKeys=['SUCCESS','EMPTY_UNVERIFIED','SOURCE_FAILURE'];
 const sameDayCoverage=environment==='isolated_test'&&coverageKeys.some(key=>Object.hasOwn(coverage??{},key))
  ? Object.fromEntries(coverageKeys.map(key=>[key,coverage[key]??0]))
  : null;
 const trigger_stops=collect?{total:stops.length,rows:stops.slice(0,150).map(row=>({...row,published:perTicker.get(row.ticker)||0}))}:null;
 return {...(trigger_stops?{trigger_stops}:{}),format:'candidate-identities-v1',selection_policy:'private-delta-handoff-v2',environment,source,generated_at:snapshot.generated_at,scan_id:snapshot.scan_id??null,market_session:snapshot.market_session??null,...(qa?{qa_ask_range:qa}:{}),candidates:selected,...(sameDayCoverage?{same_day_chain_coverage:sameDayCoverage}:{}),setup_rejection_counts,scanned_contracts:total,price_qualifying_contracts:priceQualifying,research_rejected_contracts:priceQualifying-eligible,total_contracts:eligible,qualifying_contracts:eligible,included_contracts:selected.length,omitted_contracts:eligible-selected.length,max_per_ticker:2,selection:`Research ask ${qa?"any finite positive ask (isolated QA only)":"> $0 and <= $0.30"}; published quote, volume >=20, near-ATM and usable-spread checks required; missing public delta awaits private verification; DTE 0–14. At most 2 per ticker, using scanner ticker order and published contract scores. Live quote and trading eligibility remain separate.`,ranking_effect:'NONE'};
}

export function validateBatch(s){
 if(s?.format!=='candidate-identities-v1'||!['private-delta-handoff-v2','published-research-screens-v1'].includes(s.selection_policy)||s.max_per_ticker!==2||!Number.isFinite(Date.parse(s.generated_at))||!Array.isArray(s.candidates)||s.candidates.length>20)throw Error('Invalid candidate batch');
 const qa=isolatedQaAskRange(s);
 if(Object.hasOwn(s,'qa_ask_range')&&!qa)throw Error('Invalid isolated QA ask range');
 const contracts=[],counts=new Map();
 for(const c of s.candidates){if(!Array.isArray(c.options)||c.options.length!==1||!((qa?askInRange(num(c.options[0].scanner_ask),qa):num(c.options[0].scanner_ask)>0&&num(c.options[0].scanner_ask)<=.30)))throw Error('Invalid batch selection');counts.set(c.ticker,(counts.get(c.ticker)||0)+1);if(counts.get(c.ticker)>2)throw Error('Invalid ticker batch limit');contracts.push({...c.options[0],ticker:c.ticker});}
 if(contracts.length)contractRequest({contracts});
 if(s.included_contracts!==contracts.length||!Number.isInteger(s.total_contracts)||s.total_contracts<contracts.length||s.omitted_contracts!==s.total_contracts-contracts.length||s.qualifying_contracts!==s.total_contracts)throw Error('Invalid batch coverage');
 return s;
}
// Used by the isolated quote panel. Never replace its loaded cohort on a
// mixed publication or accept a rollback after seeing a newer scan in this tab.
export function isolatedBatchLoader(read){
 let latest=null;
 const identity=(x,now)=>{
  const stamp=Date.parse(x?.generated_at);
  if(typeof x?.scan_id!=='string'||!/^test-[A-Za-z0-9_-]+$/.test(x.scan_id)||!Number.isFinite(stamp)||stamp>now||x.market_session!=='OPEN')return null;
  return {id:x.scan_id,stamp};
 };
 const same=(a,b)=>!!a&&!!b&&a.id===b.id&&a.stamp===b.stamp;
 function observe(seen){
  if(seen&&(!latest||seen.stamp>latest.stamp))latest=seen;
 }
 return async function load(previous){
  observe(identity(previous,Date.now()));
  for(let attempt=0;attempt<2;attempt++){
   const probes=await Promise.allSettled([read('/data/scan-health.json'),read('/data/candidate-quote-batch.json')]);
   const now=Date.now(),health=probes[0].status==='fulfilled'?probes[0].value:null;
   let batch=null;
   try{
    if(probes[1].status==='fulfilled'&&probes[1].value.environment==='isolated_test')batch=validateBatch(probes[1].value);
   }catch{/* malformed batch never advances the watermark */}
   const h=identity(health,now),b=identity(batch,now);
   observe(h);observe(b);
   if(same(h,b)&&same(b,latest))return batch;
  }
  throw Error('Test scan and quote batch do not match the latest published scan. Retry shortly; the loaded batch and observations were not replaced.');
 };
}
export const validIsolatedRevision=value=>typeof value==='string'&&/^(?:[a-f0-9]{40}|sha256:[a-f0-9]{64})$/.test(value);
// A single preview response ties both artifacts to the same immutable revision.
export function isolatedPacketLoader(read, currentTime=Date.now){
 let latest=null;
 const key=x=>{
  const at=Date.parse(x?.generated_at);
  return /^test-[A-Za-z0-9_-]+$/.test(x?.scan_id||'')&&x.market_session==='OPEN'&&Number.isFinite(at)&&at<=currentTime()
   ? {id:x.scan_id,at}:null;
 };
 return async function load(previous){
  const prior=key(previous);
  if(prior&&(!latest||prior.at>latest.at))latest=prior;
  let reason='unavailable';
  for(let attempt=0;attempt<2;attempt++){
   try{
    const packet=await read('/data/isolated-quote-packet.json');
    if(packet?.format!=='isolated-quote-packet-v1'||!validIsolatedRevision(packet.revision))continue;
    const h=packet.health,b=validateBatch(packet.batch),a=key(h),k=key(b);
    if(!a||!k||b.environment!=='isolated_test')continue;
    if(a.id!==k.id||a.at!==k.at||latest&&a.at===latest.at&&a.id!==latest.id){reason='mismatch';continue;}
    if(latest&&a.at<latest.at){reason='stale';continue;}
    const open=Date.parse(h.session_open_at),close=Date.parse(h.session_close_at);
    if(!Number.isFinite(open)||!Number.isFinite(close)||!(open<=a.at&&a.at<close))continue;
    latest=a;
    return {...b,scan_revision:packet.revision,session_open_at:h.session_open_at,session_close_at:h.session_close_at};
   }catch(error){
    if(error?.code==='ISOLATED_SCAN_STALE')reason='stale';
    // Never fall back to two independently fetched branches.
   }
  }
  const message={
   stale:'No fresh test scan is available for quote review. Load the next completed test scan.',
   mismatch:'Test scan and quote batch do not match the latest published scan. Retry shortly.',
   unavailable:'Could not load the test scan and quote batch. Retry shortly.',
  }[reason];
  throw Error(message+' The loaded batch and observations were not replaced.');
 };
}
export async function readSnapshot(response,limit=65536,validate=validateBatch){
 if(!response.ok)throw Error('Current scanner snapshot is unavailable');
 if(Number(response.headers.get('Content-Length'))>limit)throw Error('Scanner snapshot exceeds private loader limit');
 const reader=response.body.getReader(),decoder=new TextDecoder();let size=0,text='';
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw Error('Scanner snapshot exceeds private loader limit');text+=decoder.decode(value,{stream:true});}text+=decoder.decode();return validate(JSON.parse(text));}finally{await reader.cancel().catch(()=>{});}
}
export async function resolveContracts(contracts,call){
 const chains=new Map(),results=[],identities=new Map();
 for(const c of contracts){
  if(!chains.has(c.ticker)){
   const data=await call('get_option_chains',{underlying_symbol:c.ticker});
   if(data.chains===null)data.chains=[];
   if(!Array.isArray(data.chains)||data.chains.length>8||data.chains.some(x=>!uuid.test(x?.id)||!Array.isArray(x.expiration_dates)))throw Error('Unsupported option-chain response');
   chains.set(c.ticker,data.chains);
  }
  const eligible=chains.get(c.ticker).filter(x=>x.expiration_dates.includes(c.expiry));
  const matches=new Map();let complete=true;
  for(const chain of eligible){
   let cursor,count=0;const cursors=new Set();
   do{
    const data=await call('get_option_instruments',{chain_id:chain.id,expiration_dates:c.expiry,strike_price:String(c.strike),type:c.side,state:'active',...(cursor?{cursor}:{})});
    if(data.instruments===null)data.instruments=[];
    if(!Array.isArray(data.instruments)||data.instruments.length>100)throw Error('Unsupported contract metadata response');
    for(const i of data.instruments){
     if(i?.chain_id!==chain.id||i.chain_symbol!==c.ticker||i.expiration_date!==c.expiry||i.type!==c.side||num(i.strike_price)!==c.strike||!uuid.test(i.id))throw Error('Provider contract identity mismatch');
     const safe=Object.fromEntries(['id','chain_id','chain_symbol','expiration_date','type','strike_price','trade_value_multiplier','state','tradability','sellout_datetime','underlying_type'].filter(k=>['string','number'].includes(typeof i[k])).map(k=>[k,i[k]]));
     if(matches.has(i.id)&&JSON.stringify(matches.get(i.id))!==JSON.stringify(safe))throw Error('Conflicting contract metadata');matches.set(i.id,safe);
    }
    cursor=data.next??undefined;if(cursor!==undefined&&typeof cursor!=='string')throw Error('Invalid metadata cursor');
    if(cursor&&(cursors.has(cursor)||++count>=5)){complete=false;break;}if(cursor)cursors.add(cursor);
   }while(cursor);
  }
  for(const id of matches.keys()){const identity=JSON.stringify(c);if(identities.has(id)&&identities.get(id)!==identity)throw Error('Contract UUID reused for different identities');identities.set(id,identity);}
  const reason=!complete?'INCOMPLETE_METADATA':matches.size>1?'AMBIGUOUS_CONTRACT':!matches.size?'NO_CONTRACT_MATCH':null;
  results.push({contract:c,status:reason||'EXACT_METADATA_MATCH',instrument:reason?null:[...matches.values()][0]});
 }
 return results;
}

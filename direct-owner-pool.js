// Offline-only server orchestration for a future private, explicitly authorized route.
// No HTTP handler, credentials, network client, persistent storage, or browser asset.
// Runtime must pass an independently authorized, owner-bound invocation and a
// trusted reader that validates BOTH public packets at the same immutable commit.
import {scanIsFresh,stockBarDeadline} from './on-demand-option-quote.js';
import {needsOnDemandDiscovery} from './manual-quote-fallback.js';
import {normalizeAskRange} from './contract-ask-range.js';
import {collectAlpacaIdentities,bindDirectMetadata} from './direct-alpaca-metadata.js';
import {pinPool} from './alpaca-pool-display.js';
import {directResolveRequest,directQuoteRequest,assembleDirectPoolPack} from './direct-pool-bridge.js';

const require=(condition,message)=>{if(!condition)throw Error(message);};
const fields=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const nyDay=now=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
const immutable=o=>{if(o&&typeof o==='object'){Object.values(o).forEach(immutable);Object.freeze(o);}return o;};

function canonicalSelection(input){
 require(fields(input,['format','scan_id','scan_revision','generated_at','ticker','mode','range'])&&
  input.format==='isolated-direct-owner-pool-v1'&&/^test-[0-9]+$/.test(input.scan_id||'')&&
  /^sha256:[a-f0-9]{64}$/.test(input.scan_revision||'')&&typeof input.generated_at==='string'&&
  Number.isFinite(Date.parse(input.generated_at))&&/^[A-Z][A-Z0-9.-]{0,9}$/.test(input.ticker||'')&&
  ['today','week'].includes(input.mode)&&fields(input.range,['ask_min','ask_max']),'INVALID_SELECTION');
 const range=normalizeAskRange(input.range);
 require(range,'INVALID_SELECTION');
 return immutable({...input,range});
}

// The caller never supplies contract IDs, provider UUIDs, URLs, stock prices,
// direction, expiry dates or quote clocks. Only server-read data authorizes these.
function verifySelection(selection,publications,now){
 const {batch,stock,sourceCommit,build}=publications??{};
 require(Number.isFinite(now)&&batch?.environment==='isolated_test'&&scanIsFresh(batch,now)&&
  batch.scan_id===selection.scan_id&&batch.scan_revision===selection.scan_revision&&
  batch.generated_at===selection.generated_at&&stock?.scan_id===batch.scan_id&&
  stock.generated_at===batch.generated_at&&stock.market_session==='OPEN'&&
  stock.option_route==='ALPACA_ON_DEMAND'&&/^[a-f0-9]{40}$/.test(sourceCommit||'')&&
  /^[a-f0-9]{40}$/.test(build||''),'SCAN_NOT_CURRENT');
 const rows=stock.candidates?.filter(x=>x.ticker===selection.ticker);
 const row=rows?.length===1?rows[0]:null;
 const stops=batch.trigger_stops?.rows?.filter(x=>x.ticker===selection.ticker),stop=stops?.length===1?stops[0]:null;
 const deadline=stockBarDeadline(batch,row?.bar_end),checks=row?.qualification_checks;
 require(row&&row.trigger_crossed===true&&row.setup_qualified===true&&row.bar_complete===true&&
  ['TRIGGERED','CONFIRMED'].includes(row.execution_state)&&['UP','DOWN'].includes(row.direction)&&
  Number.isFinite(Number(row.price))&&Number(row.price)>0&&row.option_route==='ALPACA_ON_DEMAND'&&
  needsOnDemandDiscovery(batch,stock,row)&&row.chain_status==='NOT_SCANNED'&&
  checks?.current_session_data===true&&checks.direction_confirmed===true&&checks.catalyst_confirmed===true&&
  (checks.momentum_confirmed===true||checks.acceleration_confirmed===true)&&
  Array.isArray(row.qualification_reasons)&&row.qualification_reasons.length===0&&
  stop?.passed===true&&stop.published===0&&stop.screened===0&&deadline!==null&&now<=deadline,'STOCK_NOT_READY');
 return {batch,stock,row,sourceCommit,build,deadline};
}

// Single request: server-owned complete discovery -> exact resolution -> exact
// quote set. Nothing is written anywhere. Do not expose this through a route
// until written provider scope, immutable publication reader, and owner auth
// are implemented and reviewed. All injected operations are offline in tests.
export async function prepareDirectOwnerPool(input,env){
 if(env?.isolatedTest!==true||env?.enabled!==true||env?.providerPermission!==true||
    ['verifyOwner','readCurrent','now','readPage','resolve','quote'].some(k=>typeof env[k]!=='function'))
  return {status:'DIRECT_ROUTE_DISABLED'};
 try{
  if(await env.verifyOwner()!==true)return {status:'OWNER_REQUIRED'};
 }catch{return {status:'OWNER_REQUIRED'};}
 let selection,initial;
 try{selection=canonicalSelection(input);}
 catch{return {status:'INVALID_SELECTION'};}
 try{
  initial=immutable(structuredClone(verifySelection(selection,await env.readCurrent(),env.now())));
  const stillCurrent=async()=>{
   const c=verifySelection(selection,await env.readCurrent(),env.now());
   require(c.sourceCommit===initial.sourceCommit&&c.build===initial.build&&c.deadline===initial.deadline&&
    c.row.bar_end===initial.row.bar_end&&c.row.direction===initial.row.direction&&
    c.row.price===initial.row.price,'SELECTION_CHANGED');
  };
  const alive=()=>env.now()<=initial.deadline&&env.now()>=Date.parse(initial.row.bar_end);
  const identity=immutable({ticker:selection.ticker,direction:initial.row.direction,price:initial.row.price,
   marketDate:nyDay(env.now()),mode:selection.mode});
  const discovery=await collectAlpacaIdentities(identity,{enabled:true,current:s=>s===identity&&alive(),
   readPage:async query=>{await stillCurrent();const page=await env.readPage(query);await stillCurrent();return page;}});
  if(discovery.status!=='DISCOVERY_COMPLETE')return {status:'DISCOVERY_INCOMPLETE'};
  if(!discovery.contracts.length)return {status:'NO_DISCOVERED_CONTRACT'};
  await stillCurrent();
  const pinnedDiscovery=bindDirectMetadata(discovery,{batch:initial.batch,stock:initial.stock,row:initial.row,
   sourceCommit:initial.sourceCommit,ticker:selection.ticker,mode:selection.mode,receivedAt:env.now()});
  const pin=immutable(pinPool({batch:initial.batch,stock:initial.stock,discovery:pinnedDiscovery,
   symbol:selection.ticker,mode:selection.mode,range:selection.range,build:initial.build},env.now()));
  // No caller-visible resolution endpoint or arbitrary instrument-ID request.
  await stillCurrent();
  const resolution=immutable(structuredClone(await env.resolve(directResolveRequest(pin,env.now()))));
  await stillCurrent();
  const quotes=await env.quote(directQuoteRequest(pin,resolution,env.now()));
  await stillCurrent();
  const now=env.now(),pack=assembleDirectPoolPack(pin,resolution,quotes,now);
  return {status:'POOL_READY_FOR_CLIENT_REVIEW',selection,discovery:pinnedDiscovery,
   requested_at:pin.manifest.requested_at,pack};
 }catch{return {status:'DIRECT_POOL_UNAVAILABLE'};}
}

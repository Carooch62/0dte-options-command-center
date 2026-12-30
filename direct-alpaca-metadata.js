// Exact Alpaca Trading API contract identities only; no indicative quotes/Greeks.
// The caller must pin a current eligible stock and provide an authorized private
// page reader. No provider network, secrets, file transfer, or deployment here.
const tokenPattern=/^[A-Za-z0-9_\-+/=]{1,4096}$/;
const isoDay=x=>/^\d{4}-\d{2}-\d{2}$/.test(x||'')&&Number.isFinite(Date.parse(x))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const num=x=>typeof x==='number'||typeof x==='string'&&x.trim()!==''?Number(x):NaN;
const day=(x,n)=>new Date(Date.parse(x+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const require=(x,m)=>{if(!x)throw Error(m);};
export function identityQuery({ticker,direction,price,marketDate,mode}){
 require(/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker||'')&&['UP','DOWN'].includes(direction)&&Number.isFinite(num(price))&&num(price)>0&&isoDay(marketDate)&&['today','week'].includes(mode),'INVALID_STOCK_SELECTION');
 return {underlying_symbols:ticker,root_symbol:ticker,status:'active',style:'american',type:direction==='UP'?'call':'put',
  show_deliverables:'true',expiration_date_gte:day(marketDate,mode==='today'?0:1),
  expiration_date_lte:day(marketDate,mode==='today'?0:7),strike_price_gte:(num(price)*.97).toFixed(6),
  strike_price_lte:(num(price)*1.03).toFixed(6),limit:'100'};
}
function identity(c,q){
 const strike=num(c?.strike_price),exp=c?.expiration_date,ticker=q.underlying_symbols,side=q.type;
 require(typeof c?.id==='string'&&c.id.length>0&&c.underlying_symbol===ticker&&c.root_symbol===ticker&&c.type===side&&
  c.status==='active'&&c.style==='american'&&isoDay(exp)&&exp>=q.expiration_date_gte&&exp<=q.expiration_date_lte&&
  Number.isFinite(strike)&&strike>0&&strike>=num(q.strike_price_gte)-1e-9&&strike<=num(q.strike_price_lte)+1e-9&&
  Number.isSafeInteger(Math.round(strike*1000))&&Math.abs(strike*1000-Math.round(strike*1000))<1e-6,'METADATA_IDENTITY_INVALID');
 const occ=ticker+exp.slice(2).replaceAll('-','')+(side==='call'?'C':'P')+String(Math.round(strike*1000)).padStart(8,'0');
 require(c.symbol===occ&&typeof c.tradable==='boolean'&&Number.isFinite(num(c.size))&&Number.isFinite(num(c.multiplier))&&
  typeof c.underlying_asset_id==='string'&&c.underlying_asset_id&&Array.isArray(c.deliverables),'METADATA_INCOMPLETE');
 // Deliberately exclude adjusted/nonstandard contracts instead of assuming 100 shares.
 if(c.tradable!==true||num(c.size)!==100||num(c.multiplier)!==100||c.deliverables.length!==1)return null;
 const d=c.deliverables[0];
 require(d&&['equity','cash'].includes(d.type)&&typeof d.symbol==='string'&&typeof d.delayed_settlement==='boolean','DELIVERABLE_INCOMPLETE');
 if(d.type==='cash'||d.delayed_settlement)return null;
 require(typeof d.asset_id==='string'&&Number.isFinite(num(d.amount))&&Number.isFinite(num(d.allocation_percentage)),'DELIVERABLE_INCOMPLETE');
 if(d.symbol!==ticker||d.asset_id!==c.underlying_asset_id||num(d.amount)!==100||num(d.allocation_percentage)!==100)return null;
 return {occ_symbol:occ,ticker,expiry:exp,side,strike};
}
export async function collectAlpacaIdentities(selection,env){
 if(env?.enabled!==true||typeof env.readPage!=='function'||typeof env.current!=='function')return {status:'DIRECT_DISCOVERY_DISABLED'};
 const q=identityQuery(selection),seen=new Map(),providerIds=new Map(),cursors=new Set();let pageToken=null;
 try{
  for(let page=0;page<10;page++){
   require(env.current(selection)===true,'SELECTION_CHANGED');
   const result=await env.readPage({...q,...(pageToken?{page_token:pageToken}:{})});
   require(env.current(selection)===true&&Array.isArray(result?.option_contracts)&&result.option_contracts.length<=100&&Object.hasOwn(result,'next_page_token'),'METADATA_INCOMPLETE');
   for(const c of result.option_contracts){
    const o=identity(c,q);
    // Detect conflicting records across pages, even for non-standard contracts.
    const signature=JSON.stringify([c.symbol,c.underlying_symbol,c.root_symbol,c.expiration_date,c.strike_price,c.type,c.status,c.style,c.tradable,c.size,c.multiplier,c.underlying_asset_id,c.deliverables]);
    if(providerIds.has(c.id))require(providerIds.get(c.id)===signature,'CONFLICTING_METADATA');
    else providerIds.set(c.id,signature);
    if(o){if(seen.has(o.occ_symbol))require(seen.get(o.occ_symbol).id===c.id,'DUPLICATE_IDENTITY');seen.set(o.occ_symbol,{id:c.id,o});}
    if(seen.size>20)return {status:'DISCOVERY_INCOMPLETE',reason:'COMPLETE_POOL_EXCEEDS_BOUND',identified:seen.size};
   }
   pageToken=result.next_page_token;
   if(pageToken===null)return {status:'DISCOVERY_COMPLETE',source:'alpaca_contracts',complete:true,identified:seen.size,contracts:[...seen.values()].map(x=>x.o)};
   require(typeof pageToken==='string'&&tokenPattern.test(pageToken)&&!cursors.has(pageToken),'INVALID_PAGINATION');cursors.add(pageToken);
  }
 }catch{return {status:'DISCOVERY_INCOMPLETE',reason:'METADATA_OR_CLOCK_UNVERIFIED'};}
 return {status:'DISCOVERY_INCOMPLETE',reason:'PAGINATION_LIMIT'};
}

// Bind a projected pool to the original immutable scan. This marker is local
// to this module instance: imported JSON cannot impersonate a direct result.
const directPacks=new WeakSet();
export const isDirectMetadataDiscovery=value=>!!value&&directPacks.has(value);
export function bindDirectMetadata(result,context){
 const {batch,stock,row,sourceCommit,ticker,mode,receivedAt}=context;
 require(result?.status==='DISCOVERY_COMPLETE'&&result.source==='alpaca_contracts'&&result.complete===true&&
  Array.isArray(result.contracts)&&result.identified===result.contracts.length&&result.contracts.length<=20,'DISCOVERY_INCOMPLETE');
 require(batch?.environment==='isolated_test'&&batch.market_session==='OPEN'&&stock?.market_session==='OPEN'&&batch.scan_id===stock.scan_id&&batch.generated_at===stock.generated_at&&
  row?.ticker===ticker&&row.setup_qualified===true&&row.bar_complete===true&&['TRIGGERED','CONFIRMED'].includes(row.execution_state)&&
  ['today','week'].includes(mode)&&/^sha256:[a-f0-9]{64}$/.test(batch.scan_revision||'')&&/^[a-f0-9]{40}$/.test(sourceCommit||''),'PIN_CONTEXT_INVALID');
 const generated=Date.parse(batch.generated_at),bar=Date.parse(row.bar_end),close=Date.parse(batch.session_close_at);
 require(Number.isFinite(generated)&&Number.isFinite(bar)&&Number.isFinite(close)&&
  receivedAt>=generated&&receivedAt>=bar&&receivedAt<=Math.min(generated+480000,bar+480000,close-1),'DISCOVERY_EXPIRED');
 const pack=Object.freeze({format:'alpaca-direct-contract-discovery-v1',source:'alpaca_contracts',research_only:true,
  quote_verification:'robinhood_on_demand_required',complete:true,identified:result.identified,
  contracts:Object.freeze(result.contracts.map(o=>Object.freeze({...o}))),
  scan:Object.freeze({scan_id:batch.scan_id,revision:batch.scan_revision,source_commit:sourceCommit,generated_at:batch.generated_at,
    bar_end:row.bar_end,ticker,mode,discovered_at:new Date(receivedAt).toISOString()})});
 directPacks.add(pack);return pack;
}

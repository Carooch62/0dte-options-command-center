// Isolated offline bridge for a future, separately authorized owner-only quote route.
// No network, file transfers, persistence, auth changes, ranking or order submission.
// Never wire this to a hosted provider until its use and retention are authorized.
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const stamp=x=>typeof x==='string'&&/T.*(?:Z|[+-]\d\d:\d\d)$/.test(x)?Date.parse(x):NaN;
const positive=x=>((typeof x==='number'||typeof x==='string'&&x.trim()!=='')&&Number.isFinite(Number(x))&&Number(x)>0);
const require=(v,m)=>{if(!v)throw Error(m);};
const key=(t,e,s,k)=>[t,e,s,Number(k)].join(':');
const instrumentFields=['id','chain_id','chain_symbol','expiration_date','type','strike_price','trade_value_multiplier','state','tradability','sellout_datetime','underlying_type'];
const quoteFields=['instrument_id','bid_price','ask_price','bid_size','ask_size','delta','theta','gamma','volume','open_interest','updated_at'];
function project(o,fields){return Object.fromEntries(fields.filter(k=>['string','number','boolean'].includes(typeof o?.[k])).map(k=>[k,o[k]]));}
function checkedPin(pin,now){
 const at=pin?.at, generated=stamp(pin?.manifest?.generated_at), deadline=pin?.deadline;
 require(pin?.manifest?.format==='isolated-pool-request-v1'&&pin.manifest.source==='isolated_test'&&/^test-\d+$/.test(pin.manifest.scan_id||'')&&
  Number.isFinite(at)&&Number.isFinite(generated)&&Number.isFinite(deadline)&&generated<=at&&at===stamp(pin.manifest.requested_at)&&at<=now&&now<=deadline,'PIN_EXPIRED_OR_INVALID');
 require(pin.batch?.environment==='isolated_test'&&pin.batch.market_session==='OPEN'&&pin.batch.scan_id===pin.manifest.scan_id&&pin.batch.generated_at===pin.manifest.generated_at&&
  pin.batch.scan_revision===pin.manifest.scan_revision&&/^sha256:[a-f0-9]{64}$/.test(pin.manifest.scan_revision||'')&&
  pin.stock?.scan_id===pin.batch.scan_id&&pin.stock.generated_at===pin.batch.generated_at&&pin.stock.market_session==='OPEN'&&
  stamp(pin.batch.session_close_at)>now&&deadline<stamp(pin.batch.session_close_at),'SCAN_CONTEXT_INVALID');
 require(pin.manifest.candidates?.length===1&&pin.manifest.candidates[0].ticker===pin.symbol&&Array.isArray(pin.options)&&pin.options.length>=1&&pin.options.length<=20,'POOL_INVALID');
 const options=pin.options, listed=pin.manifest.candidates[0].options;
 require(JSON.stringify(listed)===JSON.stringify(options),'POOL_PIN_MISMATCH');
 const t=pin.symbol, expected=new Map();
 for(const o of options){
  const n=Number(o.strike),k=key(t,o.expiry,o.side,n);
  require(/^[A-Z][A-Z0-9.-]{0,9}$/.test(t)&&/^\d{4}-\d\d-\d\d$/.test(o.expiry)&&['call','put'].includes(o.side)&&positive(o.strike)&&
   Number.isSafeInteger(Math.round(n*1000))&&Math.abs(n*1000-Math.round(n*1000))<1e-6&&
   o.contract_id===t+o.expiry.slice(2).replaceAll('-','')+(o.side==='call'?'C':'P')+String(Math.round(n*1000)).padStart(8,'0')&&!expected.has(k),'POOL_IDENTITY_INVALID');
  expected.set(k,{ticker:t,expiry:o.expiry,side:o.side,strike:n});
 }
 return {expected,at,generated,deadline};
}
export function directResolveRequest(pin,now){
 return {contracts:[...checkedPin(pin,now).expected.values()]};
}
function matchedResolution(pin,response,now){
 const {expected,at,deadline}=checkedPin(pin,now);
 const resolved=stamp(response?.resolved_at);
 require(response?.ok===true&&response.source==='Robinhood MCP metadata'&&resolved>=at&&resolved<=now&&resolved<=deadline&&
  Array.isArray(response.results)&&response.results.length===expected.size,'RESOLUTION_INCOMPLETE');
 const instruments=new Map(),seen=new Set();
 for(const row of response.results){
  const c=row?.contract,i=row?.instrument,k=key(c?.ticker,c?.expiry,c?.side,c?.strike);
  const id=typeof i?.id==='string'?i.id.toLowerCase():'';
  require(expected.has(k)&&!seen.has(k)&&row.status==='EXACT_METADATA_MATCH'&&uuid.test(id)&&!instruments.has(id)&&
   key(i.chain_symbol,i.expiration_date,i.type,i.strike_price)===k&&i.state==='active'&&i.tradability==='tradable'&&
   Number(i.trade_value_multiplier)===100&&stamp(i.sellout_datetime)>now,'RESOLUTION_IDENTITY_INVALID');
  seen.add(k);instruments.set(id,{...project(i,instrumentFields),id});
 }
 return {instruments,resolved};
}
export function directQuoteRequest(pin,resolution,now){
 return {kind:'option',instrument_ids:[...matchedResolution(pin,resolution,now).instruments.keys()]};
}
// Use only actual response receipts; never replace provider timestamps with local receipt time.
export function assembleDirectPoolPack(pin,resolution,quotes,now){
 const {generated,deadline}=checkedPin(pin,now);
 const {instruments,resolved}=matchedResolution(pin,resolution,now);
 const received=stamp(quotes?.received_at);
 require(quotes?.ok===true&&quotes.source==='Robinhood MCP'&&received>=resolved&&received<=now&&received<=deadline&&
  Array.isArray(quotes.missing)&&quotes.missing.length===0&&Array.isArray(quotes.observations)&&
  quotes.observations.length===instruments.size,'QUOTE_COVERAGE_INCOMPLETE');
 const seen=new Set(),observations=[];
 for(const row of quotes.observations){
  const q=row?.quote,id=typeof q?.instrument_id==='string'?q.instrument_id.toLowerCase():'',i=instruments.get(id),updated=stamp(q?.updated_at);
  require(i&&!seen.has(id)&&updated>=generated&&updated<=received&&now-updated<=60000&&stamp(i.sellout_datetime)>now&&
   positive(q.bid_price)&&positive(q.ask_price)&&Number(q.bid_price)<=Number(q.ask_price)&&
   positive(q.bid_size)&&positive(q.ask_size)&&Number.isSafeInteger(Number(q.bid_size))&&Number.isSafeInteger(Number(q.ask_size))&&
   ['number','string'].includes(typeof q.delta)&&String(q.delta).trim()!==''&&Number.isFinite(Number(q.delta))&&Math.abs(Number(q.delta))<=1&&
   (i.type==='call'?Number(q.delta)>0:Number(q.delta)<0)&&['number','string'].includes(typeof q.theta)&&String(q.theta).trim()!==''&&Number.isFinite(Number(q.theta))&&
   ['number','string'].includes(typeof q.volume)&&String(q.volume).trim()!==''&&Number.isSafeInteger(Number(q.volume))&&Number(q.volume)>=0,'QUOTE_IDENTITY_OR_QUALITY_INVALID');
  seen.add(id);observations.push({scan_id:pin.manifest.scan_id,session_status:'open',selection:'authorized_direct_pool',
   received_at:quotes.received_at,instrument:i,quote:{...project(q,quoteFields),instrument_id:id}});
 }
 return {format:'robinhood-research-v1',coverage_mode:'observations_only',retrieved_at:quotes.received_at,accounts:[],bars:[],observations};
}

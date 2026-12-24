// Separate, private OAuth client. Never inherits the ChatGPT connection.
import {evidenceRecords,mergeEvidence} from './private-evidence.js';
import {contractRequest,resolveContracts,readSnapshot} from './private-candidates.js';
import {discoveryStock,discoverOptionWatch} from './private-option-discovery.js';
import {DEFAULT_ASK_RANGE,normalizeAskRange} from './contract-ask-range.js';
import {validateRecoveryBatch} from './private-recovery.js';
import {accessCheck} from './plaid-sync.js';
import {quoteRequestTiming} from './quote-timing.js';
import {runWatchQuotePilot} from './watch-quote-pilot.js';
import {marketSessions} from './market-session.js';
import {reviewAccount,projectFillLookup} from './private-fill-lookup.js';
const MCP='https://agent.robinhood.com/mcp/trading';
const ISSUER=MCP;
const TOKEN='https://api.robinhood.com/oauth2/token/';
const encoder=new TextEncoder(),decoder=new TextDecoder();
const COOKIE='__Secure-rh-connect';
const COOKIE_PATH='/private/plaid/robinhood/';
const b64=bytes=>{let raw='';for(let n=0;n<bytes.length;n+=32768)raw+=String.fromCharCode(...bytes.subarray(n,n+32768));return btoa(raw).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');};
const bytes=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const headers={'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const reply=(data,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{...headers,...extra}});
const configured=env=>env.ROBINHOOD_CONNECTION_ENABLED==='true'&&env.ROBINHOOD_CLIENT_ID&&env.ROBINHOOD_REDIRECT_URI&&env.PLAID_STORE&&env.PLAID_ENCRYPTION_KEY&&env.CF_ACCESS_EMAIL&&env.CF_ACCESS_AUD&&env.CF_ACCESS_TEAM_DOMAIN;
const cookie=(value,maxAge)=>`${COOKIE}=${value}; Path=${COOKIE_PATH}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
async function key(env){const raw=bytes(env.PLAID_ENCRYPTION_KEY);if(raw.length!==32)throw Error('Invalid encryption configuration');return crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);}
async function seal(data,env){const iv=crypto.getRandomValues(new Uint8Array(12));const dataBytes=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode('robinhood-live-v1')},await key(env),encoder.encode(JSON.stringify(data)));return `${b64(iv)}.${b64(new Uint8Array(dataBytes))}`;}
async function unseal(raw,env){const [iv,value]=raw.split('.');return JSON.parse(decoder.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(iv),additionalData:encoder.encode('robinhood-live-v1')},await key(env),bytes(value))));}
const storageKey=env=>`robinhood-live:connection:${env.CF_ACCESS_EMAIL.toLowerCase()}`;
async function legacyConnection(env){const raw=await env.PLAID_STORE.get(storageKey(env));return raw?unseal(raw,env):null;}
// All credential mutation and refreshes share one strongly consistent owner object.
const credentialOwner=env=>env.ROBINHOOD_COORDINATOR.get(env.ROBINHOOD_COORDINATOR.idFromName('private-robinhood-owner'));
async function ownerRequest(env,path,body){
 const response=await credentialOwner(env).fetch('https://credentials'+path,{method:'POST',body:JSON.stringify(body||{})});
 if(!response.ok)throw Error('Robinhood authorization unavailable; reconnect or retry later');
 return response.json();
}
// Internal Durable Object lookup; this value never reaches a browser response.
export async function privateStorageOwner(env){
 if(!env.ROBINHOOD_COORDINATOR)return env.CF_ACCESS_EMAIL.toLowerCase();
 const result=await ownerRequest(env,'/storage-owner');
 if(typeof result.email!=='string'||!result.email)throw Error('Private storage mapping unavailable');
 return result.email;
}
async function connectionState(env){
 if(env.ROBINHOOD_COORDINATOR)return ownerRequest(env,'/token');
 const saved=await legacyConnection(env);
 return {connection:saved,authorization_present:!!saved,renewal_supported:false};
}
async function connection(env){return (await connectionState(env)).connection;}

async function saveConnection(env,saved){
 if(env.ROBINHOOD_COORDINATOR)return ownerRequest(env,'/save',{sealed:await seal(saved,env)});
 await env.PLAID_STORE.put(storageKey(env),await seal(saved,env));
}
export class RobinhoodCoordinator {
 constructor(state,env){this.state=state;this.env=env;}
 async runPilot(){
  if((await this.state.storage.get('pilot_retry_after')||0)>Date.now())return {status:'throttled'};
  const localKey=key=>key.startsWith('watch-quote-pilot:')||key.startsWith('verified-option-alert-v1:');
  const store={
   get:async key=>localKey(key)?await this.state.storage.get('pilot:'+key)||null:this.env.PLAID_STORE.get(key),
   put:async(key,value,options)=>localKey(key)?this.state.storage.put('pilot:'+key,value):this.env.PLAID_STORE.put(key,value,options)
  };
  try{const result=await runWatchQuotePilot({...this.env,PLAID_STORE:store});await this.state.storage.put('pilot_throttles',0);return result;}
  catch(error){
   if(error.status===429){const failures=(await this.state.storage.get('pilot_throttles')||0)+1;await this.state.storage.put('pilot_throttles',failures);await this.state.storage.put('pilot_retry_after',Date.now()+Math.max(error.retry_ms,Math.min(3600000,300000*2**Math.min(failures-1,4))));return {status:'throttled'};}
   return {status:'verification-failed'};
  }
 }
 async fetch(request){
  // Coalesce pilot ticks without the 30-second blockConcurrencyWhile deadline.
  if(new URL(request.url).pathname==='/pilot'){
   if(!this.pilotInFlight)this.pilotInFlight=this.runPilot().finally(()=>{this.pilotInFlight=null;});
   return Response.json(await this.pilotInFlight);
  }
  return this.state.blockConcurrencyWhile(async()=>{
  const path=new URL(request.url).pathname;
  if(path==='/storage-owner-ready'){
   const saved=await this.state.storage.get('storage-owner-email-v1');
   return Response.json({ready:typeof saved==='string'&&saved.length>0});
  }
  if(path==='/evidence-read'){
   const {day}=await request.json();if(!/^\d{4}-\d\d-\d\d$/.test(day||''))return new Response(null,{status:400});
   const raw=await this.state.storage.get('evidence:'+day);
   return Response.json({format:'private-quote-evidence-export-v1',day,...(raw?await unseal(raw,this.env):{records:[],omitted:0}),limitations:['Server-collected quotes, not executions or proven exchange latency. At most 2000 records and 64 KiB of records per UTC day; 30-day rolling retention. Export for longer retention.']});
  }
  if(path==='/evidence-write'){
   const body=await request.json(),records=evidenceRecords(body.observations,body.context),day=body.context.received_at.slice(0,10);
   const raw=await this.state.storage.get('evidence:'+day),old=raw?await unseal(raw,this.env):{records:[],omitted:0};
   const merged=mergeEvidence(old.records,records);merged.omitted+=old.omitted;
   await this.state.storage.put('evidence:'+day,await seal(merged,this.env));
   const days=[...new Set([...(await this.state.storage.get('evidence-days')||[]),day])].sort();
   for(const expired of days.slice(0,-30))await this.state.storage.delete('evidence:'+expired);
   await this.state.storage.put('evidence-days',days.slice(-30));
   return Response.json({stored:records.length});
  }
  let storageEmail=await this.state.storage.get('storage-owner-email-v1');
  if(storageEmail===undefined){
   if(typeof this.env.CF_ACCESS_EMAIL!=='string'||!this.env.CF_ACCESS_EMAIL)throw Error('Private owner unavailable');
   storageEmail=this.env.CF_ACCESS_EMAIL.toLowerCase();
   await this.state.storage.put('storage-owner-email-v1',storageEmail);
  }
  if(typeof storageEmail!=='string'||!storageEmail)throw Error('Private storage mapping unavailable');
  const storageEnv={...this.env,CF_ACCESS_EMAIL:storageEmail};
  if(path==='/storage-owner')return Response.json({email:storageEmail});
  if(path==='/save'){
   const {sealed}=await request.json();await unseal(sealed,this.env);
   await this.state.storage.put('credential',{sealed});
   await this.env.PLAID_STORE.delete(storageKey(storageEnv));
   return Response.json({ok:true});
  }
  if(path==='/disconnect'){
   // Tombstone prevents an eventually consistent legacy KV read resurrecting access.
   await this.state.storage.put('credential',{sealed:null});
   await this.env.PLAID_STORE.delete(storageKey(storageEnv));
   return Response.json({ok:true});
  }
  if(path!=='/token')return new Response(null,{status:404});
  let stored=await this.state.storage.get('credential');
  if(stored===undefined){
   const saved=await legacyConnection(storageEnv);
   stored={sealed:saved?await seal(saved,this.env):null};
   await this.state.storage.put('credential',stored);
  }
  let saved=stored.sealed?await unseal(stored.sealed,this.env):null;
  if(saved&&saved.expires_at<=Date.now()+120000&&saved.refresh_token){
   // Persist the rotated token before any caller receives the new access token.
   // On uncertain network outcomes, stop automatic retries: rotation may have occurred.
   if(stored.refresh_uncertain||stored.retry_after>Date.now())return Response.json({connection:null,authorization_present:true,renewal_supported:false});
   await this.state.storage.put('credential',{...stored,refresh_uncertain:true});
   try{
    const renewed=await exchange({grant_type:'refresh_token',refresh_token:saved.refresh_token,client_id:this.env.ROBINHOOD_CLIENT_ID,resource:MCP});
    if(!renewed.refresh_token)throw Error('Refresh rotation missing');
    saved=renewed;
    await this.state.storage.put('credential',{sealed:await seal(saved,this.env)});
   }catch(error){
    if(error.status===429)await this.state.storage.put('credential',{...stored,retry_after:Date.now()+error.retry_ms});
    return Response.json({connection:null,authorization_present:true,renewal_supported:false});
   }
  }
  return Response.json({connection:saved&&saved.expires_at>Date.now()+15000?saved:null,authorization_present:!!saved,renewal_supported:!!saved?.refresh_token});
 });}
}
async function exchange(form){const response=await fetch(TOKEN,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(form),signal:AbortSignal.timeout(15000)});if(!response.ok)throw Object.assign(Error('Robinhood authorization failed; reconnect to retry'),{status:response.status,retry_ms:Math.max(60000,Math.min(3600000,(Number(response.headers.get('Retry-After'))||60)*1000))});const data=await response.json();if(typeof data.access_token!=='string'||!data.access_token||!Number.isFinite(Number(data.expires_in))||Number(data.expires_in)<=0||data.token_type?.toLowerCase()!=='bearer')throw Error('Invalid Robinhood authorization response');return {access_token:data.access_token,refresh_token:typeof data.refresh_token==='string'&&data.refresh_token?data.refresh_token:null,expires_at:Date.now()+Number(data.expires_in)*1000};}

// The client cannot accept arbitrary MCP methods or tool names from the browser.
const ALLOWED=new Set(['get_equity_quotes','get_option_quotes','get_option_chains','get_option_instruments','get_accounts','get_option_orders','get_option_positions']);
export async function rpc(token,method,params={},session=null){
 if(!['initialize','tools/list','tools/call'].includes(method)||method==='tools/call'&&!ALLOWED.has(params.name))throw Error('Market-data operation required');
 const response=await fetch(MCP,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream',...(method!=='initialize'?{'MCP-Protocol-Version':'2025-03-26'}:{}),...(session?{'Mcp-Session-Id':session}:{})},body:JSON.stringify({jsonrpc:'2.0',id:crypto.randomUUID(),method,params}),signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Object.assign(Error(response.status===401?'Robinhood connection expired; reconnect':'Robinhood quote service unavailable'),{status:response.status,retry_ms:Math.max(60000,Math.min(3600000,(Number(response.headers.get('Retry-After'))||60)*1000))});
 const raw=await response.text();if(raw.length>2000000)throw Error('Robinhood response too large');
 let message;
 if(response.headers.get('Content-Type')?.includes('text/event-stream')){
  const events=raw.split(/\r?\n\r?\n/).map(event=>event.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n')).filter(Boolean).map(value=>JSON.parse(value));
  message=events.find(event=>event.id!==undefined&&('result' in event||'error' in event));
 }else message=JSON.parse(raw);
 if(!message||message.error||message.result?.isError)throw Error('Robinhood market-data request failed');
 return {result:message.result,session:response.headers.get('Mcp-Session-Id')||session};
}
export function quoteRequest(body){
 if(body?.kind==='equity'&&Array.isArray(body.symbols)&&body.symbols.length>0&&body.symbols.length<=20&&body.symbols.every(symbol=>typeof symbol==='string'&&/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)))return {name:'get_equity_quotes',arguments:{symbols:[...new Set(body.symbols)]}};
 if(body?.kind==='option'&&Array.isArray(body.instrument_ids)&&body.instrument_ids.length>0&&body.instrument_ids.length<=20&&body.instrument_ids.every(id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))return {name:'get_option_quotes',arguments:{instrument_ids:[...new Set(body.instrument_ids.map(id=>id.toLowerCase()))]}};
 throw Error('Supply 1–20 stock symbols or Robinhood option instrument IDs');
}
export function quoteAge(updatedAt,receivedAt=Date.now()){
 const timestamp=typeof updatedAt==='string'?Date.parse(updatedAt):NaN;
 if(!Number.isFinite(timestamp)||timestamp>receivedAt+5000)return {age_seconds:null,freshness:'UNKNOWN'};
 const age=Math.max(0,(receivedAt-timestamp)/1000);
 return {age_seconds:age,freshness:age<=60?'RECENT_REFRESH':'STALE_REFRESH'};
}
export function normalizeQuotes(data,operation,receivedAt){
 const rows=Array.isArray(data.results)?data.results:Array.isArray(data.quotes)?data.quotes:null;
 if(!rows||rows.length>20||!rows.length)throw Error('Unsupported Robinhood quote response');
 const equity=operation.name==='get_equity_quotes';
 const requested=new Set(equity?operation.arguments.symbols:operation.arguments.instrument_ids);
 const seen=new Set();
 const observations=rows.map(row=>{
  const quote=row?.quote,id=equity?quote?.symbol:quote?.instrument_id;
  if(!quote||!requested.has(id)||seen.has(id))throw Error('Unexpected Robinhood quote identity');
  seen.add(id);
  const allowed=['symbol','instrument_id','bid_price','ask_price','bid_size','ask_size','last_trade_price','last_non_reg_trade_price','mark_price','adjusted_mark_price','adjusted_previous_close','previous_close','previous_close_date','has_traded','state','delta','gamma','theta','vega','rho','implied_volatility','open_interest','volume','updated_at','venue_bid_time','venue_ask_time','venue_last_trade_time','venue_last_non_reg_trade_time'];
  const safe=Object.fromEntries(allowed.filter(k=>k in quote&&['string','number','boolean'].includes(typeof quote[k])).map(k=>[k,quote[k]]));
  for(const k of ['bid_price','ask_price'])if(!(Number(safe[k])>0))safe[k]=null;
  const close=row.close;
  const officialClose=close&&(equity?close.symbol===id:close.instrument_id===id)?Object.fromEntries(['price','date','interpolated','source'].filter(k=>k in close&&['string','number','boolean'].includes(typeof close[k])).map(k=>[k,close[k]])):null;
  const clocks=equity?{bid:quoteAge(quote.venue_bid_time,receivedAt),ask:quoteAge(quote.venue_ask_time,receivedAt),last_trade:quoteAge(quote.venue_last_trade_time,receivedAt)}:{refresh:quoteAge(quote.updated_at,receivedAt)};
  return {quote:safe,official_close:officialClose,clocks,book_status:safe.bid_price&&safe.ask_price?(Number(safe.bid_price)>Number(safe.ask_price)?'CROSSED':'AVAILABLE'):'UNAVAILABLE'};
 });
 return {observations,missing:[...requested].filter(id=>!seen.has(id))};
}
function quoteData(result){
 if(result?.structuredContent)return result.structuredContent.data??result.structuredContent;
 for(const item of result?.content||[])if(item.type==='text'){try{const data=JSON.parse(item.text);return data.data??data;}catch{}}
 throw Error('Unsupported Robinhood quote response');
}
const tokenFingerprint=async token=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(token))),b=>b.toString(16).padStart(2,'0')).join('');
async function marketClient(token,required,authorizationExpiresAt){
 const cacheKey=(await tokenFingerprint(token))+':'+[...required].sort().join(',');
 const setup=await marketSessions.get(cacheKey,authorizationExpiresAt,async()=>{
 const init=await rpc(token,'initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'0DTE Private Quotes',version:'1.1.0'}});
 if(init.result?.protocolVersion!=='2025-03-26')throw Error('Unsupported Robinhood protocol version');
 const ready=await fetch(MCP,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-03-26',...(init.session?{'Mcp-Session-Id':init.session}:{})},body:JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'}),signal:AbortSignal.timeout(15000)});
 if(!ready.ok)throw Error('Robinhood initialization failed');
 const found=new Set();let cursor,count=0;
 do{const listed=await rpc(token,'tools/list',cursor?{cursor}:{},init.session);for(const t of listed.result?.tools||[])found.add(t.name);cursor=listed.result?.nextCursor;if(++count>10)throw Error('Robinhood tool discovery incomplete');}while(cursor&&!required.every(n=>found.has(n)));
 if(!required.every(n=>found.has(n)))throw Error('Required read-only metadata or quote tool is unavailable');
 return {session:init.session};
 });
 let calls=0;const deadline=Date.now()+90000;
 const call=async(name,args)=>{
  if(!required.includes(name)||++calls>100||Date.now()>deadline)throw Error('Private lookup limit exceeded');
  try{return quoteData((await rpc(token,'tools/call',{name,arguments:args},setup.value.session)).result);}
  catch(e){marketSessions.drop(cacheKey);throw e;}
 };
 call.setup_reused=setup.reused;
 call.setup_mode=setup.value.session===null?'stateless':'session';
 call.setup_cache_status=setup.cache_status;
 return call;
}
// Internal read-only entry point for the opt-in alert pilot. No new public route.
export async function quoteWatchContracts(env, input) {
 if(env.APP_ENV==='preview'||env.WATCH_QUOTE_PILOT_ENABLED!=='true'||!configured(env))return {status:'disabled'};
 const contracts=contractRequest({contracts:input});
 if(contracts.length>3)throw Error('Alert pilot permits at most three contracts per scan');
 const saved=await connection(env);
 if(!saved||saved.expires_at<=Date.now()+120000)return {status:'reconnect-required'};
 const call=await marketClient(saved.access_token,['get_option_chains','get_option_instruments','get_option_quotes'],saved.expires_at);
 const matches=await resolveContracts(contracts,call);
 const instruments=matches.filter(match=>match.status==='EXACT_METADATA_MATCH').map(match=>match.instrument);
 if(!instruments.length)return {status:'checked',observations:[]};
 const operation=quoteRequest({kind:'option',instrument_ids:instruments.map(instrument=>instrument.id)});
 const data=await call(operation.name,operation.arguments);
 const receivedAt=Date.now();
 const normalized=normalizeQuotes(data,operation,receivedAt);
 const byId=new Map(instruments.map(instrument=>[instrument.id,instrument]));
 return {
  status:'checked',
  observations:normalized.observations.map(({quote})=>({
   instrument:byId.get(quote.instrument_id),
   quote,
   received_at:new Date(receivedAt).toISOString()
  }))
 };
}

export async function handleRobinhood(request,env){
 const requestStarted=performance.now();
 const url=new URL(request.url),path=url.pathname;
 const access=await accessCheck(request,env,Date.now(),path==='/private/plaid/robinhood/sign-in'&&request.method==='GET');
 if(access!=='ASSERTION_VERIFIED'){
  const diagnostic=path==='/private/plaid/robinhood/sign-in'&&request.method==='GET';
  let storageReady=null;
  // OWNER_REJECTED is emitted only after signature, issuer and audience pass.
  // Read mapping existence only; never initialize storage from a failed login.
  if(diagnostic&&access==='OWNER_REJECTED'&&env.ROBINHOOD_COORDINATOR){
   try{storageReady=(await ownerRequest(env,'/storage-owner-ready')).ready===true;}catch{/* unknown remains null */}
  }
  return reply({ok:false,error:'Private sign in required',...(diagnostic?{access_check:access,...(access==='OWNER_REJECTED'?{storage_mapping_ready:storageReady}:{})}:{})},401);
 }
 // Top-level navigation lets Access establish the website session before returning
 // to the selected quote. It neither inspects nor changes Robinhood credentials.
 if(path==='/private/plaid/robinhood/sign-in'){
  if(request.method!=='GET')return reply({ok:false,error:'Use GET for private sign-in'},405,{Allow:'GET'});
  const raw=url.searchParams.get('return_to')||'/dashboard_liquid.html?v=20261119-quote-signin';
  let target;try{target=new URL(raw,url.origin);}catch{return reply({ok:false,error:'Invalid sign-in destination'},400);}
  if(raw.length>3000||target.origin!==url.origin||!['/dashboard_liquid.html','/dashboard_clean.html','/candidate-quotes.html','/brokerage.html'].includes(target.pathname))return reply({ok:false,error:'Invalid sign-in destination'},400);
  return new Response(null,{status:303,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer',Location:target.pathname+target.search+target.hash}});
 }
 if(!configured(env))return reply({ok:false,status:'SETUP_REQUIRED',error:'Robinhood hosted sign-in is paused after authorization failed. Callback compatibility must be verified before reconnecting.'},503);
 const redirect=new URL(env.ROBINHOOD_REDIRECT_URI);
 if(redirect.protocol!=='https:'||redirect.origin!==url.origin||redirect.pathname!=='/private/plaid/robinhood/callback'||redirect.search||redirect.hash)return reply({ok:false,error:'Invalid Robinhood callback configuration'},503);
 await key(env);
 if(path==='/private/plaid/robinhood/evidence'&&request.method==='GET'){
  if(!env.ROBINHOOD_COORDINATOR)return reply({ok:false,error:'Evidence store unavailable'},503);
  return reply({ok:true,evidence:await ownerRequest(env,'/evidence-read',{day:url.searchParams.get('day')||new Date().toISOString().slice(0,10)})});
 }
 if(path==='/private/plaid/robinhood/candidates'&&request.method==='GET'){
  try{const r=await fetch(`https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/main/data/candidate-quote-batch.json?v=${Date.now()}`,{cf:{cacheTtl:0},signal:AbortSignal.timeout(15000)});return reply({ok:true,snapshot:await readSnapshot(r)});}catch{return reply({ok:false,error:'Current scanner snapshot unavailable or too large. Import a JSON snapshot instead.'},502);}
 }
 if(path==='/private/plaid/robinhood/recovery-candidates'&&request.method==='GET'){
  const window=url.searchParams.get('window');if(!['today','week'].includes(window))return reply({ok:false,error:'Choose today or week'},400);
  try{const r=await fetch(`https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/main/data/quote-recovery-${window}.json?v=${Date.now()}`,{cf:{cacheTtl:0},signal:AbortSignal.timeout(15000)});return reply({ok:true,snapshot:await readSnapshot(r,65536,b=>validateRecoveryBatch(b,window))});}catch{return reply({ok:false,error:'Recovery research batch is unavailable. No fallback contract was approved.'},502);}
 }
 if(path==='/private/plaid/robinhood/status'&&request.method==='GET'){
  const state=await connectionState(env),saved=state.connection,connected=!!saved&&saved.expires_at>Date.now();
  return reply({ok:true,connected,automatic_renewal_ready:!!env.ROBINHOOD_COORDINATOR&&state.renewal_supported,expires_at:saved?new Date(saved.expires_at).toISOString():null,status:connected?'CONNECTED_UNVERIFIED':state.authorization_present?'RECONNECT_REQUIRED':'READY_TO_CONNECT',scanner_feed:'DELAYED_RESEARCH'});
 }
 if(path==='/private/plaid/robinhood/callback'&&request.method==='GET'){
  const clear={'Set-Cookie':cookie('',0)};
  try{
   const raw=request.headers.get('Cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith(`${COOKIE}=`))?.slice(COOKIE.length+1);
   if(!raw||raw.length>4000)throw Error();
   const pending=await unseal(raw,env);
   if(pending.expires_at<Date.now()||pending.email!==env.CF_ACCESS_EMAIL.toLowerCase()||pending.state!==url.searchParams.get('state')||url.searchParams.get('iss')!==ISSUER||url.searchParams.has('error'))throw Error();
   const code=url.searchParams.get('code');if(!code||code.length>2000)throw Error();
   const saved=await exchange({grant_type:'authorization_code',code,client_id:env.ROBINHOOD_CLIENT_ID,redirect_uri:redirect.href,code_verifier:pending.verifier,resource:MCP});
   await saveConnection(env,saved);
   return new Response(null,{status:303,headers:{...headers,...clear,Location:'/brokerage.html#robinhood-live'}});
  }catch{return reply({ok:false,error:'Connection could not be completed. Return to brokerage review and reconnect.'},400,clear);}
 }
 if(request.method!=='POST')return reply({ok:false,error:'Not found'},404);
 if(request.headers.get('Origin')!==url.origin||request.headers.get('X-Requested-With')!=='RobinhoodQuotes')return reply({ok:false,error:'Invalid request origin'},403);
 if(path==='/private/plaid/robinhood/connect'){
  const verifier=b64(crypto.getRandomValues(new Uint8Array(32))),state=b64(crypto.getRandomValues(new Uint8Array(32)));
  const pending=await seal({verifier,state,email:env.CF_ACCESS_EMAIL.toLowerCase(),expires_at:Date.now()+600000},env);
  const auth=new URL('https://robinhood.com/oauth');
  for(const [k,v] of Object.entries({response_type:'code',client_id:env.ROBINHOOD_CLIENT_ID,redirect_uri:redirect.href,scope:'internal',resource:MCP,state,code_challenge:b64(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(verifier)))),code_challenge_method:'S256'}))auth.searchParams.set(k,v);
  return reply({ok:true,authorization_url:auth.href},200,{'Set-Cookie':cookie(pending,600)});
 }
 if(path==='/private/plaid/robinhood/disconnect'){
  const saved=await connection(env);
  if(saved)marketSessions.dropPrefix((await tokenFingerprint(saved.access_token))+':');
  if(env.ROBINHOOD_COORDINATOR)await ownerRequest(env,'/disconnect');
  else await env.PLAID_STORE.delete(storageKey(env));
  return reply({ok:true,connected:false,revocation_note:'Stored authorization erased. Remove this client in Robinhood to revoke its provider authorization.'},200,{'Set-Cookie':cookie('',0)});
 }
 if(path==='/private/plaid/robinhood/discover'&&request.method==='POST'){
  let ticker,askRange;try{const raw=await request.text();if(raw.length>200)throw Error();const body=JSON.parse(raw);ticker=body?.ticker;if(typeof ticker!=='string'||!/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker))throw Error();
   askRange=Object.hasOwn(body,'ask_range')?normalizeAskRange(body.ask_range):DEFAULT_ASK_RANGE;
  }catch{return reply({ok:false,error:'Select one stock ticker'},400);}
  if(!askRange)return reply({ok:false,error:'Enter a valid contract ask range in cents'},400);
  const saved=await connection(env);if(!saved||saved.expires_at<=Date.now()+15000)return reply({ok:false,error:'Reconnect Robinhood before checking options'},409);
  let stage='snapshot_fetch';try{
   const response=await fetch(`https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/main/data/market-dashboard-today.json?v=${Date.now()}`,{cf:{cacheTtl:0},signal:AbortSignal.timeout(15000)});
   if(!response.ok||Number(response.headers.get('Content-Length'))>8000000)throw Error('Snapshot unavailable');
   stage='snapshot_read';const raw=await response.text();if(raw.length>8000000)throw Error('Snapshot too large');
   stage='snapshot_parse';const snapshot=JSON.parse(raw),stock=discoveryStock(snapshot,ticker);
   if(!stock)return reply({ok:true,status:'STOCK_SETUP_UNVERIFIED',ticker,scan_id:snapshot.scan_id,generated_at:snapshot.generated_at,ask_range:askRange,reason:'Fresh qualified stock setup unavailable'});
   stage='provider_client';const call=await marketClient(saved.access_token,['get_option_chains','get_option_instruments','get_option_quotes'],saved.expires_at);
   stage='provider_discovery';const result=await discoverOptionWatch(stock,call,Date.now(),12,askRange,Date.now);
   if(!discoveryStock(snapshot,ticker)||result.status==='VERIFIED_WATCH'&&Date.now()-Date.parse(result.best?.quote_updated_at)>60000)
    return reply({ok:true,status:'STOCK_SETUP_UNVERIFIED',ticker,scan_id:snapshot.scan_id,generated_at:snapshot.generated_at,ask_range:askRange,reason:'Stock setup or quote expired during verification'});
   return reply({ok:true,ticker,scan_id:snapshot.scan_id,generated_at:snapshot.generated_at,ask_range:askRange,stock_state:stock.execution_state,...result,limitation:'Best only when every near-ATM contract within 3% of the scan price in the nearest available expiration within seven calendar days has a verified quote and there are at most 20. More than 20 returns coverage unverified. WATCH is research, not an entry trigger. Greeks have no separate calculation clock; confirm in Robinhood before trading.'});
  }catch{return reply({ok:false,status:'DISCOVERY_UNAVAILABLE',reason:`${stage} failed; no option verified`},503);}
 }
 if(path==='/private/plaid/robinhood/resolve'){
  let contracts;try{const raw=await request.text();if(raw.length>10000)throw Error();contracts=contractRequest(JSON.parse(raw));}catch{return reply({ok:false,error:'Invalid exact contract request'},400);}
  const saved=await connection(env);if(!saved||saved.expires_at<=Date.now()+15000)return reply({ok:false,error:'Reconnect Robinhood before resolving contracts'},409);
  try{const call=await marketClient(saved.access_token,['get_option_chains','get_option_instruments'],saved.expires_at);return reply({ok:true,source:'Robinhood MCP metadata',resolved_at:new Date().toISOString(),results:await resolveContracts(contracts,call)});}catch{return reply({ok:false,error:'Exact metadata lookup failed or is unavailable. Import a matching research snapshot instead.'},502);}
 }
 if(path==='/private/plaid/robinhood/fills'){
  if(env.ROBINHOOD_FILL_LOOKUP_ENABLED!=='true'||!env.ROBINHOOD_REVIEW_ACCOUNT)return reply({ok:false,error:'Private fill lookup is not enabled'},503);
  let exact;try{const raw=await request.text();if(raw.length>2000)throw Error();exact=contractRequest({contracts:[JSON.parse(raw)]})[0];}catch{return reply({ok:false,error:'Provide one exact contract identity'},400);}
  const saved=await connection(env);if(!saved||saved.expires_at<=Date.now()+15000)return reply({ok:false,error:'Reconnect the private Robinhood client first'},409);
  try{
   const call=await marketClient(saved.access_token,['get_option_chains','get_option_instruments','get_accounts','get_option_orders','get_option_positions'],saved.expires_at);
   const account=reviewAccount((await call('get_accounts',{})).accounts,env.ROBINHOOD_REVIEW_ACCOUNT);
   const [match]=await resolveContracts([exact],call);
   if(match.status!=='EXACT_METADATA_MATCH')return reply({ok:false,error:'Exact contract could not be verified'},409);
   const instrument=match.instrument,orders=[];let cursor,complete=false;
   const since=new Date(Date.now()-30*86400000).toISOString();
   for(let page=0;page<5;page++){
    const result=await call('get_option_orders',{account_number:account,chain_ids:instrument.chain_id,created_at_gte:since,...(cursor?{cursor}:{})});
    if(!Array.isArray(result.orders))throw Error('Invalid order coverage');
    orders.push(...result.orders);
    cursor=result.next;
    if(!cursor){complete=true;break;}
    if(typeof cursor!=='string')throw Error('Invalid pagination');
   }
   const positions=await call('get_option_positions',{account_number:account,option_ids:instrument.id,nonzero:true});
   if(!Array.isArray(positions.positions)||positions.next)throw Error('Position coverage incomplete');
   if(positions.positions.some(p=>p.option_id!==instrument.id)||positions.positions.length>1)throw Error('Ambiguous position identity');
   const position=positions.positions[0];
   return reply({ok:true,source:'Robinhood confirmed executions',retrieved_at:new Date().toISOString(),...projectFillLookup({orders,position,instrument,complete})});
  }catch{return reply({ok:false,error:'Private fill lookup could not be verified. No journal data was changed.'},502);}
 }
 if(path==='/private/plaid/robinhood/quotes'){
  let operation;try{if(Number(request.headers.get('Content-Length'))>10000)throw Error();const raw=await request.text();if(raw.length>10000)throw Error();operation=quoteRequest(JSON.parse(raw));}catch{return reply({ok:false,error:'Invalid quote request'},400);}
  const saved=await connection(env);if(!saved||saved.expires_at<=Date.now()+15000)return reply({ok:false,error:'Reconnect Robinhood before collecting quotes'},409);
  try{
   const setupStarted=performance.now();
   const call=await marketClient(saved.access_token,[operation.name],saved.expires_at);
   const setupFinished=performance.now();
   const data=await call(operation.name,operation.arguments),receivedAt=Date.now();
   const quoteFinished=performance.now();
   // Extract only quote pairs; never expose arbitrary tool content or account data.
   const normalized=normalizeQuotes(data,operation,receivedAt);
   if(env.ROBINHOOD_COORDINATOR)await persistQuoteEvidence(env,normalized.observations,{kind:operation.name==='get_option_quotes'?'option':'equity',received_at:new Date(receivedAt).toISOString()});
   const request_timing=quoteRequestTiming({setup_ms:setupFinished-setupStarted,quote_ms:quoteFinished-setupFinished,worker_ms:performance.now()-requestStarted,setup_reused:call.setup_reused,setup_mode:call.setup_mode,setup_cache_status:call.setup_cache_status});
   return reply({ok:true,source:'Robinhood MCP',received_at:new Date(receivedAt).toISOString(),...normalized,request_timing,latency_verified:false,greek_calculation_time:null,scanner_feed:'DELAYED_RESEARCH'});
  }catch{return reply({ok:false,error:'Robinhood quote verification failed; reconnect or check client setup'},502);}
 }
 return reply({ok:false,error:'Not found'},404);
}





export async function persistQuoteEvidence(env,observations,context){
 if(!env.ROBINHOOD_COORDINATOR)throw Error('Private evidence coordinator required');
 return ownerRequest(env,'/evidence-write',{observations,context});
}


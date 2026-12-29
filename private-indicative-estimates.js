// Temporary owner-only estimate lane. Not an actual executable or verified quote,
// no trading, alerts, archives, persisted values, or strategy/eligibility changes.
// Enable only with explicit consent to indicative estimates and authorized credentials.
import {verifyAccess} from './plaid-sync.js';
import {collectAlpacaIdentities} from './emergency-alpaca-identities.js';
import {dataStatus} from './dashboard-logic.js';
const route='/private/plaid/indicative-estimates';
const origin='https://0dte-options-command-center.h69htk56cq.workers.dev';
const repo='https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/main/data/market-dashboard.json';
const respond=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
// Cloudflare's Access login URL format is documented and implemented by
// cloudflare/pages-plugins packages/cloudflare-access/src/api/index.ts.
// Use only configured team/AUD and a fixed return path; no caller-supplied redirects.
export function estimateLoginURL(env){
 const domain=env.CF_ACCESS_TEAM_DOMAIN,aud=env.CF_ACCESS_AUD;
 if(!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(domain||'')||!/^[a-f0-9]{64}$/i.test(aud||''))return null;
 const login=new URL('/cdn-cgi/access/login/'+new URL(origin).hostname,'https://'+domain);
 login.searchParams.set('kid',aud);login.searchParams.set('redirect_url',route+'?access_return=1');
 return login.toString();
}
// Coarse handoff status only: never echo or log credentials, claims, or cookie values.
export function estimateHandoffStatus(request){
 const assertion=request.headers.has('Cf-Access-Jwt-Assertion');
 const hasCookie=/(?:^|;\s*)CF_Authorization=/.test(request.headers.get('Cookie')||'');
 return assertion?'ASSERTION_NOT_ACCEPTED':hasCookie?'ASSERTION_MISSING_COOKIE_PRESENT':'SESSION_HANDOFF_MISSING';
}
const accessPage=(authorized,handoffStatus='')=>new Response(
 '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Private option estimates</title><main><h1>'+ (authorized?'Private estimate access confirmed':'Private sign-in required') +'</h1><p>'+ (authorized?'Your private session is ready. Return to the scanner, check data, and request an estimate for a fresh stock. No provider request was made.':'Cloudflare has not confirmed your private session. Try the direct sign-in link below. If this page returns after sign-in, open the same link in Safari. No provider request was made.') +'</p>'+(!authorized&&handoffStatus?'<p>Diagnostic: '+handoffStatus+'</p>':'')+(!authorized?'<p><a href="/private/plaid/indicative-estimates">Continue to Cloudflare sign-in</a></p>':'')+'<p><a href="/dashboard_liquid.html">Return to scanner</a></p></main></html>',
 {status:authorized?200:401,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}});
const n=x=>typeof x==='number'&&Number.isFinite(x)?x:NaN;
const stamp=x=>typeof x==='string'&&/T.*(?:Z|[+-]\d\d:\d\d)$/.test(x)?Date.parse(x):NaN;
const day=t=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(t);
export function estimateRank(identities,snapshots,range,spot,now,sessionOpen){
 if(!identities?.complete||identities.source!=='alpaca_contracts'||!Array.isArray(identities.contracts)||!snapshots||typeof snapshots!=='object'||Array.isArray(snapshots))throw Error('Incomplete data');
 const expected=new Set(identities.contracts.map(o=>o.occ_symbol));
 if(Object.keys(snapshots).some(s=>!expected.has(s)))throw Error('Unexpected identity');
 const matches=[];let observed=0;
 for(const o of identities.contracts){
  const q=snapshots[o.occ_symbol]?.latestQuote;
  const bid=n(q?.bp),ask=n(q?.ap),time=stamp(q?.t);
  // Use the indicative provider timestamp as-is and require a current observation.
  if(!(bid>0&&ask>=bid&&time>=sessionOpen&&time<=now&&now-time<=60000))continue;
  observed++;
  const spread=ask-bid,relative=200*spread/(bid+ask),distance=100*Math.abs(o.strike-spot)/spot;
  if(ask<range.ask_min||ask>range.ask_max||spread>.05+1e-9||relative>20+1e-9||distance>3+1e-9)continue;
  matches.push({ticker:o.ticker,occ_symbol:o.occ_symbol,expiry:o.expiry,strike:o.strike,side:o.side,estimated_ask:ask,estimated_bid:bid,estimated_spread_pct:relative,distance_pct:distance,estimated_at:q.t});
 }
 matches.sort((a,b)=>a.estimated_spread_pct-b.estimated_spread_pct||a.distance_pct-b.distance_pct||a.estimated_ask-b.estimated_ask||a.occ_symbol.localeCompare(b.occ_symbol));
 return {status:matches.length?'ESTIMATED_RESEARCH_ONLY':observed===expected.size?'NO_ESTIMATED_MATCH':'ESTIMATE_COVERAGE_INCOMPLETE',identified:expected.size,observed,estimate_matches:matches.length,complete_estimate_coverage:observed===expected.size,top:matches[0]??null};
}
async function readJson(fetcher,url,opts,max){
 const r=await fetcher(url,{...opts,redirect:'manual',signal:AbortSignal.timeout(10000)});
 if(!r.ok){const e=Error('Provider unavailable');e.httpStatus=r.status;throw e;}
 if(!r.body||Number(r.headers.get('Content-Length'))>max)throw Error('Provider response unavailable');
 const reader=r.body.getReader(),dec=new TextDecoder();let size=0,text='';
 try{for(;;){const x=await reader.read();if(x.done)break;size+=x.value.byteLength;if(size>max)throw Error('Oversized response');text+=dec.decode(x.value,{stream:true});}return JSON.parse(text+dec.decode());}
 finally{try{await reader.cancel();}catch{}}
}
// Optional exact owner alias applies ONLY to this indicative research route.
// Default remains the existing owner check. The same signature, issuer, audience,
// expiry and exact-email validation must succeed; never accept a domain wildcard.
export async function verifyEstimateOwner(request,env,now,checkAccess=verifyAccess){
 if(await checkAccess(request,env,now)===true)return true;
 const alias=env.ALPACA_INDICATIVE_OWNER_EMAIL;
 if(typeof alias!=='string'||alias.length>254||!/^[A-Za-z0-9.!#$%&'+=?^_\x60{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(alias)||alias.toLowerCase()===String(env.CF_ACCESS_EMAIL||'').toLowerCase())return false;
 // Preserve explicitly read bindings; runtime environments need not be enumerable.
 return await checkAccess(request,{CF_ACCESS_TEAM_DOMAIN:env.CF_ACCESS_TEAM_DOMAIN,CF_ACCESS_AUD:env.CF_ACCESS_AUD,CF_ACCESS_EMAIL:alias},now)===true;
}
export async function handleIndicativeEstimates(request,env,{fetcher=fetch,now=Date.now,checkAccess=verifyAccess}={}){
 const url=new URL(request.url);
 if(url.origin!==origin||url.pathname!==route||env.APP_ENV==='preview'||env.ALPACA_INDICATIVE_ENABLED!=='true')return respond({status:'DISABLED'},404);
 // A deliberate top-level GET lets Cloudflare Access complete its sign-in
 // flow without a cross-origin fetch redirect or any provider data request.
 if(request.method==='GET'){
  if(await verifyEstimateOwner(request,env,now(),checkAccess)===true)return accessPage(true);
  const login=estimateLoginURL(env);
  // Do not loop if Access returns without a valid owner assertion.
  if(!login||url.searchParams.get('access_return')==='1')return accessPage(false,estimateHandoffStatus(request));
  return new Response(null,{status:302,headers:{Location:login,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
 }
 if(request.method!=='POST'||request.headers.get('Origin')!==origin||request.headers.get('X-Requested-With')!=='PrivateIndicativeResearch')return respond({status:'INVALID_REQUEST'},403);
 if(await verifyEstimateOwner(request,env,now(),checkAccess)!==true)return respond({status:'PRIVATE_SIGN_IN_REQUIRED'},401);
 if(!env.ALPACA_KEY_ID||!env.ALPACA_SECRET_KEY)return respond({status:'CONFIGURATION_REQUIRED'},503);
 let req;try{const raw=await request.text();if(raw.length>500)throw Error();req=JSON.parse(raw);
 const {ticker,mode,scan_id,generated_at,ask_min,ask_max}=req;
 if(!/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker||'')||!['today','week'].includes(mode)||typeof scan_id!=='string'||scan_id.length>100||!Number.isFinite(stamp(generated_at))||!(n(ask_min)>=0&&n(ask_max)>=ask_min&&ask_max<=10000))throw Error();
 }catch{return respond({status:'INVALID_SELECTION'},400);}
 let stage='STOCK_PUBLICATION',discoveryFailure=null;
 const failure=(e)=>[401,403].includes(e?.httpStatus)?'AUTHORIZATION_REQUIRED':e?.httpStatus===429?'RATE_LIMITED':e?.name==='TimeoutError'?'TIMEOUT':'UNAVAILABLE';
 try{
 const stock=await readJson(fetcher,repo+'?v='+now(),{cf:{cacheTtl:0}},8000000);
 const row=stock.candidates?.find(x=>x.ticker===req.ticker);
 const valid=()=>row&&stock.scan_id===req.scan_id&&stock.generated_at===req.generated_at&&stock.market_date===day(now())&&row.market_date===stock.market_date&&row.bar_complete===true&&['UP','DOWN'].includes(row.direction)&&row.price>0&&
 (row.trigger_crossed===true||row.setup_qualified===true)&&!dataStatus(row,stock,now())&&stamp(row.bar_end)<=now()&&stamp(stock.generated_at)<=now();
 if(!valid())return respond({status:'CURRENT_STOCK_SETUP_REQUIRED'},409);
 const selected={ticker:req.ticker,direction:row.direction,price:row.price,marketDate:stock.market_date,mode:req.mode};
 const headers={'APCA-API-KEY-ID':env.ALPACA_KEY_ID,'APCA-API-SECRET-KEY':env.ALPACA_SECRET_KEY,Accept:'application/json'};
 stage='CONTRACT_DISCOVERY';
 const ids=await collectAlpacaIdentities(selected,{enabled:true,current:valid,readPage:async q=>{
  try{return await readJson(fetcher,'https://paper-api.alpaca.markets/v2/options/contracts?'+new URLSearchParams(q),{headers},512000);}
  catch(e){discoveryFailure=failure(e);throw e;}
 }});
 if(!valid())return respond({status:'CURRENT_STOCK_SETUP_REQUIRED'},409);
 if(!ids.complete)return respond({status:'DISCOVERY_INCOMPLETE',reason:discoveryFailure||ids.reason||'METADATA_OR_CLOCK_UNVERIFIED'},409);
 if(!ids.identified)return respond({status:'NO_CONTRACT_IDENTITIES',identified:0});
 const q=new URLSearchParams({feed:'indicative',symbols:ids.contracts.map(x=>x.occ_symbol).join(',')});
 stage='INDICATIVE_PRICE';
 const result=await readJson(fetcher,'https://data.alpaca.markets/v1beta1/options/snapshots?'+q,{headers},512000);
 if(!valid()||result?.next_page_token)return respond({status:'ESTIMATE_COVERAGE_INCOMPLETE'},409);
 const rank=estimateRank(ids,result.snapshots,{ask_min:req.ask_min,ask_max:req.ask_max},row.price,now(),stamp(stock.session_open_at));
 return respond({...rank,source:'ALPACA_INDICATIVE_ESTIMATES',research_only:true,verified_match:false,scan_id:stock.scan_id,generated_at:stock.generated_at,ticker:req.ticker,mode:req.mode,range:{ask_min:req.ask_min,ask_max:req.ask_max},limitations:'Modified indicative prices, not broker quotes. Volume, Greeks, actual executable price and trade eligibility not verified. Verify independently. No order or alert.'});
 }catch(e){return respond({status:'ESTIMATE_SOURCE_UNAVAILABLE',stage,reason:failure(e)},502);}
}

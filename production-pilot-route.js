// Private owner-only, one-shot pilot. GET never calls a broker.
import {PILOT,pilotOpen} from './production-pilot-window.js';
import {pilotCandidate,prepareProductionSuggestion} from './production-quote-bridge.js';
import {openPilotBroker} from './production-pilot-broker.js';
import {verifyAccess} from './plaid-sync.js';
const ORIGIN='https://0dte-options-command-center.h69htk56cq.workers.dev';
const PATH='/private/plaid/robinhood/production-pilot';
const PUBLICATION='https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/main/data/market-dashboard.json';
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const json=(body,status=200)=>Response.json(body,{status,headers});
async function boundedJSON(response,max){
 if(response.status>=300&&response.status<400){try{await response.body?.cancel();}catch{}throw Error('Redirect blocked');}
 if(!response.ok||!response.body||Number(response.headers.get('content-length'))>max)throw Error('Source unavailable');
 const reader=response.body.getReader(),decoder=new TextDecoder();let size=0,body='';
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max)throw Error('Too large');body+=decoder.decode(value,{stream:true});}return JSON.parse(body+decoder.decode());}
 finally{await reader.cancel().catch(()=>{});}
}
async function fixedJSON(fetcher,url,options,max,deadline,now){
 if(now()>=deadline)throw Error('Expired');
 const r=await fetcher(url,{...options,redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(Math.max(1,Math.min(10000,deadline-now())))});
 if(now()>=deadline)throw Error('Expired');const data=await boundedJSON(r,max);
 if(now()>=deadline)throw Error('Expired');return data;
}
async function bodyJSON(request){
 if(!request.body||Number(request.headers.get('content-length'))>2048)throw Error('Invalid body');
 const r=new Response(request.body,{headers:{'Content-Type':'application/json'}});
 return boundedJSON(r,2048);
}
// Presence-only checks for the owner diagnostic. Never return binding values.
export function productionPilotConfiguration(env={}){
 const checks={production:env.APP_ENV!=='preview',connection_flag:env.ROBINHOOD_CONNECTION_ENABLED==='true',
  callback:env.ROBINHOOD_REDIRECT_URI===PILOT.callback,client:!!env.ROBINHOOD_CLIENT_ID,
  coordinator:!!env.ROBINHOOD_COORDINATOR,market_data:!!env.ALPACA_KEY_ID&&!!env.ALPACA_SECRET_KEY};
 const missing=Object.keys(checks).filter(k=>!checks[k]);
 return {ready:missing.length===0,missing};
}
function configured(env){return productionPilotConfiguration(env).ready;}
// Project only the evaluated leader. Never expose provider payloads, tokens or accounts.
export function projectOwnerQuoteReview(result,now){
 const counts={...(Number.isSafeInteger(result?.checked)&&result.checked>0?{checked:result.checked}:{}),
   ...(Number.isSafeInteger(result?.matching)&&result.matching>0?{matching:result.matching}:{})};
 if(result?.status!=='SUGGESTION_FOR_REVIEW')return {
  status:typeof result?.status==='string'&&/^[A-Z_]{1,64}$/.test(result.status)?result.status:'QUOTE_COVERAGE_INCOMPLETE',...counts
 };
 const s=result.suggestion,until=Number.isFinite(result.valid_until)?Math.min(result.valid_until,PILOT.closes):NaN;
 const numeric=['strike','bid','ask','delta','theta','volume','spread','spread_pct','distance_pct','theta_decay_pct'];
 if(!Number.isFinite(now)||!Number.isFinite(until)||until<=now||!s||
    typeof s.contract_id!=='string'||!/^[A-Z][A-Z0-9.-]{0,9}\d{6}[CP]\d{8}$/.test(s.contract_id)||
    typeof s.ticker!=='string'||!/^[A-Z][A-Z0-9.-]{0,9}$/.test(s.ticker)||!['call','put'].includes(s.side)||
    typeof s.expiry!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s.expiry)||
    numeric.some(k=>!Number.isFinite(s[k]))||s.strike<=0||s.bid<=0||s.ask<s.bid||
    !Number.isFinite(Date.parse(s.observed_at))||!Number.isFinite(Date.parse(s.received_at)))
  return {status:'QUOTE_COVERAGE_INCOMPLETE'};
 const fields=['contract_id','ticker','expiry','side',...numeric,'observed_at','received_at'];
 return {status:'VERIFIED_QUOTE_FOR_REVIEW',...counts,source:'Robinhood',
  valid_for_ms:Math.max(1,Math.min(60000,Math.floor(until-now))),
  suggestion:Object.fromEntries(fields.map(k=>[k,s[k]]))};
}
function html(candidate){
 const nonce=crypto.randomUUID(),data=JSON.stringify(candidate).replaceAll('<','\\u003c');
 const content='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<title>One-shot private quote review</title><main><h1>Private quote review</h1>'+
  (candidate?'<p>One fresh qualified stock: <strong>'+candidate.ticker+'</strong>. One read-only review; no orders, quote storage or polling.</p>'+
    '<label>Expiry <select id="mode"><option value="today">Same day</option><option value="week">1–7 days</option></select></label> '+
    '<button id="run" type="button">Review one read-only quote</button><p id="result" role="status"></p>':
    '<p>No fresh qualifying stock. No provider request was made.</p>')+
  '<p><a href="/dashboard_liquid.html">Return to dashboard</a></p></main>'+
  (candidate?'<script nonce="'+nonce+'">const candidate='+data+';const button=document.getElementById("run");'+
    'button.onclick=async()=>{if(button.disabled)return;button.disabled=true;const out=document.getElementById("result");out.textContent="Checking…";const start=performance.now();'+
    'try{const r=await fetch(location.pathname,{method:"POST",credentials:"same-origin",redirect:"manual",cache:"no-store",headers:{"Content-Type":"application/json","X-Requested-With":"ProductionPilot"},'+
    'body:JSON.stringify({...candidate,mode:document.getElementById("mode").value})});const p=await r.json();'+
    'if(p.status==="VERIFIED_QUOTE_FOR_REVIEW"&&p.suggestion&&Number.isFinite(p.valid_for_ms)){'+
      'const left=Math.max(0,Math.min(60000,p.valid_for_ms)-(performance.now()-start));const expires=Date.now()+left;const s=p.suggestion;'+
      'const clear=()=>{out.textContent="Quote expired. No current quote to review.";};'+
      'if(left<=0){clear();return;}out.textContent="Read-only quote, not an order: "+s.contract_id+" · "+s.expiry+" "+s.side+" · bid $"+s.bid+" / ask $"+s.ask+" · delta "+s.delta+" · theta "+s.theta+" · observed "+s.observed_at;'+
      'setTimeout(clear,left);document.addEventListener("visibilitychange",()=>{if(Date.now()>=expires)clear();});'+
    '}else if(p.status==="TECHNICAL_PASS_NO_FILTER_MATCH"){out.textContent="Quotes checked; no contract passed the filters. No trade.";}'+
    'else{out.textContent=p.status||"Review unavailable. Do not retry.";}}'+
    'catch{out.textContent="Review unavailable. Do not retry.";}};</script>':'');
 return new Response(content,{headers:{...headers,'Content-Type':'text/html; charset=utf-8',
  'Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"}});
}
export async function handleProductionPilot(request,env,{now=Date.now,fetcher=fetch,verifyOwner=verifyAccess,openBroker=openPilotBroker}={}){
 const u=new URL(request.url);
 if(u.origin!==ORIGIN||u.pathname!==PATH||u.search||!pilotOpen(now())||!configured(env))return json({status:'PILOT_DISABLED'},404);
 let owner=false;try{owner=await verifyOwner(request,env,now())===true;}catch{}
 if(!owner)return json({status:'PRIVATE_SIGN_IN_REQUIRED'},401);
 const readPublication=deadline=>fixedJSON(fetcher,PUBLICATION+'?v='+now(),{cf:{cacheTtl:0}},8000000,deadline,now);
 if(request.method==='GET'){
  try{const snapshot=await readPublication(Math.min(PILOT.closes,now()+10000));
   return html(pilotCandidate(snapshot,now()));}catch{return html(null);}
 }
 if(request.method!=='POST'||request.headers.get('Origin')!==ORIGIN||
    request.headers.get('X-Requested-With')!=='ProductionPilot'||
    !request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json'))return json({status:'INVALID_REQUEST'},403);
 let input;try{input=await bodyJSON(request);}catch{return json({status:'INVALID_REQUEST'},400);}
 if(!input||Object.keys(input).length!==4||!['scan_id','generated_at','ticker','mode'].every(k=>Object.hasOwn(input,k)))
  return json({status:'INVALID_REQUEST'},400);
 const claimPilot=async()=>{
  if(!pilotOpen(now()))return false;
  const obj=env.ROBINHOOD_COORDINATOR.get(env.ROBINHOOD_COORDINATOR.idFromName('production-pilot:'+PILOT.id));
  const r=await obj.fetch('https://credentials/production-pilot-claim',{method:'POST',body:JSON.stringify({id:PILOT.id})});
  return r.ok&&(await r.json()).claimed===true;
 };
 const result=await prepareProductionSuggestion({...input,range:{ask_min:.10,ask_max:1},theta:{mode:'prefer'}},{
  now,pilotDeadline:PILOT.closes,claimPilot,
  readPublication:deadline=>readPublication(Math.min(PILOT.closes,deadline,now()+10000)),
  readAlpacaPage:(q,deadline)=>fixedJSON(fetcher,'https://paper-api.alpaca.markets/v2/options/contracts?'+new URLSearchParams(q),{
   headers:{'APCA-API-KEY-ID':env.ALPACA_KEY_ID,'APCA-API-SECRET-KEY':env.ALPACA_SECRET_KEY,Accept:'application/json'}
  },512000,deadline,now),
  openBroker:deadline=>openBroker(env,deadline,now,fetcher)
 });
 // The owner receives only the evaluated leader for its remaining freshness window.
 // Quotes are not stored, logged, ordered or sent to another user.
 return json(projectOwnerQuoteReview(result,now()));
}

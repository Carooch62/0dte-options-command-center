import {SPY_SMOKE,spySmokeDeadline} from './spy-quote-smoke-config.js';
import {openPilotBroker,resolvePilotContracts} from './production-pilot-broker.js';
import {verifyAccess} from './plaid-sync.js';

const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const reply=(status,code=200,extra={})=>Response.json({status},{status:code,headers:{...headers,...extra}});
const configured=env=>env.APP_ENV!=='preview'&&env.ROBINHOOD_CONNECTION_ENABLED==='true'&&
 env.ROBINHOOD_REDIRECT_URI===SPY_SMOKE.callback&&!!env.ROBINHOOD_CLIENT_ID&&!!env.ROBINHOOD_COORDINATOR;
async function claim(env){
 const owner=env.ROBINHOOD_COORDINATOR.get(env.ROBINHOOD_COORDINATOR.idFromName('private-robinhood-owner'));
 const response=await owner.fetch('https://credentials/spy-smoke-claim',{
  method:'POST',body:JSON.stringify({id:SPY_SMOKE.id})
 });
 return response.ok&&(await response.json()).claimed===true;
}
const positive=x=>(typeof x==='number'||(typeof x==='string'&&/^\d+(?:\.\d+)?$/.test(x)))&&
 Number.isFinite(Number(x))&&Number(x)>0;
function quoteTime(value){
 // Require an explicit zone and reject impossible dates that Date.parse rolls forward.
 if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value))return NaN;
 const day=value.slice(0,10),midnight=Date.parse(day+'T00:00:00Z');
 if(!Number.isFinite(midnight)||new Date(midnight).toISOString().slice(0,10)!==day)return NaN;
 return Date.parse(value);
}
// Project only non-sensitive test diagnostics. No raw quotes or provider errors leave the handler.
export function projectSpySmokeQuote(raw,id,now){
 const rows=Array.isArray(raw?.results)?raw.results:raw?.quotes;
 const actual=rows?.[0]?.quote?.instrument_id;
 if(!Array.isArray(rows)||rows.length!==1||typeof id!=='string'||!id||
    typeof actual!=='string'||actual.toLowerCase()!==id.toLowerCase())
  return 'QUOTE_IDENTITY_INCOMPLETE';
 const q=rows[0].quote,at=quoteTime(q.updated_at);
 if(!Number.isFinite(now)||!Number.isFinite(at)||at>now||now-at>60000)return 'QUOTE_RETURNED_TIME_UNVERIFIED';
 if(!positive(q.bid_price)||!positive(q.ask_price)||Number(q.bid_price)>Number(q.ask_price))
  return 'QUOTE_RETURNED_BOOK_INCOMPLETE';
 return 'FRESH_QUOTE_TRANSPORT_CONFIRMED';
}
function page(open){
 const nonce=crypto.randomUUID();
 const body='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
 '<title>Private SPY quote transport test</title><main><h1>Private SPY quote transport test</h1>'+
 '<p>One read-only request for SPY January 8, 2027 $720 call. This is not a trade suggestion.</p>'+
 (open?'<button id="run" type="button">Run the one-time test</button><p id="result" role="status"></p><p id="elapsed"></p>':
 '<p>The test is outside its approved regular-session window.</p>')+
 '<p>No orders, polling, credential refresh or quote storage.</p></main>'+
 (open?'<script nonce="'+nonce+'">const b=document.getElementById("run"),out=document.getElementById("result");'+
 'b.onclick=async()=>{if(b.disabled)return;b.disabled=true;out.textContent="Checking…";const start=performance.now();try{'+
 'const r=await fetch(location.pathname,{method:"POST",credentials:"same-origin",redirect:"error",cache:"no-store",headers:{"X-Requested-With":"SpyQuoteSmoke"}});'+
 'const d=await r.json();out.textContent=d.status||"TEST_UNAVAILABLE";}catch{out.textContent="TEST_UNAVAILABLE_DO_NOT_RETRY";}'+
 'finally{const ms=performance.now()-start;if(Number.isFinite(ms)&&ms>=0)'+
 'document.getElementById("elapsed").textContent="Browser elapsed time: "+Math.round(ms)+" ms (includes setup and network time).";}};</script>':'');
 return new Response(body,{headers:{...headers,'Content-Type':'text/html; charset=utf-8',
  'Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"}});
}
export async function handleSpyQuoteSmoke(request,env,{now=Date.now,verifyOwner=verifyAccess,claimOnce=claim,openBroker=openPilotBroker,config=SPY_SMOKE}={}){
 const url=new URL(request.url);
 if(url.origin!==SPY_SMOKE.origin||url.pathname!==SPY_SMOKE.path||url.search||url.hash||env.APP_ENV==='preview'||config.enabled!==true)
  return reply('NOT_FOUND',404);
 let owner=false;try{owner=await verifyOwner(request,env)===true;}catch{}
 if(!owner)return reply('PRIVATE_SIGN_IN_REQUIRED',401);
 if(request.method==='GET')return page(!!spySmokeDeadline(now(),config));
 if(request.method!=='POST'||request.headers.get('Origin')!==SPY_SMOKE.origin||
    request.headers.get('X-Requested-With')!=='SpyQuoteSmoke'||request.body!==null)return reply('INVALID_REQUEST',403);
 const start=now(),sessionEnd=spySmokeDeadline(start,config);
 if(!sessionEnd||!configured(env))return reply('TEST_NOT_AVAILABLE',409);
 const deadline=Math.min(sessionEnd,start+75000);
 const inTime=()=>Number.isFinite(now())&&now()<deadline&&!!spySmokeDeadline(now(),config);
 try{if(!inTime()||await claimOnce(env)!==true)return reply('TEST_ALREADY_USED_OR_UNAVAILABLE',409);}
 catch{return reply('TEST_ALREADY_USED_OR_UNAVAILABLE',409);}
 if(!inTime())return reply('TEST_EXPIRED',409);
 try{
  const call=await openBroker(env,deadline,now,fetch,'/spy-smoke-read-token');
  if(!inTime())throw Error();
  let quoted=false;
  const guarded=async(name,args)=>{
   if(!inTime()||!['get_option_chains','get_option_instruments','get_option_quotes'].includes(name))throw Error();
   if(name==='get_option_quotes'&&(quoted||!Array.isArray(args?.instrument_ids)||args.instrument_ids.length!==1))throw Error();
   if(name==='get_option_quotes')quoted=true;
   const result=await call(name,args);if(!inTime())throw Error();return result;
  };
  const matches=await resolvePilotContracts([SPY_SMOKE.contract],guarded,now);
  const match=matches?.[0],id=typeof match?.instrument?.id==='string'?match.instrument.id.toLowerCase():'';
  if(matches?.length!==1||match.status!=='EXACT_METADATA_MATCH'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))
   throw Error();
  const raw=await guarded('get_option_quotes',{instrument_ids:[id]});
  const receivedAt=now();
  if(!Number.isFinite(receivedAt)||receivedAt<start||receivedAt>=deadline)throw Error();
  return reply(projectSpySmokeQuote(raw,id,receivedAt));
 }catch{return reply('TEST_FAILED_NO_RETRY',502);}
}

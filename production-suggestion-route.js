// Private, explicit-click-only route. Disabled until independently approved.
import {prepareProductionSuggestion} from './production-quote-bridge.js';
const origin='https://0dte-options-command-center.h69htk56cq.workers.dev';
const path='/private/production-suggestion';
const publication='https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/main/data/market-dashboard.json';
const reply=(status,http=200)=>Response.json(status,{status:http,headers:{
 'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
async function boundedJSON(response,max) {
 if(!response.ok||!response.body||Number(response.headers.get('Content-Length'))>max)throw Error('unavailable');
 const reader=response.body.getReader(),decoder=new TextDecoder();let size=0,body='';
 try{for(;;){const {done,value}=await reader.read();if(done)break;
  size+=value.byteLength;if(size>max)throw Error('oversized');
  body+=decoder.decode(value,{stream:true});
 }return JSON.parse(body+decoder.decode());}
 finally{await reader.cancel().catch(()=>{});}
}
// Manual redirects work on the deployed Worker compatibility date. Never
// follow or return a redirect, especially with provider credentials attached.
async function fetchBoundedJSON(fetcher,url,options,max) {
 const response=await fetcher(url,{...options,redirect:'manual'});
 if(response.status>=300&&response.status<400){
  try{await response.body?.cancel();}catch{}
  throw Error('redirect blocked');
 }
 return boundedJSON(response,max);
}
export async function handleProductionSuggestion(request,env,{verifyOwner,openBroker,fetcher=fetch,now=Date.now}={}) {
 const url=new URL(request.url);
 // These flags are not evidence of provider consent. Set only after the
 // owner has obtained and reviewed written hosted-use permission.
 if(url.origin!==origin||url.pathname!==path||env.APP_ENV==='preview'||
    env.PRODUCTION_SUGGESTION_ROUTE_ENABLED!=='true'||env.ROBINHOOD_HOSTED_QUOTES_APPROVED!=='true')
  return reply({status:'ROUTE_DISABLED',suggestion:null},404);
 if(request.method!=='POST'||request.headers.get('Origin')!==origin||
    request.headers.get('X-Requested-With')!=='ProductionSuggestionReview')
  return reply({status:'INVALID_REQUEST',suggestion:null},403);
 let authorized=false;
 try{authorized=typeof verifyOwner==='function'&&await verifyOwner(request,env,now())===true;}catch{}
 if(!authorized)return reply({status:'PRIVATE_SIGN_IN_REQUIRED',suggestion:null},401);
 if(!env.ALPACA_KEY_ID||!env.ALPACA_SECRET_KEY||typeof openBroker!=='function')
  return reply({status:'CONFIGURATION_REQUIRED',suggestion:null},503);
 let input;try{input=await boundedJSON({ok:true,body:request.body,headers:request.headers},2048);}catch{
  return reply({status:'INVALID_SELECTION',suggestion:null},400);
 }
 const readPublication=async()=>fetchBoundedJSON(fetcher,publication+'?v='+now(),{
  cache:'no-store',cf:{cacheTtl:0},signal:AbortSignal.timeout(10000)},8000000);
 const readAlpacaPage=async query=>fetchBoundedJSON(fetcher,
  'https://paper-api.alpaca.markets/v2/options/contracts?'+new URLSearchParams(query),{
   headers:{'APCA-API-KEY-ID':env.ALPACA_KEY_ID,'APCA-API-SECRET-KEY':env.ALPACA_SECRET_KEY,Accept:'application/json'},
   cache:'no-store',signal:AbortSignal.timeout(10000)
  },512000);
 const result=await prepareProductionSuggestion(input,{now,readPublication,readAlpacaPage,openBroker:()=>openBroker(env)});
 return reply(result);
}

// Isolated direct transport: explicit on-demand use only after the hosted route is
// separately authorized and enabled. No polling, file access, storage or order calls.
import {directResolveRequest,directQuoteRequest,assembleDirectPoolPack} from './direct-pool-bridge.js';
import {preparePoolDisplay} from './alpaca-pool-display.js';
export async function collectDirectPool(pin, env){
 if(env?.enabled!==true||typeof env.request!=='function'||typeof env.now!=='function'||typeof env.current!=='function')return {status:'DIRECT_ROUTE_DISABLED'};
 const current=()=>env.current(pin)===true;
 const request=async(path,body)=>{
   if(!current())throw Error('SELECTION_CHANGED');
   const result=await env.request(path,body);
   if(!current())throw Error('SELECTION_CHANGED');
   return result;
 };
 try{
   if(!current())return {status:'SELECTION_CHANGED'};
   const resolution=await request('/private/plaid/robinhood/direct-resolve',directResolveRequest(pin,env.now()));
   const quotes=await request('/private/plaid/robinhood/direct-quotes',directQuoteRequest(pin,resolution,env.now()));
   const received=env.now();
   const pack=assembleDirectPoolPack(pin,resolution,quotes,received);
   if(!current())return {status:'SELECTION_CHANGED'};
   // Reuse the exact existing rank/display gates; never report partial pool as a pick.
   const result=preparePoolDisplay(pin,pack,received,env.now(),env.now);
   return current()?result:{status:'SELECTION_CHANGED'};
 }catch{return {status:'DIRECT_POOL_UNAVAILABLE'};}
}

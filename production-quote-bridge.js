// Owner-initiated production bridge. No scheduled calls, persistence or orders.
// This module is not authorization. Its HTTP caller must authenticate the owner
// and independently establish written permission for hosted Robinhood data use.
import {collectAlpacaIdentities} from './emergency-alpaca-identities.js';
import {resolvePilotContracts} from './production-pilot-broker.js';
import {evaluateProductionSuggestion,isProductionQuoteShape} from './production-suggestion-evaluator.js';
import {dataStatus} from './dashboard-logic.js';
import {millis} from './robinhood-review.js';

function nyDay(now){const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now)).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day;}
const fail=status=>({status,suggestion:null});
const fields=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&
 Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const num=v=>typeof v==='number'||typeof v==='string'&&v.trim()!==''?Number(v):NaN;
const same=(a,b)=>a?.ticker===b?.ticker&&a?.expiry===b?.expiry&&a?.side===b?.side&&num(a?.strike)===num(b?.strike);
function selection(input) {
 if(!fields(input,['scan_id','generated_at','ticker','mode','range','theta'])||
    typeof input.scan_id!=='string'||!input.scan_id||input.scan_id.length>100||/^test[-_]/i.test(input.scan_id)||
    !Number.isFinite(millis(input.generated_at))||!/^[A-Z][A-Z0-9.-]{0,9}$/.test(input.ticker||'')||
    !['today','week'].includes(input.mode)||!fields(input.range,['ask_min','ask_max'])||
    !Number.isFinite(num(input.range.ask_min))||!Number.isFinite(num(input.range.ask_max))||
    num(input.range.ask_min)<0||num(input.range.ask_max)<num(input.range.ask_min)||num(input.range.ask_max)>10000||
    !['prefer','off','cap'].includes(input.theta?.mode)||
    input.theta.mode==='cap'&&(!fields(input.theta,['mode','max_pct'])||![5,10,20].includes(num(input.theta.max_pct)))||
    input.theta.mode!=='cap'&&!fields(input.theta,['mode']))return null;
 return structuredClone(input);
}
function current(input,snapshot,now) {
 if(!snapshot||snapshot.scan_id!==input.scan_id||snapshot.generated_at!==input.generated_at||
    snapshot.market_session!=='OPEN'||!Array.isArray(snapshot.candidates))return null;
 const today=nyDay(now);
 if(snapshot.market_date!==today)return null;
 const rows=snapshot.candidates.filter(x=>x.ticker===input.ticker),row=rows.length===1?rows[0]:null;
 const c=row?.qualification_checks,bar=millis(row?.bar_end),generated=millis(snapshot.generated_at),
       open=millis(snapshot.session_open_at),close=millis(snapshot.session_close_at);
 if(!row||dataStatus(row,snapshot,now)||![bar,generated,open,close,now].every(Number.isFinite)||
    open>bar||bar>generated||generated>now||now>=close||row.bar_complete!==true||
    row.trigger_crossed!==true||row.setup_qualified!==true||!['TRIGGERED','CONFIRMED'].includes(row.execution_state)||
    !['UP','DOWN'].includes(row.direction)||!(num(row.price)>0)||!Number.isFinite(num(row.price))||
    c?.current_session_data!==true||c.direction_confirmed!==true||c.catalyst_confirmed!==true||
    !(c.momentum_confirmed===true||c.acceleration_confirmed===true)||
    !Array.isArray(row.qualification_reasons)||row.qualification_reasons.length)return null;
 return {row,deadline:Math.min(bar+480000,generated+480000,close)};
}
function instrumentsFor(contracts,results,now) {
 if(!Array.isArray(results)||results.length!==contracts.length)return null;
 const ids=new Set(),out=[];
 for(let n=0;n<contracts.length;n++){
  const c=contracts[n],r=results[n],i=r?.instrument,id=typeof i?.id==='string'?i.id.toLowerCase():'';
  if(r?.status!=='EXACT_METADATA_MATCH'||!same(c,r.contract)||!uuid.test(id)||ids.has(id)||
     i?.chain_symbol!==c.ticker||i.expiration_date!==c.expiry||i.type!==c.side||num(i.strike_price)!==num(c.strike)||
     i.state!=='active'||i.tradability!=='tradable'||i.underlying_type!=='equity'||num(i.trade_value_multiplier)!==100||
     !(millis(i.sellout_datetime)>now))return null;
  ids.add(id);out.push({...i,id});
 }
 return out;
}
function quotePack(raw,instruments,scanId,received) {
 const rows=Array.isArray(raw?.results)?raw.results:raw?.quotes;
 if(!Array.isArray(rows)||rows.length!==instruments.length||rows.length>20)return null;
 const byId=new Map(instruments.map(i=>[i.id,i])),seen=new Set(),observations=[];
 const allowed=['instrument_id','bid_price','ask_price','bid_size','ask_size','delta','theta','gamma','volume','open_interest','updated_at'];
 for(const row of rows){
  const q=row?.quote;
  if(!isProductionQuoteShape(q))return null;
  const id=q.instrument_id.toLowerCase(),i=byId.get(id);
  if(!i||seen.has(id))return null;
  seen.add(id);
  const quote=Object.fromEntries(allowed.filter(k=>['string','number'].includes(typeof q[k])).map(k=>[k,q[k]]));
  quote.instrument_id=id;
  observations.push({scan_id:scanId,session_status:'open',selection:'authorized_production_on_demand',
    instrument:i,quote,received_at:new Date(received).toISOString()});
 }
 return {format:'robinhood-research-v1',coverage_mode:'observations_only',retrieved_at:new Date(received).toISOString(),
   accounts:[],bars:[],observations};
}
// Dependencies are server-owned capabilities, never read from the request body.
// Opening the broker is deliberately deferred until full Alpaca discovery succeeds.
export async function prepareProductionSuggestion(raw,env={}) {
 const input=selection(raw),clock=env.now||Date.now;
 if(!input||['readPublication','readAlpacaPage','openBroker','claimPilot'].some(k=>typeof env[k]!=='function')||!Number.isFinite(env.pilotDeadline))return fail('INVALID_SELECTION');
 let snapshot,initial;
 try{snapshot=await env.readPublication(Math.min(env.pilotDeadline,clock()+10000));initial=current(input,snapshot,clock());}catch{return fail('SCAN_UNAVAILABLE');}
 if(!initial)return fail('STOCK_NOT_QUALIFIED_OR_CURRENT');
 const {row,deadline}=initial;
 const requestDeadline=Math.min(deadline,clock()+75000,env.pilotDeadline);
 if(clock()>=requestDeadline)return fail('SCAN_CHANGED_OR_EXPIRED');
 try{if(await env.claimPilot()!==true)return fail('PILOT_ALREADY_USED_OR_EXPIRED');}catch{return fail('PILOT_ALREADY_USED_OR_EXPIRED');}
 if(clock()>=requestDeadline)return fail('SCAN_CHANGED_OR_EXPIRED');
 const samePublication=async()=>{
  if(clock()>requestDeadline)return false;
  try{const s=await env.readPublication(requestDeadline),c=current(input,s,clock());
   return clock()<requestDeadline&&!!c&&c.row.bar_end===row.bar_end&&c.row.direction===row.direction&&num(c.row.price)===num(row.price);
  }catch{return false;}
 };
 const identity=Object.freeze({ticker:input.ticker,direction:row.direction,price:num(row.price),marketDate:snapshot.market_date,mode:input.mode});
 let discovery;
 try{
  discovery=await collectAlpacaIdentities(identity,{enabled:true,current:()=>clock()<=requestDeadline,
   readPage:q=>env.readAlpacaPage(q,requestDeadline)});
 }catch{return fail('DISCOVERY_INCOMPLETE');}
 if(discovery?.status!=='DISCOVERY_COMPLETE'||!discovery.complete||!Array.isArray(discovery.contracts))return fail('DISCOVERY_INCOMPLETE');
 if(!discovery.contracts.length)return fail('NO_DISCOVERED_CONTRACT');
 const discoveredAt=new Date(clock()).toISOString();
 if(!await samePublication())return fail('SCAN_CHANGED_OR_EXPIRED');
 let call;
 try{call=await env.openBroker(requestDeadline);}catch{return fail('BROKER_AUTHORIZATION_REQUIRED');}
 if(typeof call!=='function')return fail('BROKER_AUTHORIZATION_REQUIRED');
 let instruments,pack;
 try{
  const contracts=discovery.contracts.map(({ticker,expiry,side,strike})=>({ticker,expiry,side,strike}));
  // Enforce the same bound at the broker boundary, independent of discovery.
  if(contracts.length<1||contracts.length>20)return fail('DISCOVERY_INCOMPLETE');
  const guardedCall=async(name,args)=>{
   if(!['get_option_chains','get_option_instruments','get_option_quotes'].includes(name)||clock()>=requestDeadline)throw Error('selection expired');
   const value=await call(name,args);if(clock()>=requestDeadline)throw Error('selection expired');return value;
  };
  const matches=await resolvePilotContracts(discovery.contracts,guardedCall,clock);
  instruments=instrumentsFor(contracts,matches,clock());
  if(!instruments)return fail('BROKER_IDENTITY_INCOMPLETE');
  if(!await samePublication())return fail('SCAN_CHANGED_OR_EXPIRED');
  if(clock()>requestDeadline)return fail('SCAN_CHANGED_OR_EXPIRED');
  const rawQuotes=await guardedCall('get_option_quotes',{instrument_ids:instruments.map(i=>i.id)});
  pack=quotePack(rawQuotes,instruments,input.scan_id,clock());
  if(!pack)return fail('QUOTE_COVERAGE_INCOMPLETE');
 }catch{return fail('BROKER_UNAVAILABLE');}
 if(!await samePublication())return fail('SCAN_CHANGED_OR_EXPIRED');
 const checked=clock();
 const result=evaluateProductionSuggestion({snapshot,ticker:input.ticker,mode:input.mode,range:input.range,theta:input.theta,
  discovery:{...discovery,scan_id:input.scan_id,generated_at:input.generated_at,ticker:input.ticker,
   direction:row.direction,mode:input.mode,discovered_at:discoveredAt},pack},checked);
 // A complete, valid book can prove transport even if no contract passes
 // the user's price/Greeks filters. It is not strategy or performance credit.
 if(result.status==='NO_CONTRACT_PASSED'&&Number.isInteger(result.checked)&&result.checked===discovery.contracts.length)
  return {status:'TECHNICAL_PASS_NO_FILTER_MATCH',suggestion:null,checked:result.checked};
 if(result.status!=='SUGGESTION_FOR_REVIEW')return fail(result.status);
 if(checked>result.valid_until)return fail('QUOTE_COVERAGE_INCOMPLETE');
 // Return only the evaluated leader, never the full provider payload or account data.
 return result;
}

export function pilotCandidate(snapshot,now=Date.now(),mode='today'){
 if(!Array.isArray(snapshot?.candidates)||!['today','week'].includes(mode))return null;
 for(const row of snapshot.candidates){
  const input=selection({scan_id:snapshot.scan_id,generated_at:snapshot.generated_at,ticker:row.ticker,mode,
   range:{ask_min:.10,ask_max:1},theta:{mode:'prefer'}});
  if(input&&current(input,snapshot,now))return {scan_id:input.scan_id,generated_at:input.generated_at,ticker:input.ticker,mode};
 }
 return null;
}

// Synthetic fixtures only. No credentials, network calls, accounts or real quotes.
import {prepareProductionSuggestion} from './production-quote-bridge.js';
import {handleProductionSuggestion} from './production-suggestion-route.js';
const now=Date.parse('2026-12-30T17:30:00Z');
export const scenarios=['fresh','missing_quote','stale_quote','wrong_identity','unqualified','route_disabled'];
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
const chain='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',strikes=[99,100];
const occ=k=>'DEMO261230C'+String(k*1000).padStart(8,'0');
function metadata(k){return {id:'synthetic-'+k,symbol:occ(k),underlying_symbol:'DEMO',root_symbol:'DEMO',
 type:'call',status:'active',style:'american',expiration_date:'2026-12-30',strike_price:String(k),
 tradable:true,size:'100',multiplier:'100',underlying_asset_id:'synthetic-asset',
 deliverables:[{type:'equity',symbol:'DEMO',asset_id:'synthetic-asset',amount:'100',allocation_percentage:'100',delayed_settlement:false}]};}
function instrument(k){return {id:ids[strikes.indexOf(k)],chain_id:chain,chain_symbol:'DEMO',
 expiration_date:'2026-12-30',type:'call',strike_price:String(k),trade_value_multiplier:'100',
 state:'active',tradability:'tradable',sellout_datetime:'2026-12-30T20:59:00Z',underlying_type:'equity'};}
export async function runSyntheticScenario(scenario){
 if(!scenarios.includes(scenario))return {status:'UNKNOWN_SCENARIO',suggestion:null};
 if(scenario==='route_disabled'){
  const request=new Request('https://0dte-options-command-center.h69htk56cq.workers.dev/private/production-suggestion',
   {method:'POST',headers:{Origin:'https://0dte-options-command-center.h69htk56cq.workers.dev'}});
  const r=await handleProductionSuggestion(request,{APP_ENV:'preview'},{verifyOwner:()=>{throw Error('unexpected');}});
  return {status:(await r.json()).status,suggestion:null};
 }
 const snapshot={scan_id:'synthetic-preview',generated_at:'2026-12-30T17:28:00Z',market_date:'2026-12-30',
  market_session:'OPEN',session_open_at:'2026-12-30T14:30:00Z',session_close_at:'2026-12-30T21:00:00Z',
  candidates:[{ticker:'DEMO',price:100,direction:'UP',bar_complete:true,bar_end:'2026-12-30T17:25:00Z',
   trigger_crossed:true,setup_qualified:scenario!=='unqualified',execution_state:'TRIGGERED',
   qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:true},qualification_reasons:[]}]};
 const input={scan_id:snapshot.scan_id,generated_at:snapshot.generated_at,ticker:'DEMO',mode:'today',
  range:{ask_min:.1,ask_max:1},theta:{mode:'prefer'}};
 const result=await prepareProductionSuggestion(input,{now:()=>now,readPublication:async()=>structuredClone(snapshot),
  readAlpacaPage:async()=>({option_contracts:strikes.map(metadata),next_page_token:null}),
  openBroker:async()=>async(name,args)=>{
   if(name==='get_option_chains')return {chains:[{id:chain,expiration_dates:['2026-12-30']}]};
   if(name==='get_option_instruments'){
    const i=instrument(Number(args.strike_price));if(scenario==='wrong_identity')i.chain_symbol='OTHER';
    return {instruments:[i],next:null};
   }
   if(name==='get_option_quotes'){
    const rows=args.instrument_ids.map(id=>({quote:{instrument_id:id,bid_price:.49,ask_price:.50,
      bid_size:10,ask_size:12,delta:.4,theta:-.02,volume:100,
      updated_at:scenario==='stale_quote'?'2026-12-30T17:20:00Z':'2026-12-30T17:29:50Z'}}));
    if(scenario==='missing_quote')rows.pop();return {results:rows};
   }
   throw Error('Unexpected mock operation');
  }});
 return {status:result.status,suggestion:result.suggestion?{
   contract_id:result.suggestion.contract_id,side:result.suggestion.side,strike:result.suggestion.strike,
   expiry:result.suggestion.expiry,bid:result.suggestion.bid,ask:result.suggestion.ask,
   delta:result.suggestion.delta}:null};
}

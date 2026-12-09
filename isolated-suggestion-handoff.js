import {validIsolatedRevision} from './private-candidates.js';
import {askInRange,quoteBatchAskRange} from './contract-ask-range.js?v=20261209-uncapped-qa';
// Test-only capture adapter. The renderer supplies the same object it displayed;
// this code never picks, ranks or substitutes another contract.
const instant=v=>typeof v==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/.test(v)?Date.parse(v):NaN;
const version='isolated-private-top-v1';
export const SUGGESTION_MINUTES=Object.freeze([5,10,15]);
// Same inclusive windows in the browser and offline freezer.
export function suggestionIntradayWindows(decision,close,deadline){
 if(!Number.isFinite(decision)||!Number.isFinite(close)||!(Number.isFinite(deadline)||deadline===-Infinity))return [];
 return SUGGESTION_MINUTES.flatMap(minutes=>{
  const from=decision+minutes*60_000,to=Math.min(from+60_000,close-1,deadline-1);
  return from<=to?[{key:String(minutes),from:new Date(from).toISOString(),to:new Date(to).toISOString()}]:[];
 });
}
export function displayedSuggestionWindows(payload){
 const rendered=instant(payload?.display?.rendered_at),received=instant(payload?.quote?.received_at);
 if(!Number.isFinite(rendered)||!Number.isFinite(received))return [];
 return suggestionIntradayWindows(Math.max(rendered,received),instant(payload?.display?.session?.close_at),instant(payload?.trade_by));
}
export function makeSuggestionHandoff({batch,winner,context,observations,displayAsk,build,renderedAt}){
 const range=quoteBatchAskRange(batch);
 const time=instant(renderedAt),generated=instant(batch?.generated_at),bar=instant(context?.bar_end);
 const open=instant(batch?.session_open_at),close=instant(batch?.session_close_at);
 if(build?.environment!=='isolated_test'||typeof build?.build_sha!=='string'||!(/^[a-f0-9]{40}$/).test(build.build_sha)||
  batch?.environment!=='isolated_test'||!validIsolatedRevision(batch?.scan_revision)||batch?.market_session!=='OPEN'||!/^test-[A-Za-z0-9_-]+$/.test(batch?.scan_id||'')||
  context?.scan_id!==batch.scan_id||context?.setup_qualified!==true||context.bar_complete!==true||
  !['TRIGGERED','CONFIRMED'].includes(context.execution_state)||
  ![time,generated,bar,open,close].every(Number.isFinite)||!(open<=bar&&bar<=generated&&generated<=time&&time<close)||
  time-bar>480000||time-generated>480000||winner?.status!=='QUOTE_CHECK_PASSED'||
  winner.delta_check!=='PREFERRED_RANGE'||!askInRange(winner.ask,range)||
  typeof displayAsk!=='number'||!Number.isFinite(displayAsk)||displayAsk!==Number(winner.ask.toFixed(2))||!askInRange(displayAsk,range)||
  winner.metadata_multiplier!==100||!Number.isSafeInteger(winner.ask_size)||winner.ask_size<1||
  !(Number.isFinite(winner.bid)&&winner.bid>0&&winner.bid<=winner.ask)) return null;
 const observed=instant(winner.observed_at),received=instant(winner.received_at);
 if(![observed,received].every(Number.isFinite)||!(observed<=received&&received<=time)||time-observed>60000) return null;
 const rows=(batch.candidates||[]).flatMap(row=>(row.options||[])
  .filter(option=>(option.contract_id||`${row.ticker} ${option.strike} ${option.side} ${option.expiry}`)===winner.contract)
  .map(option=>({...option,ticker:row.ticker})));
 if(rows.length!==1)return null;
 const x=rows[0],dir=x.side==='call'?'UP':x.side==='put'?'DOWN':null;
 if(!dir||context.direction!==dir||!Number.isInteger(context.dte)||context.dte<0||context.dte>14)return null;
 const exact=observations.filter(o=>o.instrument?.id===winner.instrument_id&&o.quote?.instrument_id===winner.instrument_id&&
  o.instrument?.chain_symbol===x.ticker&&o.instrument?.expiration_date===x.expiry&&o.instrument?.type===x.side&&
  Number(o.instrument?.strike_price)===Number(x.strike)&&o.received_at===winner.received_at&&o.quote?.updated_at===winner.observed_at);
 if(!exact.length||new Set(exact.map(o=>o.instrument.sellout_datetime)).size!==1)return null;
 const trade_by=exact[0].instrument.sellout_datetime;
 if(!(instant(trade_by)>time))return null;
 const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(open));
 return {display:{cohort:'ISOLATED_DISPLAY',scan_id:batch.scan_id,scan_revision:batch.scan_revision,build_sha:build.build_sha,rank_version:version,
  generated_at:batch.generated_at,bar_end:context.bar_end,rendered_at:renderedAt,session:{date,open_at:batch.session_open_at,close_at:batch.session_close_at},
  bar_complete:true,setup_qualified:true,stock_state:context.execution_state,direction:dir,rank:1,display_label:'DELTA_SCREENED',
  displayed_ask:displayAsk,contract:{ticker:x.ticker,expiry:x.expiry,side:x.side,strike:Number(x.strike)},
  filters:{...range,expiry_window:'0_14_research',theta_limit_pct:null,prefer_low_theta:false}},
  quote:{contract_id:winner.contract,source:'Robinhood Quotes',multiplier:100,quote_check:winner.status,
   observed_at:winner.observed_at,received_at:winner.received_at,bid:winner.bid,ask:winner.ask,
   bid_size:winner.bid_size??null,ask_size:winner.ask_size},
  trade_by,future_sessions:[],round_trip_fees_per_contract:null};
}

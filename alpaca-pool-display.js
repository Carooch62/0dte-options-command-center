// Isolated, local-only prospective display. Never infer a pool from a selected quote.
import {buildDiscoveryHandoff} from './alpaca-discovery-handoff.js';
import {reviewDiscoveredPool} from './alpaca-research-rank.js';
import {normalizeAskRange} from './contract-ask-range.js';
import {candidateQuotes} from './candidate-quotes.js';
import {makeSuggestionHandoff,displayedSuggestionWindows} from './isolated-suggestion-handoff.js';
import {millis} from './robinhood-review.js';

export function pinPool({batch,stock,discovery,symbol,mode,range,build},at){
 const h=buildDiscoveryHandoff(batch,stock,discovery,symbol,mode,at);
 const prices=normalizeAskRange(range);
 if(!prices||!h.complete||!h.offers.length||h.offers.length!==discovery.identified||
    h.offers.length!==discovery.contracts.length||!/^[a-f0-9]{40}$/.test(build)||
    !Number.isFinite(millis(discovery.scan.discovered_at)))throw Error('Incomplete selection');
 const row=stock.candidates.find(x=>x.ticker===symbol);
 if(row.qualification_checks?.catalyst_confirmed!==true||row.qualification_checks.current_session_data!==true||
    row.qualification_checks.direction_confirmed!==true||
    !(row.qualification_checks.momentum_confirmed===true||row.qualification_checks.acceleration_confirmed===true)||
    !Array.isArray(row.qualification_reasons)||row.qualification_reasons.length)throw Error('Unconfirmed trigger');
 const options=h.offers.map(({occ_symbol,expiry,side,strike})=>({contract_id:occ_symbol,expiry,side,strike}));
 const manifest={format:'isolated-pool-request-v1',source:'isolated_test',scan_id:h.scan_id,
  scan_revision:h.scan_revision,generated_at:h.generated_at,requested_at:new Date(at).toISOString(),
  candidates:[{ticker:symbol,options}]};
 return {batch,stock,discovery,symbol,mode,range:prices,build,row,at,manifest,options,deadline:h.deadline};
}

export function preparePoolDisplay(pin,file,importedAt,now,clock=()=>now){
 const {batch,stock,discovery,symbol,mode,range,build,row,at,options}=pin;
 const result=reviewDiscoveredPool(batch,stock,discovery,file,symbol,mode,range,now);
 if(!result.researchLeader)return {status:result.status};
 const obs=file.observations;
 if(!(at<=importedAt&&importedAt<=now)||obs.some(o=>!(at<=millis(o.received_at)&&
    millis(o.received_at)<=millis(file.retrieved_at)&&millis(file.retrieved_at)<=importedAt&&
    (typeof o.quote.volume==='number'||typeof o.quote.volume==='string'&&/^\d+$/.test(o.quote.volume))&&
    Number.isSafeInteger(Number(o.quote.volume)))))
  return {status:'INVALID_RECEIPT_OR_VOLUME'};
 const option=options.find(x=>x.contract_id===result.researchLeader.occ_symbol);
 // Use the exact winner already selected by the shared ranking function. Adapt
 // its OCC label to the existing capture tool's canonical contract identity.
 const {side,strike,expiry}=option;
 const projection={...batch,candidates:[{ticker:symbol,options:[{side,strike,expiry}]}]};
 const [winner]=candidateQuotes(projection,obs,now);
 const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 const context={...row,scan_id:batch.scan_id,dte:(Date.parse(expiry)-Date.parse(date))/86400000};
 const payload=makeSuggestionHandoff({batch:projection,winner,context,observations:obs,displayAsk:winner.ask,
  build:{environment:'isolated_test',build_sha:build},renderedAt:new Date(now).toISOString()});
 if(!payload||winner.ask!==result.researchLeader.ask||winner.observed_at!==result.researchLeader.observed_at)
  return {status:'ENTRY_UNAVAILABLE'};
 const d=payload.display;
 d.rank_version='isolated-alpaca-pool-v1';
 d.filters={...range,expiry_window:mode,theta_limit_pct:null,prefer_low_theta:row.prefer_low_theta===true};
 d.pool_size=options.length;
 d.source_commit=discovery.scan.source_commit;
 d.discovered_at=discovery.scan.discovered_at;
 d.requested_at=pin.manifest.requested_at;
 const validUntil=Math.min(pin.deadline,millis(batch.session_close_at)-1,
  ...obs.flatMap(o=>[millis(o.quote.updated_at)+60000,millis(o.instrument.sellout_datetime)-1]));
 // Stamp the visible result after the quote and rank checks. Never refresh
 // this time on a tick, export or later inspection.
 const renderTime=clock();
 if(renderTime<now||renderTime>validUntil)return {status:'EXPIRED'};
 d.rendered_at=new Date(renderTime).toISOString();
 const windows=displayedSuggestionWindows(payload);
 const et=stamp=>new Date(stamp).toLocaleTimeString('en-US',{timeZone:'America/New_York',hour12:false});
 const times=windows.map(w=>'+'+w.key+' '+et(w.from)+'–'+et(w.to)).join(', ');
 const label='Research rank 1 · '+symbol+' '+expiry+' $'+strike+' '+side+' · '+options.length+
  ' checked · bid $'+winner.bid.toFixed(2)+' × '+winner.bid_size+' · ask $'+winner.ask.toFixed(2)+' × '+winner.ask_size+
  ' · delta '+winner.delta+' · ask filter $'+range.ask_min.toFixed(2)+'–$'+range.ask_max.toFixed(2)+
  ' · '+(times?'Checkpoints ET (minutes) '+times:'No checkpoint before cutoff')+'.';
 return {status:'DISPLAY',label,payload,validUntil};
}

// A single-use pin binds the whole set and filters before any quote is read.
// Timer ticks can invalidate the display, never move its original timestamp.
export function mountPoolDisplay(el,env,context,visible){
 const button=el('pool-pin'),input=el('pool-file'),save=el('pool-export'),output=el('pool-result');
 if(!button||!input||!save||!output)return {reset(){},tick(){}};
 let pin=null,picker,display=null,reading=false;
 function reset(message=''){
  pin=display=null;reading=false;
  save.disabled=input.disabled=true;
  input.value='';output.textContent=message;
 }
 const current=()=>{
  const c=context(),prices=normalizeAskRange(c.range);
  return pin&&c.batch===pin.batch&&c.stock===pin.stock&&c.discovery===pin.discovery&&
   c.symbol===pin.symbol&&c.mode===pin.mode&&prices?.ask_min===pin.range.ask_min&&
   prices?.ask_max===pin.range.ask_max&&c.build===pin.build;
 };
 function tick(){
  const now=env.now(),c=context();
  button.disabled=true;
  if(c.discovery){
   try{
    const candidate=pinPool(c,now);
    button.disabled=false;
    const label='Download complete list ('+candidate.options.length+')';
    if(button.textContent!==label)button.textContent=label;
   }catch{button.textContent='Complete list unavailable for this selection';}
  }else button.textContent='Download complete list';
  if(pin&&(button.disabled||!current()||now<pin.at||now>pin.deadline||
    (display&&(!(now<=display.validUntil)||now<millis(display.payload.display.rendered_at)||
     output.textContent!==display.label))))reset('Selection changed or expired. Start again with current evidence.');
 }
 button.onclick=()=>{
  reset();tick();
  if(button.disabled)return;
  try{
   pin=pinPool(context(),env.now());
   env.download(pin.manifest,'pool');
   input.disabled=false;
   output.textContent='Waiting for '+pin.options.length+' exact quote(s) collected after this download.';
  }catch{reset('Could not pin a complete eligible set.');}
 };
 input.onclick=e=>{
  tick();picker=pin;
  if(input.disabled)e?.preventDefault();
 };
 input.oncancel=()=>{picker=undefined;};
 input.onchange=async()=>{
  const file=input.files?.[0],opened=picker;
  picker=undefined;input.value='';tick();
  if(!file||!pin||reading||display||(opened!==undefined&&opened!==pin))return;
  const original=pin,imported=env.now();
  reading=true;input.disabled=true;
  try{
   if(file.size>1000000)throw Error();
   const data=JSON.parse(await file.text());
   tick();
   if(pin!==original)return;
   if(!visible())return reset('Keep the test page visible during the import.');
   const result=preparePoolDisplay(pin,data,imported,env.now(),env.now);
   if(result.status!=='DISPLAY')return reset(result.status==='NO_CONTRACT_PASSED'?
    'No contract passed the research filters.':'No rank. Check coverage, identity, quote quality and timestamps.');
   output.textContent=result.label;
   display=result;save.disabled=false;tick();
  }catch{if(pin===original)reset('Could not verify the complete quote file.');}
 };
 save.onclick=()=>{
  tick();
  if(display&&!save.disabled&&visible())env.download(display.payload,'handoff');
 };
 return {reset,tick};
}

import {isolatedPacketLoader} from './private-candidates.js';
import {scanIsFresh,quoteSubjects,exactQuoteRequestFile,acceptOnDemandQuotePack,reviewOnDemandQuote} from './on-demand-option-quote.js';

const labels={
 SCAN_NOT_CURRENT:'Load a fresh test scan',NO_EXACT_SELECTION:'Select the exact contract',BAR_NOT_CURRENT:'The stock bar is no longer current',
 QUOTE_NOT_IMPORTED:'No quote imported for review',QUOTE_NOT_VERIFIED:'Quote not verified',FRESH_QUOTE_MATCHED:'Fresh imported quote matched'};
export function mountOnDemandQuotePanel(doc,env){
 if(env.hostname!=='0dte-options-command-center-test.h69htk56cq.workers.dev')return;
 const el=id=>doc.getElementById(id);
 const select=el('contract'), input=el('quotes'), btn=el('load'), download=el('download');
 el('availability').hidden=true;el('module').hidden=false;
 let batch=null,evidence=null,busy=false,importVersion=0;
 const load=isolatedPacketLoader(async path=>{
  const reply=await env.fetch(path,{cache:'no-store',signal:AbortSignal.timeout(12000)});
  if(!reply.ok)throw Error('No current isolated regular-session scan is available.');
  return reply.json();
 },env.now);
 const txt=(id,s)=>{const target=el(id);if(target.textContent!==s)target.textContent=s;};
 function render(){
  const res=reviewOnDemandQuote(batch,select.value,evidence,env.now());
  const fresh=scanIsFresh(batch,env.now());
  input.disabled=busy||!fresh||!select.value;
  download.disabled=busy||!fresh||!select.value||res.status==='BAR_NOT_CURRENT';
  txt('result',labels[res.status]);
  el('details').hidden=!res.quote&&!res.reasons;
  txt('clocks',res.quote?`Provider time ${res.quote.observed_at}; receipt ${res.quote.received_at}. Delta group: ${res.quote.delta_check}. A separate Greek timestamp is not supplied.`:
   (res.reasons||[]).map(s=>s.toLowerCase().replaceAll('_',' ')).join(' · '));
  txt('book',res.quote?`Bid $${res.quote.bid.toFixed(2)} × ${res.quote.bid_size} · Ask $${res.quote.ask.toFixed(2)} × ${res.quote.ask_size} · Delta ${res.quote.delta} · Theta ${res.quote.theta}`:'');
 }
 btn.onclick=async()=>{
  if(busy)return;
  busy=true;btn.disabled=true;importVersion++;evidence=null;input.value='';render();
  txt('import-status','');txt('scan-status','Loading latest isolated scan…');
  try{
   const next=await load(batch);if(!scanIsFresh(next,env.now()))throw Error('No current isolated regular-session scan is available.');
   batch=next;const opts=quoteSubjects(batch);
   const option=(v,t)=>{const o=doc.createElement('option');o.value=v;o.textContent=t;return o;};
   select.replaceChildren(option('','Choose a contract'),...opts.map(x=>option(x.selector,`${x.ticker} · ${x.expiry} · ${x.side.toUpperCase()} ${x.strike}`)));
   select.disabled=!opts.length;
   txt('scan-status',`Scan ${batch.scan_id} · ${opts.length} available in the bounded test batch.`);
  }catch{
   batch=null;select.replaceChildren();select.disabled=true;txt('scan-status','No current matching isolated scan is available. Try again during market hours.');
  }finally{busy=false;btn.disabled=false;render();}
 };
 select.onchange=()=>{importVersion++;evidence=null;input.value='';txt('import-status','');render();};
 download.onclick=()=>{
  try{const file=exactQuoteRequestFile(batch,select.value,env.now());env.download(file);}
  catch(e){txt('scan-status',e.message);render();}
 };
 input.onchange=async()=>{
  const file=input.files?.[0];if(!file)return;
  const version=++importVersion;evidence=null;render();
  try{
   if(file.size>5_000_000)throw Error('Select a quote-only file under 5 MB.');
   const imported=acceptOnDemandQuotePack(JSON.parse(await file.text()));
   if(version!==importVersion)return;
   evidence=imported;txt('import-status','Quote file loaded locally. Nothing was uploaded.');
  }catch{
   if(version!==importVersion)return;
   txt('import-status','Could not read a quote-only file. Export a new one from the signed-in Quotes page.');
  }finally{if(version===importVersion)render();}
 };
 // Only reevaluate local freshness; never fetch or poll in the background.
 env.setInterval(render,1000);
 render();
}
if(typeof window!=='undefined')mountOnDemandQuotePanel(document,{
 hostname:location.hostname,fetch:(...args)=>fetch(...args),now:Date.now,setInterval:(...args)=>setInterval(...args),
 download(file){const url=URL.createObjectURL(new Blob([JSON.stringify(file,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='isolated-exact-contract.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
});

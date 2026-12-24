import {mountPoolDisplay} from './alpaca-pool-display.js';
import {reviewManualFallback} from './manual-quote-fallback.js';
import {buildDiscoveryHandoff,reviewDiscoveryHandoff,discoveryQuoteRequest,buildTechnicalHandoff,technicalQuoteRequest,reviewTechnicalHandoff} from './alpaca-discovery-handoff.js?v=20261223-purpose';
import {isolatedPacketLoader} from './private-candidates.js';
import {scanIsFresh,stockBarDeadline,quoteSubjects,exactQuoteRequestFile,acceptOnDemandQuotePack,reviewOnDemandQuote} from './on-demand-option-quote.js';

const labels={
 SCAN_NOT_CURRENT:'Load a fresh test scan',NO_EXACT_SELECTION:'Select the exact contract',BAR_NOT_CURRENT:'The stock bar is no longer current',
 QUOTE_NOT_IMPORTED:'No quote imported for review',QUOTE_NOT_VERIFIED:'Quote not verified',FRESH_QUOTE_MATCHED:'Fresh imported quote matched'};
// Only fixed descriptions may reach the in-tab timeline. Never copy provider fields.
const quoteReasons={
 WIDE_SPREAD:'bid–ask spread exceeds the allowed limit',
 STALE_QUOTE:'quote older than 60 seconds', INVALID_QUOTE_CLOCK:'inconsistent quote timestamps',
 QUOTE_PREDATES_SCAN:'quote predates the scan', INVALID_BOOK:'invalid bid or ask',
 MISSING_OR_ZERO_SIZE:'missing or zero bid or ask size', SIGNED_DELTA_UNAVAILABLE:'delta unavailable',
 THETA_UNAVAILABLE:'theta unavailable', QUOTE_ID_MISMATCH:'quote identity mismatch',
 NONSTANDARD_OR_UNKNOWN_MULTIPLIER:'nonstandard or unknown multiplier',
 CONTRACT_NOT_ACTIVE:'inactive contract', DEADLINE_UNKNOWN_OR_PASSED:'unknown or expired contract deadline',
 CONFLICTING_QUOTE_OBSERVATIONS:'conflicting observations', AMBIGUOUS_CONTRACT:'ambiguous contract',
 NO_CONTRACT_MATCH:'no matching contract', QUOTE_NOT_TIED_TO_THIS_SCAN:'quote belongs to another scan'
};
const describeReasons=keys=>keys.filter(k=>Object.hasOwn(quoteReasons,k)).map(k=>quoteReasons[k]);
// Explain only a single pinned observation after the strict review has decided.
// A volume stop can mask an independent book failure. Reuse the same local quote checks.
function strictDetails(r,batch,discovery,request,accepted,range,now){
 if(!discovery||!request||r.status!=='REVIEWED'||r.imported!==1)return '';
 const obs=accepted.observations[0],q=obs.quote,details=[];
 const {ticker,option}=request;
 const subject={...option,setup_context:{bar_end:discovery.scan.bar_end}};
 const probe={...batch,candidates:[{ticker,options:[subject]}]};
 const key=[ticker,option.expiry,option.side,option.strike].join(':');
 const book=reviewOnDemandQuote(probe,key,accepted,now);
 // A verified quote can match the ask range and still miss the strategy delta.
 if(book.quote?.delta_check==='OUTSIDE_PREFERRED_RANGE')details.push('absolute delta outside 0.30–0.50');
 if(!r.checked){
  if(!(Number(q.volume)>=20))details.push(q.volume==null||String(q.volume).trim()===''||!Number.isFinite(Number(q.volume))?
   'volume unavailable':'volume below 20 contracts');
  details.push(...describeReasons(book.reasons||[]));
  if(!details.length)details.push('contract checks failed');
 }
 const ask=Number(q.ask_price);
 if(Number.isFinite(ask)&&ask>0){
  if(ask>Number(range.ask_max))details.push('ask above the selected maximum');
  if(ask<Number(range.ask_min))details.push('ask below the selected minimum');
 }
 return details.join(' · ');
}
const stopLabels={VOLUME:'volume below 20 contracts',SPREAD:'spread limit',BOOK_OR_STRIKE:'unusable quote or too far from the stock price',
 EXPIRY:'outside 0–14 days',SIDE:'wrong direction',ASK:'no valid ask',DELTA:'delta outside the allowed range',IDENTITY:'invalid contract identity'};
export function triggerStopText(row){
 if(!row.passed)return 'Stock checks stopped here: '+(row.stock_reasons?.join(' · ')||'setup not confirmed');
 if(row.published>0)return `Quote review: ${row.published} exact contract${row.published===1?'':'s'} available in the contract picker.`;
 if(row.screened>0)return 'Batch limit: qualifying public candidates were not included for quote review.';
 if(row.discovery_bar_end)return 'Stock checks passed. Enter this ticker below to check the time left for Alpaca discovery.';
 const reasons=Object.entries(row.rejected||{}).filter(([tag,n])=>Object.hasOwn(stopLabels,tag)&&Number.isSafeInteger(n)&&n>0);
 if(!reasons.length)return 'Contract checks: no usable contract rows were available in this scan.';
 const near=reasons.filter(([tag])=>['VOLUME','SPREAD','DELTA'].includes(tag));
 const earlier=reasons.filter(([tag])=>!['VOLUME','SPREAD','DELTA'].includes(tag));
 const list=entries=>entries.map(([tag,n])=>`${n} ${stopLabels[tag]}`).join(', ');
 return 'Contract checks: '+(near.length?list(near)+(earlier.length?'; other rows dropped earlier ('+list(earlier)+')':''):list(earlier))+'. No contract reached quote review.';
}
// A synthetic round trip has no access to the scan, quote or storage.
function mountTransferCheck(el,download,now){
 const start=el('transfer-start'),input=el('transfer-file'),status=el('transfer-status');
 if(!start||!input||!status)return ()=>{};
 let pending=null;
 function finish(message){
  pending=null;
  input.value='';
  input.disabled=true;
  status.textContent=message;
 }
 function expire(){
  if(!pending)return;
  const elapsed=now()-pending.started;
  if(elapsed>=0&&elapsed<=60000)return elapsed;
  finish('Transfer window closed. Download a new test file and try again.');
 }
 start.onclick=()=>{
  finish('');
  try{
   const sample={format:'isolated-transfer-test-v1',id:crypto.randomUUID()};
   pending={expected:JSON.stringify(sample,null,2),started:now()};
   download(sample,'transfer');
   input.disabled=false;
   status.textContent='Waiting for the test file from this download.';
  }catch{finish('Could not start the download. Check browser permissions and try again.');}
 };
 input.onchange=async()=>{
  expire();
  const attempt=pending,file=input.files?.[0];
  if(!attempt||!file||input.disabled)return;
  input.disabled=true;
  status.textContent='Reading the test file…';
  let matches=false;
  try{
   // The generated sample is ASCII. Reject other sizes before reading.
   matches=file.size===attempt.expected.length&&await file.text()===attempt.expected;
  }catch{/* Never show file contents or file names. */}
  if(pending!==attempt)return;
  const elapsed=expire();
  if(!pending)return;
  const seconds=(elapsed/1000).toFixed(1);
  finish(matches?`Test file returned in ${seconds} seconds. Browser transfer only. No quote checked.`:
   'Could not verify this sample. Download a new test file and select it here.');
 };
 return expire;
}
export function mountOnDemandQuotePanel(doc,env){
 if(env.hostname!=='0dte-options-command-center-test.h69htk56cq.workers.dev')return;
 const el=id=>doc.getElementById(id);
 const expireTransfer=mountTransferCheck(el,env.download,env.now);
 const select=el('contract'), input=el('quotes'), btn=el('load'), download=el('download');
 el('availability').hidden=true;el('module').hidden=false;
 let batch=null,evidence=null,busy=false,importVersion=0,stopsState;
 const manual=el('manual-fallback-file');
 const alpaca=el('alpaca-discovery-file');
 let discovery=null,pinnedStock=null,requestedDiscovery=false,manualToken=0,localEvidence=null;
 let request=null,reviewLocal=()=>{},pool;
 // Keep only the public scan identity across page reloads. A marker can
 // reject an older response but can never supply candidates or quote evidence.
 const markerKey='isolated-quote-last-scan-v1';
 function priorScan(){
  try{
   const marker=JSON.parse(env.tabStorage?.getItem(markerKey)??'null');
   const age=env.now()-Date.parse(marker?.generated_at);
   if(typeof marker?.generated_at==='string'&&typeof marker.scan_id==='string'&&
      /^test-[A-Za-z0-9_-]{1,80}$/.test(marker.scan_id)&&age>=0&&age<=8*60000)
    return {scan_id:marker.scan_id,generated_at:marker.generated_at,market_session:'OPEN'};
  }catch{/* Storage can be blocked. Keep the existing in-memory checks. */}
  return null;
 }
 // Record only fixed stage names. No file metadata, identifiers, or provider data.
 const history=[];
 let previousTime=null,stalePacket=false;
 function mark(stage){
  const target=el('transfer-timing');
  if(!target)return;
  const at=env.now();
  if(!Number.isFinite(new Date(at).getTime()))return;
  const delta=previousTime===null?'':at<previousTime?' (clock changed)':' (+'+(at-previousTime)+' ms)';
  previousTime=at;
  history.push(new Date(at).toISOString().slice(11)+'  '+stage+delta);
  if(history.length>24)history.shift();
  target.textContent=history.join('\n');
 }
 const load=isolatedPacketLoader(async path=>{
  stalePacket=false;
  const reply=await env.fetch(path,{cache:'no-store',signal:AbortSignal.timeout(12000)});
  if(!reply.ok){
   if(reply.status===503){
    try{stalePacket=(await reply.json())?.code==='STALE';}catch{/* Unknown failure stays unavailable. */}
   }
   throw Error('No current isolated regular-session scan is available.');
  }
  return reply.json();
 },env.now);
 const txt=(id,s)=>{const target=el(id);if(target.textContent!==s)target.textContent=s;};
 const technical=()=>el('qa-purpose')?.value==='technical_transfer_only';
 const eligibleStop=stop=>stop?.screened===0&&stop.published===0&&
   (technical()?!!stop.technical_bar_end:stop.passed===true);
 let choicesKey;
 function renderShortcuts(rows,now){
  const box=el('trigger-shortcuts');
  if(!box)return;
  const eligible=technical()?[]:rows.filter(row=>{
   const end=stockBarDeadline(batch,row.discovery_bar_end);
   return row.ticker&&eligibleStop(row)&&end!==null&&now<=end&&
     rows.filter(other=>other.ticker===row.ticker).length===1;
  });
  const key=JSON.stringify(eligible.map(row=>row.ticker));
  if(key===choicesKey)return;
  choicesKey=key;
  box.hidden=!eligible.length;
  box.replaceChildren(...eligible.map(row=>{
   const button=doc.createElement('button');
   button.type='button';
   button.textContent='Use '+row.ticker;
   button.onclick=()=>{
    const field=el('manual-symbol');
    if(field.value!==row.ticker){
     field.value=row.ticker;
     field.onchange();
    }
    field.focus?.();
   };
   return button;
  }));
 }
 function stockWindow(now,fresh){
  const symbol=el('manual-symbol')?.value?.trim().toUpperCase();
  const selectedStops=Array.isArray(batch?.trigger_stops?.rows)?
   batch.trigger_stops.rows.filter(x=>x.ticker===symbol):[];
  const stop=selectedStops?.length===1?selectedStops[0]:null;
  const displayedBar=technical()?stop?.technical_bar_end:stop?.discovery_bar_end;
  const barEnd=discovery?pinnedStock?.candidates?.find(x=>x.ticker===symbol)?.bar_end:displayedBar;
  const cutoff=stockBarDeadline(batch,barEnd);
  const timed=!!displayedBar||!!discovery;
  const closed=timed&&(!fresh||cutoff===null||now>cutoff);
  const eligible=!!symbol&&eligibleStop(stop);
  const matches=request&&request.occ===el('alpaca-exact')?.value&&request.ticker===symbol&&
    request.mode===el('manual-expiry')?.value&&request.purpose===(technical()?'technical_transfer_only':'strict');
  const canReview=!busy&&fresh&&eligible&&!closed;
  const canImportQuote=canReview&&(!(technical()||requestedDiscovery||timed)||!!matches);
  return {symbol,cutoff,timed,closed,canReview,canImportQuote};
 }
 function render(){
  pool?.tick();
  expireTransfer();
  const now=env.now();
  const res=reviewOnDemandQuote(batch,select.value,evidence,now);
  const fresh=scanIsFresh(batch,now);
  const subject=fresh&&select.value?quoteSubjects(batch).find(x=>x.selector===select.value):null;
  const deadline=subject?stockBarDeadline(batch,subject.bar_end):null;
  const seconds=deadline===null?null:Math.max(0,Math.ceil((deadline-now)/1000));
  const expired=batch&&(!fresh||res.status==='BAR_NOT_CURRENT');
  txt('stock-clock',busy||!batch?'':expired?
   'Stock data is no longer current. Wait for the next completed 5-minute bar, then load a fresh scan.':
   seconds===null?(select.disabled?'':'Select a contract to see its stock-bar time remaining.'):
   `Stock bar: ${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')} remaining. Fetch the exact quote last; its provider timestamp has a separate 60-second limit.`);
  const stops=fresh&&!busy?batch.trigger_stops:null;
  renderShortcuts(Array.isArray(stops?.rows)?stops.rows:[],now);
  const stopKey=stops||(!batch||busy?'empty':fresh?'older':'expired');
  if(stopsState!==stopKey){
   stopsState=stopKey;
   const rows=Array.isArray(stops?.rows)?stops.rows:[];
   const list=el('stop-rows');
   list.hidden=!rows.length;
   list.replaceChildren(...rows.slice(0,150).map(row=>{
    const item=doc.createElement('li');
    item.textContent=row.ticker+' · '+triggerStopText(row);
    return item;
   }));
   txt('stop-summary',Array.isArray(stops?.rows)?
    (stops.total>rows.length?`Showing ${rows.length} of ${stops.total} triggered or confirmed stocks.`:
     rows.length?`${rows.length} triggered or confirmed stocks in this scan.`:'No triggered or confirmed stocks in this scan.'):
    stopKey==='older'?'This scan did not include stop reasons. Load a newer test scan.':
    stopKey==='expired'?'This scan is no longer current. Load a fresh test scan.':'Load a test scan to see its trigger checks.');
  }
  input.disabled=busy||!fresh||!select.value||res.status==='BAR_NOT_CURRENT';
  download.disabled=busy||!fresh||!select.value||res.status==='BAR_NOT_CURRENT';
  const {symbol,cutoff,timed,closed,canReview,canImportQuote}=stockWindow(now,fresh);
  if(el('discovery-clock')){
   const left=Math.max(0,Math.ceil((cutoff-now)/1000));
   txt('discovery-clock',busy||(!fresh&&!timed)?'':closed?
    'Stock window closed or unavailable. Load a fresh scan.':
    !canReview?(symbol?'This ticker is unavailable for the selected test. Check the trigger list.':'Enter a triggered ticker to check the stock window.'):
    !timed?'':symbol+' stock window '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0')+
     ' left. The 60-second quote limit starts at the provider timestamp.');
  }
  if(alpaca)alpaca.disabled=!canReview;
  const discoveryDownload=el('alpaca-download');
  if(discoveryDownload)discoveryDownload.disabled=!canReview||!discovery||!el('alpaca-exact')?.value;
  if(localEvidence)reviewLocal(localEvidence);
  if(manual)manual.disabled=!canImportQuote;
  txt('result',labels[res.status]);
  el('details').hidden=!res.quote&&!res.reasons;
  txt('clocks',res.quote?`Provider time ${res.quote.observed_at}; receipt ${res.quote.received_at}. Delta group: ${res.quote.delta_check}. A separate Greek timestamp is not supplied.`:
   (res.reasons||[]).map(s=>s.toLowerCase().replaceAll('_',' ')).join(' · '));
  txt('book',res.quote?`Bid $${res.quote.bid.toFixed(2)} × ${res.quote.bid_size} · Ask $${res.quote.ask.toFixed(2)} × ${res.quote.ask_size} · Delta ${res.quote.delta} · Theta ${res.quote.theta}`:'');
 }
 btn.onclick=async()=>{
  if(busy)return;
  history.length=0;previousTime=null;
  mark('Scan requested');
  busy=true;btn.disabled=true;importVersion++;evidence=null;input.value='';render();
  txt('import-status','');txt('scan-status','Loading latest isolated scan…');
  try{
   const next=await load(batch??priorScan());if(!scanIsFresh(next,env.now()))throw Error('No current isolated regular-session scan is available.');
   batch=next;const opts=quoteSubjects(batch);
   mark('Current scan loaded');
   try{
    env.tabStorage?.setItem(markerKey,JSON.stringify({scan_id:batch.scan_id,generated_at:batch.generated_at}));
   }catch{/* The loaded scan remains protected until this page is closed. */}
   const option=(v,t)=>{const o=doc.createElement('option');o.value=v;o.textContent=t;return o;};
   select.replaceChildren(option('','Choose a contract'),...opts.map(x=>option(x.selector,`${x.ticker} · ${x.expiry} · ${x.side.toUpperCase()} ${x.strike}`)));
   select.disabled=!opts.length;
   txt('scan-status',`Scan ${batch.scan_id} · ${opts.length} available in the bounded test batch.`);
  }catch{
   batch=null;select.replaceChildren();select.disabled=true;
   mark(stalePacket?'Dashboard reported a stale scan':'Current scan unavailable');
   txt('scan-status',stalePacket?
    'The test scan is stale. Wait for a new isolated scan to publish, then load it before selecting any files.':
    'No current matching isolated scan is available. During market hours, try again after the next completed 5-minute bar.');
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
 if(manual){
  // A native file dialog can outlive its original scan or pinned request.
  // Retain just the selection generation until change/cancel, never a file.
  const pickers=new Map();
  for(const [input,label] of [[alpaca,'Identities'],[manual,'Quote']]){
   if(!input)continue;
   input.onclick=event=>{
    render();
    if(input.disabled){event?.preventDefault();return;}
    pickers.set(input,manualToken);
    mark(label+' · file selection requested');
   };
   input.oncancel=()=>{
    if(pickers.get(input)===manualToken)mark(label+' · selection canceled or unchanged');
    pickers.delete(input);
   };
  }
  const snapshotPath='https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/test/post-20261119/data/market-dashboard-today.json';
  const stockSnapshot=async(revision)=>{
   const path=revision&&/^[a-f0-9]{40}$/.test(revision)?snapshotPath.replace('test/post-20261119',revision):snapshotPath;
   const r=await env.fetch(path,{cache:'no-store',signal:AbortSignal.timeout(10000)});
   if(!r.ok)throw Error('SCAN_NOT_CURRENT');
   return r.json();
  };
  const filters=()=>({symbol:el('manual-symbol').value.trim().toUpperCase(),mode:el('manual-expiry').value,
    range:{ask_min:el('manual-min').value,ask_max:el('manual-max').value}});
  pool=mountPoolDisplay(el,env,()=>({...filters(),batch,stock:pinnedStock,
   discovery:busy||technical()?null:discovery,build:el('pool-pin')?.dataset?.build}),()=>!doc.hidden);
  const reset=()=>{pool.reset();manualToken++;localEvidence=null;manual.value='';txt('manual-fallback-result','Select a fresh test scan and import a private quote-only file.');};
  const clearDiscovery=()=>{request=null;reset(); if(el('alpaca-identity-rows'))el('alpaca-identity-rows').replaceChildren();discovery=null;pinnedStock=null;requestedDiscovery=false;
    if(el('alpaca-exact'))el('alpaca-exact').replaceChildren();
    if(alpaca){alpaca.value='';txt('alpaca-discovery-result','For deferred scans, load Alpaca identities first.');}render();};
  // A file picker can outlive the bar, even if the timer was suspended.
  // Recheck the same deadline as the UI before reading and after each await.
  const expiredMessage='Stock window closed. Load a fresh test scan before selecting a new file.';
  function takeSelection(input){
   const opened=pickers.get(input);
   pickers.delete(input);
   if(opened!==undefined&&opened!==manualToken){
    input.value='';
    return null;
   }
   return input.files?.[0];
  }
  function acceptTransfer(input,version,current){
   if(version!==manualToken||current!==batch||busy)return false;
   const now=env.now();
   const fresh=scanIsFresh(current,now),windowState=stockWindow(now,fresh);
   if(fresh&&!windowState.closed){
    if(input===alpaca?windowState.canReview:windowState.canImportQuote)return true;
    input.value='';
    mark('Selection unavailable · transfer discarded');
    render();
    return false;
   }
   mark('Stock window closed · transfer discarded');
   clearDiscovery();
   txt('manual-fallback-result',expiredMessage);
   if(input===alpaca)txt('alpaca-discovery-result',expiredMessage);
   return false;
  }
  const launch=btn.onclick;btn.onclick=async()=>{clearDiscovery();await launch();};
  for(const id of ['manual-symbol','manual-expiry','qa-purpose'])if(el(id))el(id).onchange=clearDiscovery;
  if(el('manual-symbol'))el('manual-symbol').oninput=clearDiscovery;
  for(const id of ['manual-min','manual-max']){
   el(id).oninput=()=>pool.reset();
   el(id).onchange=()=>{pool.reset();if(!localEvidence)reset();render();};
  }
  const exactSelection=el('alpaca-exact'),exactDownload=el('alpaca-download');
  const resetRequest=()=>{
   request=null;reset();
   txt('manual-fallback-result','Download the selected contract request before importing one Robinhood quote.');
   render();
  };
  if(exactSelection)exactSelection.onchange=resetRequest;
  if(exactDownload)exactDownload.onclick=()=>{
   resetRequest();
   const c=filters(),at=env.now(),occ=exactSelection.value;
   try{
    const file=(technical()?technicalQuoteRequest:discoveryQuoteRequest)(batch,pinnedStock,discovery,c.symbol,c.mode,occ,at);
    const option=file.candidates[0].options[0];
    env.download(file);
    request={at,occ,ticker:c.symbol,mode:c.mode,option,file,purpose:technical()?'technical_transfer_only':'strict'};
    mark('Exact request pinned in this tab');
    txt('manual-fallback-result','Import one fresh Robinhood quote for '+occ+'.');
    render();
   }
   catch{txt('manual-fallback-result','Select an exact contract on a fresh test scan.');}
  };
  if(alpaca)alpaca.onchange=async()=>{
   const local=takeSelection(alpaca);
   if(!local)return;
   const version=++manualToken,current=batch;
   mark('Identities · file received');
   if(!acceptTransfer(alpaca,version,current))return;
   request=null;requestedDiscovery=true;discovery=null;pinnedStock=null;localEvidence=null;manual.value='';if(exactSelection)exactSelection.replaceChildren();if(el('alpaca-identity-rows'))el('alpaca-identity-rows').replaceChildren();render();
   txt('manual-fallback-result','Checking the discovery file against the stock scan…');
   try{
    if(local.size>100000)throw Error();
    mark('Identities · reading file');
    const content=await local.text();
    if(version===manualToken)mark('Identities · read complete');
    if(!acceptTransfer(alpaca,version,current))return;
    const candidate=JSON.parse(content),choice=filters();
    if(candidate.scan?.revision!==current?.scan_revision||!(/^[a-f0-9]{40}$/.test(candidate.scan?.source_commit||'')))
     throw Error('DISCOVERY_SCAN_MISMATCH');
    mark('Pinned stock snapshot requested');
    const stock=await stockSnapshot(candidate.scan.source_commit);
    if(version===manualToken)mark('Pinned stock snapshot received');
    if(!acceptTransfer(alpaca,version,current))return;
    const h=(technical()?buildTechnicalHandoff:buildDiscoveryHandoff)(current,stock,candidate,choice.symbol,choice.mode,env.now());
    if(!h.offers.length){
     mark('No matching identity');
     txt('alpaca-discovery-result',h.complete?'No exact discovery identity matches this selection.':'Discovery was incomplete; no matching identity was present in the sample.');return;
    }
    discovery=candidate;pinnedStock=stock;
    if(exactSelection)exactSelection.replaceChildren(...h.offers.map(o=>{
     const op=doc.createElement('option');op.value=o.occ_symbol;op.textContent=o.expiry+' · '+o.side.toUpperCase()+' $'+o.strike;return op;
    }));
    const identityRows=el('alpaca-identity-rows');
    if(identityRows)identityRows.replaceChildren(...h.offers.map(o=>{
     const li=doc.createElement('li');li.textContent=o.ticker+' · '+o.expiry+' · '+o.side.toUpperCase()+' $'+o.strike;return li;
    }));
    mark('Identities displayed');
    txt('alpaca-discovery-result',h.offers.length+' discovery identities loaded. Select a contract and download its request.');
    txt('manual-fallback-result','Download the request before fetching the exact Robinhood quote.');
   }catch{
    if(version===manualToken)mark('Identity import failed');
    if(version===manualToken)txt('alpaca-discovery-result',technical()?'Could not match technical identities to a fresh genuine trigger.':'Could not match the discovery identities to a fresh qualifying test trigger.');
   }finally{if(version===manualToken){
    if(!discovery)txt('manual-fallback-result','Load a matching discovery file before importing quotes.');
    render();
   }}
  };
  reviewLocal=({file,stock,current,importedAt})=>{
   if(current!==batch||!file)return;
    const choice=filters();
    let accepted=null;
    try{accepted=acceptOnDemandQuotePack(file);}catch{}
    // The separate research pool can review many contracts. This picker requests only one.
    if(discovery){
     if(!request||request.occ!==exactSelection.value||request.ticker!==choice.symbol||request.mode!==choice.mode){
      txt('manual-fallback-result','Download the selected contract request first.');return;
     }
     if(accepted?.observations.length!==1){
      txt('manual-fallback-result','Import exactly one observation in a quote-only file.');return;
     }
     const obs=accepted.observations[0],i=obs.instrument,opt=request.option;
     if(obs.scan_id!==current.scan_id||i.chain_symbol!==request.ticker||i.expiration_date!==opt.expiry||
       i.type!==opt.side||!['number','string'].includes(typeof i.strike_price)||Number(i.strike_price)!==opt.strike){
      txt('manual-fallback-result','That quote does not match the downloaded request for '+request.occ+'.');return;
     }
     if(Date.parse(obs.received_at)<request.at||Date.parse(obs.received_at)>importedAt){
      txt('manual-fallback-result','Fetch a new quote after downloading the request.');return;
     }
    }else if(stock?.option_route==='ALPACA_ON_DEMAND'){
     txt('manual-fallback-result','Load Alpaca identities and download an exact request for this scan first.');return;
    }
    if(technical()){
     if(!discovery||!request||request.purpose!=='technical_transfer_only'){txt('manual-fallback-result','Load and pin technical-only discovery first.');return;}
     const t=reviewTechnicalHandoff(current,stock,discovery,file,choice.symbol,choice.mode,request.file,request.at,choice.range,env.now());
     const reasons=describeReasons(t.reasons||[]).join(' · ');
     txt('manual-fallback-result',t.status==='TECHNICAL_QUOTE_MATCHED'?
      'TECHNICAL ONLY: 1 exact fresh quote matched. '+t.priceMatches+' in ask range. Not a scanner recommendation; no strategy qualification or 5/10/15 credit.':
      'TECHNICAL ONLY: quote not verified ('+(reasons||t.status)+'). No qualifying session credit.');
     return reasons;
    }
    const now=env.now();
    const r=discovery?reviewDiscoveryHandoff(current,stock,discovery,file,choice.symbol,choice.mode,choice.range,now):
      reviewManualFallback(current,stock,file,choice.symbol,choice.mode,choice.range,now);
    if(r.status==='REVIEWED'&&accepted?.observations?.length &&
       accepted.observations.every(o=>Number.isFinite(Date.parse(o.quote.updated_at))&&
          now-Date.parse(o.quote.updated_at)>60000)){
     txt('manual-fallback-result','All imported quotes are more than 60 seconds old. Request a fresh quote on demand.');return;
    }
    const labels={SCAN_NOT_CURRENT:'Could not match fresh test stock data to this scan. Load a new test scan.',STOCK_NOT_READY:'No fresh qualifying trigger with an unavailable option source for that ticker.',MISMATCH:'The quote file does not match this scan, ticker or direction.',INVALID_FILE:'Use a quote-only file with 1–20 contracts and no account details.',INVALID_RANGE:'Enter a valid ask range.'};
    const details=strictDetails(r,current,discovery,request,accepted,choice.range,now);
    txt('manual-fallback-result',r.status==='REVIEWED'?
      `${r.checked} of ${r.imported} imported quotes passed the exact quote checks; ${r.priceMatches} matched the ask range at review. ${details?'Checks flagged '+details+'. ':''}This sample covers only the imported quotes. It provides no trade recommendation.`:
      labels[r.status]||(r.status==='NOT_DISCOVERED_EXACT_CONTRACT'?'That Robinhood quote does not match an Alpaca discovery identity.':'The discovery or quote evidence could not be accepted.'));
    return details;
  };
  manual.onchange=async()=>{
   const selection=takeSelection(manual);
   if(!selection)return;
   const version=++manualToken,current=batch;
   mark('Quote · file received');
   if(!acceptTransfer(manual,version,current))return;
   localEvidence=null;
   const importedAt=env.now();
   txt('manual-fallback-result','Checking the imported quote file…');
   try{
    if(selection.size>1000000)throw Error();
    mark('Quote · reading file');
    const content=await selection.text();
    if(version===manualToken)mark('Quote · read complete');
    if(!acceptTransfer(manual,version,current))return;
    const file=JSON.parse(content);
    // Only the public, isolated stock snapshot is fetched. The file never leaves this tab.
    // For Alpaca, bind the stock snapshot before the short Robinhood quote window starts.
    if(requestedDiscovery&&!discovery){txt('manual-fallback-result','Load a matching discovery file first.');return;}
    mark(discovery?'Using pinned stock snapshot':'Stock snapshot requested');
    const stock=discovery?pinnedStock:await stockSnapshot();
    if(!acceptTransfer(manual,version,current))return;
    localEvidence={file,stock,current,importedAt};
    // Keep the initial reason even when a later clock tick expires the quote.
    const reasons=reviewLocal(localEvidence);
    mark(reasons?'Quote review finished · '+(technical()?'technical only':'strict')+' · '+reasons:'Quote review finished · see result');
   }catch{
    if(version===manualToken){
     mark('Quote import failed');
     txt('manual-fallback-result','Could not check this file against the latest isolated scan.');
    }
   }
  };
 }
 // Only reevaluate local freshness; never fetch or poll in the background.
 env.setInterval(render,1000);
 render();
}
if(typeof window!=='undefined')mountOnDemandQuotePanel(document,{
 get tabStorage(){return window.sessionStorage;},
 hostname:location.hostname,fetch:(...args)=>fetch(...args),now:Date.now,setInterval:(...args)=>setInterval(...args),
 download(file,kind){const url=URL.createObjectURL(new Blob([JSON.stringify(file,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download=kind==='pool'?'isolated-pool-request.json':kind==='handoff'?'isolated-pool-display.json':kind==='transfer'?'isolated-transfer-check.json':'isolated-exact-contract.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
});

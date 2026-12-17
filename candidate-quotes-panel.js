import {quoteBatchAskRange} from './contract-ask-range.js?v=20261209-uncapped-qa';
import {privateSetupCheck,qualificationNextAction} from './private-setup-check.js?v=20261209-uncapped-qa';
import {bestVerifiedContract} from './private-contract-rank.js?v=20261209-uncapped-qa';
import {makeSuggestionHandoff,displayedSuggestionWindows} from './isolated-suggestion-handoff.js?v=20261209-suggestion-clock';
import {quoteOnlyResearchPack} from './quote-review-bridge.js';
import {candidateQuotes} from './candidate-quotes.js?v=20261209-uncapped-qa';
import {validateRobinhoodPack} from './robinhood-review.js';
import {isolatedPacketLoader} from './private-candidates.js?v=20261217-test-batch-status';
import {quoteGuidance,appendQuoteEvidence,quoteEvidenceInput,scannerFromEvidencePacket,validationTiming,captureWindows,captureAction} from './quote-evidence.js?v=20261209-uncapped-qa';
import {SESSION_KEY,sessionPayload,restoreSession} from './quote-session.js?v=20261209-uncapped-qa';
import {quoteRequestTiming} from './quote-timing.js';
import {requestJSON,safeRequestAttempts} from './private-request.js?v=20261217-test-batch-status';
const $=id=>document.getElementById(id);
const previewMode=typeof location!=='undefined'&&location.hostname==='0dte-options-command-center-test.h69htk56cq.workers.dev';
function previewControls(){
 if(!previewMode)return;
 for(const id of ['load-current','load-validation','load-recovery','load-scanner','resolve','refresh','capture-refresh','check-connection','retry-request']){$(id).disabled=true;$(id).hidden=true;}
 $('resolve-help').textContent='Import a quote-only file below to compare exact metadata and original provider times.';
 $('refresh-help').textContent='The isolated test page cannot fetch broker quotes. Import a new quote-only file for each observation.';
}
const failure=e=>e.message;
const loadIsolatedBatch=isolatedPacketLoader(path=>requestJSON(path,{},8000));
const isolatedBuild={environment:'isolated_test',build_sha:'__ISOLATED_BUILD_SHA__'};
let capturedTestBatch=null, displayedHandoff=null, exportedSuggestionWindows=null;
const exportTestSuggestion=$('export-test-suggestion');
if(previewMode&&exportTestSuggestion){
 exportTestSuggestion.hidden=false;
 exportTestSuggestion.onclick=()=>{
  const payload=displayedHandoff, now=Date.now(), notice=$('test-suggestion-export-status');
  if(!payload||busy||capturedTestBatch!==scanner){
   notice.textContent='No current displayed suggestion is ready to export.';return;
  }
  const at=Date.parse(payload.display.rendered_at), bar=Date.parse(payload.display.bar_end),
   generated=Date.parse(payload.display.generated_at), observed=Date.parse(payload.quote.observed_at),
   close=Date.parse(payload.display.session.close_at),deadline=Date.parse(payload.trade_by);
  if(![now,at,bar,generated,observed,close,deadline].every(Number.isFinite)||now<at||
    now-bar>480000||now-generated>480000||now-observed>60000||now>=close||now>=deadline){
   notice.textContent='The setup or quote is no longer current. Reload or import a fresh exact quote before exporting.';return;
  }
  if(now-at>1000){notice.textContent='Wait for the next update with this tab open, then retry if the same suggestion is still shown.';return;}
  const windows=displayedSuggestionWindows(payload);
  const missing=[5,10,15].filter(m=>!windows.some(w=>w.key===String(m)));
  const shortened=windows.filter(w=>Date.parse(w.to)-Date.parse(w.from)<60000).map(w=>w.key);
  const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob), a=document.createElement('a');
  a.href=url;a.download='isolated-displayed-suggestion.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
  exportedSuggestionWindows=windows;renderSuggestionClock();
  notice.textContent='Download requested. Confirm the file was saved and keep the first capture timetable.'
   +(missing.length?' Research only: '+missing.join(', ')+' min window unavailable before close or contract cutoff.':'')
   +(shortened.length?' Shortened window: '+shortened.join(', ')+' min. Use the exact UTC cutoff.':'');
 };
}

function renderSuggestionClock(){
 if(!previewMode||!exportedSuggestionWindows)return;
 const now=Date.now(),time=s=>s.slice(11,23);
 $('test-suggestion-clock').textContent=exportedSuggestionWindows.length
  ? 'Exported suggestion · UTC · '+exportedSuggestionWindows.map(w=>`${w.key}m ${time(w.from)}–${time(w.to)} ${now<Date.parse(w.from)?'UPCOMING':now<=Date.parse(w.to)?'OPEN':'ENDED'}`).join(' · ')
  : 'No 5/10/15-minute window fits before the session close and contract deadline.';
}

let attempts=[],retryPath=null,authorizationChecked=false;
async function readPrivate(path,body){
 const operation=path.split('?')[0];
 const started=performance.now(),started_at=new Date().toISOString();let code='SUCCESS',http_status=null;
 try{
  const d=await requestJSON('/private/plaid/robinhood/'+path,{method:body?'POST':'GET',...(body?{headers:{'Content-Type':'application/json','X-Requested-With':'RobinhoodQuotes'},body:JSON.stringify(body)}:{})},path==='resolve'?120000:30000);
  retryPath=null;$('connection-state').textContent=`Private service reached: ${['candidates','recovery-candidates'].includes(operation)?'scanner batch':path==='quotes'?'quote request':path==='resolve'?'contract matching':'connection status'}.`;
  if(path==='quotes'){
   d.request_timing=quoteRequestTiming({...d.request_timing,browser_ms:performance.now()-started});
   if(!authorizationChecked)$('authorization-state').textContent='A quote request succeeded in this visit. Stored authorization expiry and rotating-token renewal have not been checked.';
  }
  return d;
 }catch(e){code=e.code||'INVALID_RESPONSE';http_status=e.status??null;retryPath=path;$('connection-state').textContent=`${['candidates','recovery-candidates'].includes(operation)?'Scanner batch could not be loaded. ':''}${e.message}`;throw e;}
 finally{attempts=safeRequestAttempts([...attempts,{operation,code,http_status,started_at,finished_at:new Date().toISOString(),browser_ms:performance.now()-started}]);}
}
let scanner=null,observations=[],evidenceHistory=[],busy=false,scannerSource='No snapshot';
const openQuoteDetails=new Set();
let recoveryMessage='Tab recovery ready. Export observations for durable retention.';
function persist(){
 try{const payload=sessionPayload(scanner,observations,evidenceHistory,scannerSource,Date.now(),attempts);if(payload)sessionStorage.setItem(SESSION_KEY,JSON.stringify(payload));else sessionStorage.removeItem(SESSION_KEY);recoveryMessage='Saved in this tab. Recovery expires after 24 hours; export before closing the tab.';}
 catch{try{sessionStorage.removeItem(SESSION_KEY);}catch{}recoveryMessage='Tab recovery unavailable. Export observations before reloading or leaving.';}
 $('session-info').textContent=recoveryMessage;
}
function mayReplace(){return !evidenceHistory.length||confirm('Replace this batch and clear its captured observations? Export first to keep them.');}
try{const raw=sessionStorage.getItem(SESSION_KEY);if(raw){const d=restoreSession(raw);scanner=d.scanner;observations=d.observations;evidenceHistory=d.history;scannerSource=d.source;attempts=d.requests;recoveryMessage='Restored this tab’s session with original timestamps. Refresh quotes before relying on prices.';$('status').textContent=recoveryMessage;}}
catch{recoveryMessage='No usable saved session. Load a batch; expired or damaged recovery is not used.';try{sessionStorage.removeItem(SESSION_KEY);}catch{}}
function renderWorkflow(rows=[]){
 if(previewMode){
  $('capture-refresh').disabled=true;
  $('capture-action').textContent='Review isolated research and imported quote evidence.';
  $('workflow-help').textContent='Test mode: load isolated research, import a quote file, and inspect original timestamps. Live broker matching and refresh are unavailable here.';
  $('workflow-stage').textContent='Test research → Local quote import → Review';
  $('batch-identity').textContent=scanner?`${scannerSource} · Batch ${scanner.scan_id||'unknown'} · Generated ${scanner.generated_at||'unknown'}`:'No batch loaded.';
  $('batch-counts').textContent=scanner?`${rows.length} research contracts · ${rows.filter(r=>r.instrument_id).length} exact metadata matches in imported observations · ${rows.filter(r=>r.status==='QUOTE_CHECK_PASSED').length} current quote checks passing.`:'Load the isolated test batch to see its coverage.';
  return;
 }
 const hasContracts=!!scanner?.candidates?.some(c=>(c.options||[]).length||Object.values(c.expiry_groups||{}).some(g=>g?.options?.length));
 const matched=rows.filter(r=>r.instrument_id).length,button=$('capture-refresh');
 const windows=captureWindows(evidenceHistory),finished=windows.length>0&&windows.every(w=>w.state==='CAPTURED'||w.state==='MISSING');
 button.disabled=busy;
 button.textContent=finished?'Export captured observations':!hasContracts?'Load current $0.30 batch':!matched?'Match contracts & fetch quotes':'Refresh captured batch';
 $('workflow-help').textContent=busy?'Request in progress. Wait for it to finish.':!scanner?'Load a fixed scanner batch first. This checks private access.':!hasContracts?'This batch has no contracts. Load a new batch; no unscreened fallback is used.':!matched?'Match exact contract identities, then fetch their first quotes.':`Refreshes only these ${matched} matched contracts; ${rows.length-matched} remain unmatched. This does not load a newer scanner batch. Check each quote, budget and setup separately.`;
 if(finished)$('workflow-help').textContent=busy?'Request in progress. Wait for it to finish.':'Capture windows have ended. Export preserves passing, missing and failed evidence; missed windows are not backfilled. Use the secondary refresh control for another manual quote check.';
 $('workflow-stage').textContent=finished?'4 · Export session · Keep the captured batch until exported':!hasContracts?'1 · Load batch → Match & fetch → Capture → Export':!matched?'2 · Match & fetch → Capture → Export':'3 · Refresh same batch · Export observations when finished';
 const identity=scanner?.packet_id||scanner?.scan_id||'No batch identifier supplied';
 $('batch-identity').textContent=scanner?`${scannerSource} · Batch ${identity} · Generated ${scanner.generated_at||'unknown'}`:'No batch loaded.';
 $('batch-counts').textContent=scanner?`${rows.length} selected contracts · ${matched} matched · ${rows.length-matched} unmatched · ${rows.filter(r=>r.status==='QUOTE_CHECK_PASSED').length} passing current quote checks · ${evidenceHistory.length} recorded observations. ${scanner.recovery_mode==='MISSING_DELTA_RESEARCH'?`${scanner.research_seed_contracts} missing-delta research candidates; none approved`:`${scanner.qualifying_contracts??scanner.total_contracts??'Unknown'} research candidates before batch limits`}; ${scanner.omitted_contracts??'unknown'} omitted.`:'Load a batch to see coverage.';
}


function renderQualification(rows,checks){
 $('qualification-funnel').hidden=!previewMode||!scanner;
 if($('qualification-funnel').hidden)return;
 const counts=$('qualification-counts');
 counts.replaceChildren();
 let remaining=rows.length;
 const gates=[
  ['Included research contracts',null],
  ['Current stock scan and bar', 'scan'],
  ['Stock setup screen', 'setup'],
  ['Completed stock trigger', 'trigger'],
  ['Direction, expiry and liquidity screen', 'contract'],
  ['Broker quote, price, delta and spread screen', 'quote'],
 ];
 for(const [label,stage] of gates){
  if(stage)remaining-=checks.filter(check=>check.stage===stage).length;
  const item=document.createElement('li');
  item.textContent=label+' · '+remaining+' / '+rows.length;
  counts.append(item);
 }
 const coverage=scanner.same_day_chain_coverage;
 const fields=['SUCCESS','EMPTY_UNVERIFIED','SOURCE_FAILURE'];
 const known=fields.every(key=>Number.isSafeInteger(coverage?.[key])&&coverage[key]>=0);
 $('qualification-coverage').textContent=known
  ? `Same-day public chains · ${coverage.SUCCESS} with rows, ${coverage.EMPTY_UNVERIFIED} empty and unverified, ${coverage.SOURCE_FAILURE} source failures. Review source coverage for unverified chains; later expirations may still have rows.`
  : 'Same-day chain coverage is unavailable in this batch. Check scan health before drawing conclusions about missing contracts.';
}

function render(){
 renderSuggestionClock();
 displayedHandoff=null;if(exportTestSuggestion)exportTestSuggestion.disabled=true;
 $('load-test-batch').disabled=busy;
 $('session-info').textContent=recoveryMessage;$('clear-session').disabled=busy||!scanner&&!attempts.length;
 $('check-connection').disabled=busy;$('retry-request').disabled=busy||!retryPath;
 $('retry-request').textContent=retryPath?`Retry ${['candidates','recovery-candidates'].includes(retryPath.split('?')[0])?'batch load':retryPath==='quotes'?'quote refresh':retryPath==='resolve'?'contract matching':'connection check'}`:'Retry last failed request';
 const success=attempts.filter(a=>a.code==='SUCCESS').at(-1);
 $('last-success').textContent=success?`${success.operation} · ${success.finished_at}`:'No successful request recorded in this tab';
 $('request-count').textContent=`${attempts.filter(a=>a.operation==='quotes'&&a.code==='SUCCESS').length} quote responses · ${attempts.filter(a=>a.code!=='SUCCESS').length} failed requests retained (latest 200 attempts). Successful responses may contain missing or failing contract checks.`;
 $('load-scanner').disabled=busy;$('load-current').disabled=busy;$('resolve').disabled=busy||!scanner?.candidates?.length;
 $('load-recovery').disabled=busy;$('recovery-window').disabled=busy;
 $('load-validation').disabled=busy;$('validation-clock').textContent=validationTiming(evidenceHistory);
 $('capture-windows').replaceChildren();
 const windows=captureWindows(evidenceHistory);$('capture-action').textContent=captureAction(windows);$('capture-refresh').disabled=true;
 const clock=s=>Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
 for(const contract of [...new Set(windows.map(w=>w.contract))]){const p=document.createElement('p');p.className='capture-state';p.textContent=contract+' · '+windows.filter(w=>w.contract===contract).map(w=>`${w.minutes}m: ${w.state==='OPEN'?'REFRESH NOW · closes in '+clock(w.seconds):w.state==='UPCOMING'?'opens in '+clock(w.seconds):w.state} · ${w.explanation}`).join(' | ');$('capture-windows').append(p);}
 $('export-evidence').disabled=busy||!evidenceHistory.length&&!attempts.length;
  $('export-review-quotes').disabled=busy||!evidenceHistory.length;
 $('resolve-help').textContent=busy?'A request is in progress. Wait for it to finish.':!scanner?'Load a batch first.':!scanner.candidates?.length?'This batch has no candidates. Load a current batch with eligible research contracts.':'Ready to match exact contracts and fetch their first quotes.';
 $('export-help').textContent=busy?'Wait for the current request to finish.':evidenceHistory.length||attempts.length?'Ready to export observations and request diagnostics, including failures.':'Fetch quotes before exporting observations.';
 $('refresh-help').textContent=busy?'A request is in progress. Wait for it to finish.':'Load a batch, then match contracts to enable refresh. Waiting five minutes does not enable this button.';
 const latest=observations.filter(x=>Number.isFinite(Date.parse(x.received_at))).sort((a,b)=>Date.parse(b.received_at)-Date.parse(a.received_at))[0];
 $('last-receipt').textContent=latest?.received_at||'No current quote response';
 const duration=latest?.request_timing?.browser_ms;
 $('request-duration').textContent=Number.isFinite(duration)?`${(duration/1000).toFixed(2)} seconds`:'Not measured for this response';
 const timing=quoteRequestTiming(latest?.request_timing),seconds=value=>Number.isFinite(value)?(value/1000).toFixed(3)+' s':'Unknown';
 $('request-stages').textContent=`Setup: ${seconds(timing.setup_ms)} · Quote retrieval: ${seconds(timing.quote_ms)} · Whole Worker handler: ${seconds(timing.worker_ms)} · Browser request: ${seconds(timing.browser_ms)}. Setup ${timing.setup_reused===true?'reused':timing.setup_reused===false?'initialized':'reuse unknown'}.`;
 const generated=Date.parse(scanner?.generated_at),age=(Date.now()-generated)/60000;
 $('snapshot-info').textContent=scanner?`${scannerSource} · Generated: ${scanner.generated_at||'unknown'} · Age: ${Number.isFinite(age)&&age>=0?age.toFixed(1)+' minutes':'unknown'} · Coverage: ${scanner.included_contracts??'unknown'} included / ${scanner.total_contracts??'unknown'} total; ${scanner.omitted_contracts??'unknown'} omitted${scanner.research_rejected_contracts!==undefined?' · '+scanner.research_rejected_contracts+' price-only matches rejected by research screens':''}${scanner.scanned_contracts!==undefined?' · '+scanner.scanned_contracts+' identities examined; batch requires published research screens':''} · Snapshot freshness is separate from quote freshness.`:'No scanner snapshot loaded.';
 $('scanner').disabled=busy;$('research').disabled=busy;
 if(scanner?.recovery_mode==='MISSING_DELTA_RESEARCH')$('snapshot-info').textContent=`${scannerSource} · Generated: ${scanner.generated_at} · ${scanner.included_contracts} included / ${scanner.research_seed_contracts} research candidates · ${scanner.omitted_contracts} omitted. Missing delta is deferred to private review; no contract or setup eligibility is approved. Snapshot freshness is separate from quote freshness.`;
 // Read the live disclosure state before rebuilding; toggle events may be queued behind an age tick.
 for(const detail of $('rows').querySelectorAll?.('details[data-contract]')||[]){const key=detail.getAttribute('data-contract');if(detail.open)openQuoteDetails.add(key);else openQuoteDetails.delete(key);}
 $('rows').replaceChildren();if(!scanner){$('refresh').disabled=true;$('quote-summary').textContent='No quotes checked.';renderWorkflow([]);renderQualification([],[]);previewControls();return [];}
 const now=Date.now(),rows=candidateQuotes(scanner,observations,now),range=quoteBatchAskRange(scanner);
 const uncapped=range.ask_max===null,max=range.ask_max?.toFixed(2),min=range.ask_min.toFixed(2);
 const band=uncapped?'any valid positive ask':`$${min}–$${max}`;
 if(previewMode){
  $('qa-band-description').textContent=`Current batch QA uses the live ask: ${band}. This does not change any dashboard cost filter.`;
  $('qa-band-checkbox').textContent=`${uncapped?'Show only fresh quotes passing book checks':`Show only fresh quotes within ${band}`}`;
  $('qa-band-column').textContent=`${uncapped?'No price cap':`${band} live ask`}`;
 }
 const within=rows.filter(r=>r.status==='QUOTE_CHECK_PASSED'&&r.premium_status==='WITHIN_LIMIT').length,above=rows.filter(r=>r.status==='QUOTE_CHECK_PASSED'&&r.premium_status==='ABOVE_LIMIT').length,below=rows.filter(r=>r.status==='QUOTE_CHECK_PASSED'&&r.premium_status==='BELOW_FLOOR').length;
 const contexts=new Map(scanner.candidates.flatMap(c=>[...(c.options||[]),...Object.values(c.expiry_groups||{}).flatMap(g=>g?.options||[])].map(o=>[o.contract_id||`${c.ticker} ${o.strike} ${o.side} ${o.expiry}`,o.setup_context])));
 const checks=new Map(rows.map(row=>[row,privateSetupCheck(scanner,contexts.get(row.contract),row,now)]));
 renderQualification(rows,[...checks.values()]);
 const best=bestVerifiedContract(scanner,rows,now);
 const displayAsk=best?.ask.toFixed(2);
 $('quote-summary').textContent=`${within} fresh quotes ${uncapped?'with a valid ask':`within ${band} · ${below} below $${min} · ${above} above $${max}`} · ${rows.length-within-above-below} unverified or requires recheck. ${best?`Research watch in this ${rows.length}-contract batch: ${best.contract} · ask $${displayAsk} · delta ${best.delta.toFixed(2)} · spread ${best.spread_pct.toFixed(1)}%. The ticker headline is relevant, but its directional catalyst and stock pattern are unverified. At the displayed ask, a later exit bid must reach at least $${best.ask.toFixed(2)} to break even before fees (current bid $${best.bid.toFixed(2)}). Profitability and remaining filters are unverified; refresh before any decision.`:'No contract in this batch has recent headline relevance, a stock trigger, and passing private quote, price and delta checks.'}`;

 if(previewMode&&exportTestSuggestion&&!busy&&capturedTestBatch===scanner&&best){
  displayedHandoff=makeSuggestionHandoff({batch:scanner,winner:best,context:contexts.get(best.contract),observations,
   displayAsk:Number(displayAsk),build:isolatedBuild,renderedAt:new Date(now).toISOString()});
  exportTestSuggestion.disabled=!displayedHandoff;
 }

 for(const row of rows.filter(r=>!$('verified-only').checked||r.status==='QUOTE_CHECK_PASSED'&&r.premium_status==='WITHIN_LIMIT')){
 const tr=document.createElement('tr');
 const labels=['Contract','Bid / ask','Age (seconds)',uncapped?'No price cap':`$${max} live ask`,'Quote check','Setup eligibility'];
 const context=contexts.get(row.contract),setup=checks.get(row);
 const guidance=previewMode&&row.reasons.includes('NO_CONTRACT_MATCH')?'No imported quote matches this exact contract.':previewMode&&row.reasons.includes('STALE_QUOTE')?'Imported quote is older than 60 seconds. Import a newer quote-only file.':quoteGuidance(row);
 const values=[row.contract,row.bid===undefined?'Unknown':`${row.bid} / ${row.ask}`,Number.isFinite(row.age_seconds)?row.age_seconds.toFixed(1):'Unknown',row.premium_status==='WITHIN_LIMIT'?(uncapped?'Valid ask':`Within ${band}`):row.premium_status==='ABOVE_LIMIT'?`Above $${max} · outside budget`:row.premium_status==='BELOW_FLOOR'?`Below $${min} · outside target`:'Unknown · quote check required',guidance,setup.label];
 for(const value of values){const td=document.createElement('td');td.textContent=value;td.setAttribute?.('data-label',labels[tr.children.length]);tr.append(td);}
 if(previewMode){
  const next=document.createElement('p');
  next.textContent=qualificationNextAction(setup,row,true);
  tr.children[5].append(next);
  if(['scan','setup'].includes(setup.stage)&&context?.scan_id===scanner.scan_id&&Array.isArray(context.qualification_reasons)&&context.qualification_reasons.length){
   const why=document.createElement('p');
   why.textContent='Scanner reasons at capture · '+context.qualification_reasons.join(' · ');
   tr.children[5].append(why);
  }
 }
 const details=document.createElement('details');details.className='quote-details';details.setAttribute?.('data-contract',row.contract);details.open=openQuoteDetails.has(row.contract);
 details.ontoggle=()=>{if(!details.isConnected)return;if(details.open)openQuoteDetails.add(row.contract);else openQuoteDetails.delete(row.contract);};
 const summary=document.createElement('summary');summary.textContent='Spread, cost & provider details';details.append(summary);
 const note=document.createElement('p'),number=v=>Number.isFinite(v)?String(v):'Unknown';
 note.textContent=`Spread: ${Number.isFinite(row.spread)?'$'+row.spread.toFixed(3):'Unknown'} / ${Number.isFinite(row.spread_pct)?row.spread_pct.toFixed(1)+'%':'Unknown'}. Standard contract ask cost: ${row.status==='QUOTE_CHECK_PASSED'&&row.metadata_multiplier===100?'$'+(row.ask*100).toFixed(2)+' before fees':'Unverified'}. Displayed bid / ask size: ${number(row.bid_size)} / ${number(row.ask_size)} contracts. Provider mark: ${number(row.mark_price)} (not an independent benchmark). Delta: ${number(row.delta)} · ${row.delta_check||'UNAVAILABLE'} (0–14 DTE preference |Δ| 0.30–0.50). Gamma: ${number(row.gamma)} · theta: ${number(row.theta)}. Greek calculation time is unavailable; the quote refresh clock is not a separate Greek calculation clock. Setup eligibility is not established by a quote, delta or budget pass.`;
 details.append(note);tr.children[0].append(details);$('rows').append(tr);
 }
 const matched=rows.some(r=>r.instrument_id);
 $('refresh').disabled=busy||!matched;$('capture-refresh').disabled=busy||!matched;
 if(!busy&&matched)$('refresh-help').textContent='Ready to refresh manually. Use the validation clock for 5 / 10 / 15-minute captures; there is no automatic polling.';
 renderWorkflow(rows);
 previewControls();
 return rows;
}
if(previewMode){$('test-suggestion-export-status').hidden=false;$('book-capture-clock').hidden=true;$('validation-clock').hidden=true;$('test-suggestion-clock').hidden=false;$('load-test-batch').hidden=false;$('test-import-help').hidden=false;$('private-connection-section').hidden=true;$('private-sign-in-footer').hidden=true;$('capture-instructions').hidden=true;$('quote-page-eyebrow').textContent='ISOLATED TEST · LOCAL QUOTE REVIEW';$('capture-action').textContent='Review isolated research and imported quote evidence.';$('batch-intro').textContent='Load the latest bounded test-branch research batch. It contains public contract identities only. Import a separate quote-only file to compare exact broker metadata and original timestamps; stale observations cannot confirm an entry.';$('quote-step-heading').textContent='2 · Import quote evidence';$('connection-state').textContent='Isolated test: private brokerage routes are intentionally disabled. Import a quote-only file for local review.';$('status').textContent='Load the isolated test batch, then import a quote-only research file if available.';}
$('load-test-batch').onclick=async()=>{
 if(!previewMode||busy)return;
 busy=true;render();
 try{
  const prior=scannerSource.startsWith('ISOLATED TEST')?scanner:null;
  const batch=await loadIsolatedBatch(prior);
  if(prior?.scan_id===batch.scan_id&&prior.generated_at===batch.generated_at){scanner=batch;capturedTestBatch=batch;$('status').textContent='This matching test batch is already loaded. Existing quote observations were kept.';return;}
  if(!mayReplace())return;
  scanner=batch;capturedTestBatch=batch;observations=[];evidenceHistory=[];scannerSource='ISOLATED TEST · public research identities';persist();
  $('status').textContent=`Loaded ${batch.included_contracts} test research contracts. Import a separate quote-only file to review exact broker evidence; live quote retrieval is disabled here.`;
 }catch(e){$('status').textContent='Test research batch unavailable: '+failure(e);}
 finally{busy=false;render();}
};
for(const id of ['scanner','research'])$(id).onchange=async e=>{if(busy||id==='scanner'&&!mayReplace())return;try{const f=e.target.files[0];if(!f)return;if(f.size>10000000)throw Error('Maximum file size is 10 MB');const data=JSON.parse(await f.text());if(id==='scanner'){if(!Array.isArray(data.candidates))throw Error('Expected scanner candidates');candidateQuotes(data,[]);scanner=data;observations=[];evidenceHistory=[];scannerSource='Imported file; environment unverified';}else {const pack=validateRobinhoodPack(data);if(previewMode&&(pack.coverage_mode!=='observations_only'||pack.accounts.length||pack.bars.length))throw Error('Test mode accepts quote-only files without accounts, trades or bars');if(previewMode&&!scanner)throw Error('Load the isolated test research batch before importing quotes');observations=pack.observations;if(previewMode)evidenceHistory=appendQuoteEvidence(scanner,observations,evidenceHistory);}render();persist();$('status').textContent='Snapshot checks updated. No scanner rankings changed.';}catch(e){render();persist();$('status').textContent=e.message;}};
$('load-scanner').onclick=async()=>{
 if(busy||!mayReplace())return;busy=true;render();
 try{
 const read=path=>requestJSON(path);
 const health=await read('/health');if(health.environment!=='staging')throw Error('This loader requires the staging environment. Import a snapshot instead.');
 const data=await read('/data/candidate-snapshot.json');candidateQuotes(data,[]);
 if(!Number.isFinite(Date.parse(data.generated_at)))throw Error('Snapshot generation timestamp is missing or invalid.');
 scanner=data;observations=[];evidenceHistory=[];scannerSource='Staging · same-origin scanner data';$('status').textContent='Staging snapshot loaded. Review its generation time before using candidates.';
 }catch(e){$('status').textContent=e.message;}finally{busy=false;persist();render();}
};
$('load-current').onclick=async()=>{
 if(busy||!mayReplace())return;busy=true;render();$('status').textContent='Loading current scanner candidates…';
 try{const d=await readPrivate('candidates');candidateQuotes(d.snapshot,[]);if(!Number.isFinite(Date.parse(d.snapshot.generated_at)))throw Error('Invalid scanner timestamp');scanner=d.snapshot;observations=[];evidenceHistory=[];scannerSource='Production · private current scanner batch';$('status').textContent=`Loaded ${scanner.included_contracts} contracts from ${scanner.qualifying_contracts} passing research screens and ask <= $0.30. At most two per ticker. Review scan age; prices are not live.${scanner.included_contracts===0?' No candidates passed; no fallback to unscreened contracts.':''}`;}catch(e){$('status').textContent=failure(e);}finally{busy=false;persist();render();}
};
$('load-validation').onclick=async()=>{
 if(busy||!mayReplace())return;busy=true;render();
 try{
 const replacement=scannerFromEvidencePacket(await requestJSON('/data/staging-shadow-evidence-latest.json'));scanner=replacement;observations=[];evidenceHistory=[];scannerSource='STAGING VALIDATION · frozen evidence packet';$('status').textContent=`Loaded ${scanner.included_contracts} staging contracts. Packet captured ${scanner.captured_at}; session ${scanner.market_session||'unknown'}. Require a fresh OPEN-session packet for validation. Match contracts and fetch live quotes next.`;
 }catch(e){$('status').textContent=e.message;}finally{busy=false;persist();render();}
};
$('load-recovery').onclick=async()=>{
 if(busy||!mayReplace())return;busy=true;render();
 try{
  const window=$('recovery-window').value,d=await readPrivate('recovery-candidates?window='+encodeURIComponent(window)),s=d.snapshot;
  if(s?.format!=='private-recovery-identities-v1'||s.recovery_mode!=='MISSING_DELTA_RESEARCH'||s.expiration_window!==window||s.eligibility_effect!=='NONE'||s.qualifying_contracts!==0||!Array.isArray(s.candidates)||s.candidates.length>20||!Number.isFinite(Date.parse(s.generated_at)))throw Error('Invalid recovery research batch');
  candidateQuotes(s,[]);scanner=s;observations=[];evidenceHistory=[];scannerSource='PRIVATE RECOVERY RESEARCH · '+window;
  $('status').textContent=`Loaded ${s.included_contracts} missing-delta research contracts. None is approved or added to the scanner. Match exact identities and fetch quotes to inspect Greeks privately.`;
 }catch(e){$('status').textContent=failure(e);}finally{busy=false;persist();render();}
};
$('resolve').onclick=async()=>{
 if(busy||!scanner)return;
 const contracts=[],seen=new Set();
 for(const c of scanner.candidates)for(const o of [...(c.options||[]),...Object.values(c.expiry_groups||{}).flatMap(g=>g?.options||[])]){const x={ticker:c.ticker,strike:Number(o.strike),side:o.side,expiry:o.expiry},key=JSON.stringify(x);if(!seen.has(key)){seen.add(key);contracts.push(x);}}
 if(!contracts.length||contracts.length>20){$('status').textContent='Resolve requires 1–20 contracts. Load the current batch or import a smaller snapshot.';return;}
 busy=true;observations=[];render();$('status').textContent='Resolving exact contracts from Robinhood metadata…';
 try{
 const d=await readPrivate('resolve',{contracts});if(!Array.isArray(d.results)||d.results.length!==contracts.length)throw Error('Incomplete metadata response');
 const mapped=[];
 for(let n=0;n<contracts.length;n++){
 const r=d.results[n],c=contracts[n];if(!r?.contract||r.contract.ticker!==c.ticker||Number(r.contract.strike)!==c.strike||r.contract.expiry!==c.expiry||r.contract.side!==c.side)throw Error('Unexpected contract response');
 if(r.status==='EXACT_METADATA_MATCH'){const i=r.instrument;if(i?.chain_symbol!==c.ticker||Number(i.strike_price)!==c.strike||i.expiration_date!==c.expiry||i.type!==c.side)throw Error('Unexpected contract metadata');mapped.push({instrument:i,quote:{instrument_id:i.id},received_at:null});}
 }
 observations=mapped;$('status').textContent=`Matched ${mapped.length} of ${contracts.length}. Missing, ambiguous or incomplete mappings stay unverified. Refresh matched quotes next.`;
 }catch(e){observations=[];$('status').textContent=failure(e);}finally{busy=false;persist();render();}
 if(observations.length)await $('refresh').onclick();
};
$('refresh').onclick=async()=>{
 if(busy)return;
 busy=true;const rows=render(),ids=[...new Set(rows.map(r=>r.instrument_id).filter(Boolean))];
 if(ids.length>20){busy=false;render();$('status').textContent='More than 20 matches. Import a smaller candidate snapshot.';return;}
 const prior=observations;observations=[];render();$('status').textContent='Fetching matched quotes…';
 try{const data=await readPrivate('quotes',{kind:'option',instrument_ids:ids});
 if(!Array.isArray(data.observations))throw Error('Quote response is incomplete. Retry the private request.');
 const seen=new Set();observations=data.observations.map(x=>{const id=x.quote.instrument_id;if(!ids.includes(id)||seen.has(id))throw Error('Unexpected quote identity');seen.add(id);const old=prior.find(p=>p.instrument.id===id);return {instrument:old.instrument,quote:x.quote,received_at:data.received_at,request_timing:data.request_timing};});
 observations.push(...prior.filter(x=>!seen.has(x.instrument.id)).map(x=>({...x,quote:{instrument_id:x.instrument.id},received_at:null})));
 evidenceHistory=appendQuoteEvidence(scanner,observations,evidenceHistory);
 $('status').textContent=`Received ${data.received_at}. Missing contracts: ${ids.filter(id=>!seen.has(id)).length}. Refresh request: ${(data.request_timing.browser_ms/1000).toFixed(1)} seconds.`;
 }catch(e){observations=prior.map(x=>({...x,quote:{instrument_id:x.instrument.id},received_at:null}));$('status').textContent=failure(e);}finally{busy=false;persist();render();}
};
 $('capture-refresh').onclick=()=>{
 if(busy)return;
 const windows=captureWindows(evidenceHistory);
 if(windows.length&&windows.every(w=>w.state==='CAPTURED'||w.state==='MISSING'))return $('export-evidence').onclick();
 const rows=scanner?candidateQuotes(scanner,observations):[];
 if(!rows.length)return $('load-current').onclick();
 if(!rows.some(r=>r.instrument_id))return $('resolve').onclick();
 return $('refresh').onclick();
 };
 $('verified-only').onchange=render;
 $('check-connection').onclick=async()=>{if(busy)return;busy=true;render();$('authorization-state').textContent='Checking private connection status…';$('connection-state').textContent='Checking private access and stored Robinhood authorization…';$('status').textContent='Checking connection status…';try{const d=await readPrivate('status');authorizationChecked=true;$('authorization-state').textContent=d.connected?`Authorized until ${d.expires_at}. This is separate from a successful quote request.`:'Robinhood authorization is inactive. Open Connections to connect or renew.';$('status').textContent='Connection status checked. Batch loading and quote checks are separate.';}catch(e){$('authorization-state').textContent='Authorization could not be checked; the previous stored connection may still be active.';$('status').textContent=failure(e);}finally{busy=false;persist();render();}};
 $('retry-request').onclick=()=>{const id={status:'check-connection',candidates:'load-current','recovery-candidates':'load-recovery',resolve:'resolve',quotes:'refresh'}[retryPath?.split('?')[0]];if(!busy&&id)return $(id).onclick();};
 $('clear-session').onclick=()=>{if(busy||!mayReplace())return;scanner=null;observations=[];evidenceHistory=[];attempts=[];retryPath=null;persist();render();$('status').textContent='Session cleared in this tab. Exported files are unchanged.';};
 render();
setInterval(render,1000);
$('export-evidence').onclick=()=>{
 if(busy||!evidenceHistory.length&&!attempts.length)return;
 const blob=new Blob([JSON.stringify(quoteEvidenceInput(scanner,evidenceHistory,new Date().toISOString(),attempts),null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download='private-quote-outcomes.json';a.click();URL.revokeObjectURL(url);
 $('status').textContent='Private quote observations exported. Run the offline outcome tool to evaluate available windows. Refresh manually to collect later observations.';
};






$('export-review-quotes').onclick=()=>{
 if(busy||!evidenceHistory.length)return;
 try{
  const pack=quoteOnlyResearchPack(scanner,observations,evidenceHistory,new Date().toISOString());
  const url=URL.createObjectURL(new Blob([JSON.stringify(pack,null,2)],{type:'application/json'})),a=document.createElement('a');
  a.href=url;a.download='private-robinhood-quote-only.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  $('status').textContent='Private quote-only snapshot exported. Import into Connections after a full order snapshot to preserve your fills.';
 }catch(e){$('status').textContent='Quote-only export failed: '+e.message;}
};


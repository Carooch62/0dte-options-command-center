import {decodeArchive} from './brokerage-history.js?v=20261007-evidence';
import {requestJSON} from './private-request.js';
import {validateExecutionPack} from './execution-evidence.js?v=20261007-evidence';
import {validatePack,researchDataset,plaidReviewPack,reconcile,providerEventSessionDate} from './dashboard-broker-logic.js?v=20261102-event-date';
const $=id=>document.getElementById(id),esc=x=>String(x??'Unknown').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=x=>x===null||x===undefined?'Unknown':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(x);
const key='0dteBrokerReviewV1';let syncedPack=null;let pack=null,history=[],historyError='',executionRecords=[];
const archiveDays=new Set(),archiveFailures=new Set();let archiveBusy=0;
async function ensureArchives(current){
 const days=[...new Set(reconcile(current).trades.map(r=>{const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(r.time));const field=k=>parts.find(p=>p.type===k).value;return `${field('year')}-${field('month')}-${field('day')}`;}))].filter(day=>!archiveDays.has(day));
 if(!days.length)return false;
 archiveBusy++;days.forEach(day=>archiveDays.add(day));
 await Promise.all(days.map(async day=>{try{
  const r=await fetch(`https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/main/data/archive/${day}/brokerage-scans.json`,{cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error();const scans=decodeArchive(await r.json());history.push(...scans);
 }catch{archiveFailures.add(day);}}));
 archiveBusy--;return true;
}
function dataset(){const d=researchDataset(pack,history,executionRecords);d.scanner_history.archive_days_unavailable=[...archiveFailures];return d;}
try{const r=await fetch('https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/main/data/scan-history.json',{cache:'no-store',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error();history=await r.json();if(!Array.isArray(history))throw Error();}catch{history=[];historyError='Scanner history could not be loaded. Comparisons are unavailable.';}
try{const r=await fetch('https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/main/data/scan-history-recovered.json',{cache:'no-store',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error();const archived=await r.json();if(!Array.isArray(archived))throw Error();history.push(...archived);}catch{historyError+=' Recovered historical snapshots could not be loaded.';}
function comparison(s){
 if(s.status!=='RESEARCH_COMPARISON')return `<p>${s.status==='NO_PRIOR_SNAPSHOT'?'No preceding same-session snapshot retained.':'Ticker absent from the latest preceding snapshot.'}</p>`;
 const tr=s.trend_context;
 const contract=s.contract_evidence;
 return `<p>Snapshot published ${esc(s.published_at)} · ${Number(s.age_minutes).toFixed(1)} minutes before comparison time<br>Comparison grade: ${esc(s.comparison_grade)}<br>Comparison basis: ${esc(s.comparison_time_basis)}<br>Rank ${esc(s.rank)} · stock direction ${s.direction_aligned?'aligned':'not aligned'} with option<br>Historical headline + momentum screen: ${s.setup_qualified===null?'Unknown':s.setup_qualified?'Pass':'Fail'} · catalyst direction and pattern: unverified · chase ${esc(s.chase_risk)}<br>Stock ${money(s.price)} · VWAP ${money(s.vwap)} · trigger ${money(s.trigger_price)}<br>Volume burst ${esc(s.volume_ratio)}× · acceleration ${esc(s.volume_acceleration)}×<br>Daily trend ${esc(tr?.overall_direction)} · alignment ${esc(tr?.alignment)}<br>${['week','two_weeks','month'].map(k=>`${k.replace('_',' ')}: ${esc(tr?.periods?.[k]?.direction)} (${esc(tr?.periods?.[k]?.change_pct)}%)`).join(' · ')}<br>${contract?`Exact archived contract: bid ${money(contract.bid)} / ask ${money(contract.ask)} · delta ${esc(contract.delta)} · theta ${esc(contract.theta)} · source ${esc(contract.source)} · quote time ${esc(contract.option_timestamp||'unknown')}`:'Exact contract was not retained in the bounded pre-entry evidence.'}</p><p class="muted">${esc(s.limitation)}</p>`;
}
function render(){
 if(!pack)return;
 const current=pack;void ensureArchives(current).then(changed=>{if(changed&&pack===current)render();});
 const d=dataset(),net=d.rows.length>0&&d.rows.every(t=>t.net!==null)?d.rows.reduce((a,t)=>a+t.net,0):null;
 $('status').textContent=`${pack.source||'Imported brokerage'} · retrieved ${pack.retrieved_at}\nCoverage: ${pack.coverage?.note||'Unknown completeness'}\nFreshness: ${pack.coverage?.freshness||'unknown'}. ${historyError} Archive dates unavailable: ${[...archiveFailures].join(', ')||'none'}. ${archiveBusy?'Loading session history…':''}`;
 $('summary').textContent=`${d.rows.length} unambiguous round trips · combined P/L after reported fees ${money(net)}. Based on selected provider records only; this is not a complete account performance total.`;
 $('trades').innerHTML=d.rows.map(t=>`<details><summary>${esc(t.ticker)} ${esc(t.strike)} ${esc(t.side)} · expires ${esc(t.expiry)} · ${money(t.net)}</summary><p>${t.qty} contract(s) · ${money(t.entry)} → ${money(t.exit)} · fees ${money(t.fees)}<br>Provider times: ${esc(t.time)} → ${esc(t.closedAt)}<br>Fill evidence: ${esc(t.entry_fill_at)} → ${esc(t.exit_fill_at)}<br>Fill precision: ${esc(t.execution_evidence?.entry?.precision)} → ${esc(t.execution_evidence?.exit?.precision)}<br>${esc(t.timestamp_basis)}</p><b>Prior scanner evidence</b>${comparison(t.scanner)}</details>`).join('')||'No unambiguous option round trips.';
 $('issues').innerHTML=d.issues.map(i=>`<p>${esc(i.symbol)}: ${esc(i.reason)}</p>`).join('')+`<p>${d.issues.length} flagged groups/records. Nonstandard option symbols and non-option records excluded from automatic matching.</p>`;
 $('holdings').innerHTML='<table><tr><th>Holding</th><th>Quantity</th><th>Reported value</th><th>Price as of</th></tr>'+pack.holdings.map(h=>`<tr><td>${esc(h.ticker_symbol||h.name)}</td><td>${esc(h.quantity)}</td><td>${money(h.institution_value)}</td><td>${esc(h.institution_price_datetime||h.institution_price_as_of)}</td></tr>`).join('')+'</table>';
 $('export').disabled=archiveBusy>0;
}
$('execution-file').onchange=async e=>{try{const f=e.target.files[0];if(!f)return;if(f.size>2_000_000)throw Error('File exceeds 2 MB');const next=validateExecutionPack(JSON.parse(await f.text()));executionRecords=next.records;render();$('execution-status').textContent=`${executionRecords.length} user-supplied fill records loaded for this page session.`;}catch(e){$('execution-status').textContent=`Fill import failed: ${e.message}`;}};
$('execution-clear').onclick=()=>{executionRecords=[];render();$('execution-status').textContent='Fill evidence cleared.';};
$('file').onchange=async e=>{try{const f=e.target.files[0];if(!f)return;if(f.size>10_000_000)throw Error('File exceeds 10 MB');const next=validatePack(JSON.parse(await f.text()));researchDataset(next,history);localStorage.setItem(key,JSON.stringify(next));pack=next;render();}catch(e){$('status').textContent=`Import failed: ${e.message}. Existing saved data preserved.`;}};
$('clear').onclick=()=>{localStorage.removeItem(key);pack=syncedPack;$('status').textContent='Saved brokerage data cleared.';for(const id of ['summary','trades','issues','holdings'])$(id).textContent='';$('export').disabled=true;if(pack)render();};
$('export').onclick=()=>{const u=URL.createObjectURL(new Blob([JSON.stringify(dataset(),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download='private-brokerage-research.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
try{const saved=localStorage.getItem(key);if(saved){pack=validatePack(JSON.parse(saved));render();}}catch{$('status').textContent='Saved snapshot could not be read. Import a valid snapshot to replace it.';}

const privateApi=async(path,body)=>{
 return requestJSON(`/private/plaid/${path}`,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json','X-Requested-With':'BrokerageReview'},...(body===undefined?{}:{body:JSON.stringify(body)})},path==='sync'?120000:20000);
};
const plaidStatus=$('plaid-status'),plaidView=$('plaid-snapshot');
function plaidButtons(connected){$('plaid-connect-help').textContent=connected?'Already connected to Plaid. Connect is disabled; use Sync now to collect account records. This does not refresh Robinhood quotes.':'Connect an account to enable account sync. Robinhood quote authorization is separate.';$('plaid-connect').disabled=connected;$('plaid-sync').disabled=!connected;$('plaid-disconnect').disabled=!connected;}
function renderPlaid(snapshot){
 if(!snapshot){plaidView.textContent='No synced snapshot yet.';return;}
 syncedPack=plaidReviewPack(snapshot);pack=syncedPack;render();
 const securities=new Map((snapshot.securities||[]).map(x=>[x.security_id,x]));
 const accounts=new Map((snapshot.accounts||[]).map(x=>[x.account_id,x]));
 const row=(...cells)=>`<tr>${cells.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`;
 const holdings=(snapshot.holdings||[]).map(h=>row(accounts.get(h.account_id)?.name||'Account',securities.get(h.security_id)?.ticker_symbol||securities.get(h.security_id)?.name||'Security',h.quantity,h.institution_value,h.institution_price_as_of||'Unknown')).join('');
 const trades=(snapshot.transactions||[]).slice(0,100).map(t=>row(t.date??'Unknown',providerEventSessionDate(t)||'Unknown',t.name||t.type,securities.get(t.security_id)?.ticker_symbol||'Security',t.quantity,t.amount,t.fees??'Unknown')).join('');
 plaidView.innerHTML=`<p>Last collected: ${esc(snapshot.retrieved_at)} · Provider records ${esc(snapshot.transactions?.length)} / ${esc(snapshot.coverage?.total_transactions)} · ${snapshot.coverage?.complete?'complete for requested date range':'incomplete'}</p><h3>Holdings</h3><table><tr><th>Account</th><th>Security</th><th>Quantity</th><th>Reported value</th><th>Price date</th></tr>${holdings}</table><h3>Latest provider transactions (up to 100)</h3><p class="muted">Settlement date can be later than the trading session. Provider event date is calculated in New York time from transaction_datetime and may reflect order submission, not a confirmed fill. Unknown timestamps remain Unknown.</p><table><tr><th>Settlement date</th><th>Provider event date (ET)</th><th>Action</th><th>Security</th><th>Provider quantity (units unverified)</th><th>Amount</th><th>Fees</th></tr>${trades}</table>`;
}
async function loadPlaid(){
 try{const s=await privateApi('status');plaidButtons(s.connected);plaidStatus.textContent=s.connected?`Connected. Last collected: ${s.last_updated||'waiting for first sync'}.${s.sync_error?` Latest error: ${s.sync_error.message}`:''}`:'Ready to connect through Plaid.';if(s.connected)renderPlaid((await privateApi('snapshot')).snapshot);else {plaidView.textContent='';if(pack===syncedPack){pack=null;for(const id of ['summary','trades','issues','holdings'])$(id).textContent='';$('export').disabled=true;$('status').textContent='No active brokerage snapshot.';}syncedPack=null;}}
 catch(e){plaidButtons(false);$('plaid-connect').disabled=true;$('plaid-connect-help').textContent='Account sync is unavailable. Review the error below and reload after private sign-in.';plaidStatus.textContent=`Automatic sync unavailable: ${e.message}. Manual import still works.`;}
}
$('plaid-connect').onclick=async()=>{
 try{
  $('plaid-connect').disabled=true;plaidStatus.textContent='Opening Plaid…';
  const {link_token}=await privateApi('link-token',{});
  if(!window.Plaid)throw Error('Plaid Link could not load. Open this page in Safari and retry.');
  const handler=window.Plaid.create({token:link_token,onSuccess:async public_token=>{
   try{await privateApi('exchange',{public_token});plaidStatus.textContent='Connected. Collecting your first snapshot…';await privateApi('sync',{});await loadPlaid();}
   catch(e){plaidStatus.textContent=`Connection completed, but sync needs attention: ${e.message}`;await loadPlaid();}
  },onExit:()=>loadPlaid()});handler.open();
 }catch(e){plaidStatus.textContent=`Could not open connection: ${e.message}`;await loadPlaid();}
};
$('plaid-sync').onclick=async()=>{try{plaidStatus.textContent='Collecting provider data…';await privateApi('sync',{});await loadPlaid();}catch(e){plaidStatus.textContent=`Sync failed: ${e.message}`;}};
$('plaid-disconnect').onclick=async()=>{if(!confirm('Disconnect the Plaid account and erase its server snapshot?'))return;try{await privateApi('disconnect',{});executionRecords=[];$('execution-status').textContent='Fill evidence cleared.';await loadPlaid();}catch(e){plaidStatus.textContent=`Disconnect failed: ${e.message}`;}};
await loadPlaid();




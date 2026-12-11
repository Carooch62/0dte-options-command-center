import {publicOptionSuggestions,topContractReview} from './production-option-suggestions.js?v=20261208-3';
import {coverageReport} from './coverage-report.js';
import {attachTradeExitAssistant,purchaseRecordAction} from './trade-exit-assistant.js?v=20261118-benchmarks';
import {loadDashboardSnapshot} from './dashboard-delivery.js';
import {entryReadiness,trendSummary,matchesTrend,quoteKey,observePremiums,premiumChange,positionEstimate,reentryProblem,positionAlerts,validPlan} from './trade-review.js?v=20261002-trend-filters';
import {watchKey,watchTransitions} from './contract-watch.js';
import {signalChecklist,earlyWatchVisible} from './signal-checklist.js?v=20261008-rvol-v1';
import {followExistingScan,refreshProgress,publishedReceipt,closedReceipt,refreshBlocksNewRequest,publicationCheckExpired,verifiedRefresh} from './refresh-progress.js?v=20261106-scan-handoff';
import {thetaDecayPct,expirationView,finite,minutes,snapshotUsable,dataStatus,recordedState,stateLabel,quoteProvenance,matchesState,robinhoodStockUrl,contractExplanation,contractRank,contractShortlist,displayState,selectableContracts,contractGapLabel,tradePL,validTrade,riskSummary} from './dashboard-logic.js?v=20261113-shadow-provenance';
const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const API='https://0dte-options-command-center.h69htk56cq.workers.dev';
const quoteURL=new URL(location.href);
const quotePilot=quoteURL.searchParams.has('live-quotes')?await import('./dashboard-live-quotes.js'):null;
const quoteMode=quotePilot?.liveQuoteMode(quoteURL),quoteDemo=quoteMode==='demo';
const isolatedQuoteTest=!!quoteMode&&location.origin!==API;
const DATA=isolatedQuoteTest||['localhost','127.0.0.1'].includes(location.hostname)?'./data/':'https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/main/data/';
let updateScannerQuotes=()=>{};
let lastChecked=null,checkChanged=false;
let data=null,previous=null,laterExpiryShadow=null,auto=true,timer,loadPromise=null,active=null,polling=false,dataDownloadFailed=false,lastRefresh=null,backendHealth=null,reloadMessage='',schedulerRun=null;
function read(key,fallback){if(isolatedQuoteTest)return fallback;try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}}
function save(key,value){if(isolatedQuoteTest)return true;try{localStorage.setItem(key,JSON.stringify(value));return true;}catch{$('journalNotice').textContent='Browser storage unavailable. Export your backup before leaving.';return false;}}
const oldTrades=read('0dteJournal',[]);
let trades=(Array.isArray(oldTrades)?oldTrades:[]).map(t=>({...t,id:t.id||crypto.randomUUID(),exit:t.exit??null,fees:t.fees||0})).filter(t=>validTrade(t)&&validPlan(t));
save('0dteJournal',trades);
let editingTrade=null;
document.addEventListener('recordNewFill',()=>{editingTrade=null;$('addTrade').textContent='Save trade';});
let premiumHistory=read('0dtePremiumHistory',{});
if(!premiumHistory||Array.isArray(premiumHistory)||typeof premiumHistory!=='object')premiumHistory={};
let settings=read('0dteRisk',{}),stars=read('0dteStars',[]);
let contractWatches=read('0dteContractWatches',[]),watchEvents=read('0dteContractWatchEvents',[]);
if(!Array.isArray(contractWatches))contractWatches=[];
if(!Array.isArray(watchEvents))watchEvents=[];
if(!Array.isArray(stars))stars=[];
const money=n=>finite(n)===null?'—':'$'+Number(n).toFixed(2),value=(n,d=2)=>finite(n)===null?'—':Number(n).toFixed(d),time=ts=>ts&&Number.isFinite(new Date(ts).getTime())?new Date(ts).toLocaleString('en-US',{timeZone:'America/New_York'})+' ET':'Unknown';
function notice(id,text,kind='warn'){$(id).innerHTML=`<div class="notice ${kind}">${esc(text)}</div>`;}
async function json(url,timeout=20000){const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(timeout)});if(!r.ok)throw Error(`HTTP ${r.status}`);return r.json();}
function movePercent(v){const n=finite(v);return `<span class="move ${n>0?'up':n<0?'down':''}">${n===null?'—':(n>0?'+':'')+value(n)+'%'}</span>`;}
function trendContext(x){
 const t=trendSummary(x),labels={ALIGNED:'Matches scan direction',AGAINST_TREND:'Against scan direction',MIXED:'Mixed longer-term trend',UNKNOWN:'Alignment unavailable'},color=t.alignment==='ALIGNED'?'green':t.alignment==='AGAINST_TREND'?'orange':'gray';
 const contextStatus=t.status==='READY'?'Completed daily bars':t.status==='INSUFFICIENT_HISTORY'?'Some horizons lack complete history':t.status==='STALE'?'Historical daily data':t.status==='SOURCE_FAILURE'?'Daily source unavailable; retained history only':'Daily context not recorded yet';
 return `<section class="trend-context"><div class="row"><b>Longer-term trend</b><span class="tag ${color}">${esc(labels[t.alignment])}</span></div><div class="metrics">${t.periods.map(p=>`<div class="metric"><small>${esc(p.label.toUpperCase())} · ${p.sessions} SESSIONS</small><b>${movePercent(p.change)}</b><small>${esc(p.direction)} · highs ${esc(p.highs.toLowerCase())} · lows ${esc(p.lows.toLowerCase())}</small></div>`).join('')}</div><p class="smallnote">${esc(contextStatus)}${t.asOf?' · as of '+esc(t.asOf):''}. Adjusted for splits and dividends. Daily context only; verify today’s entry separately.</p></section>`;
}
function stockLink(ticker){const url=robinhoodStockUrl(ticker);return url?`<a class="broker-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open ${esc(ticker)} in Robinhood ↗</a>`:'';}
function tradeChecklist(x){
 const key=x.ticker+'|'+String(data?.generated_at||'').slice(0,10),plans=read('0dteEntryPlans',{}),p=plans[key]||{};
 return `<section class="entry-plan" data-plan-key="${esc(key)}"><b>Before opening a trade</b><p class="smallnote">${esc(x.expiration_window?'Later-expiry research only':entryReadiness(x,dataDownloadFailed?{...data,generated_at:null}:data))}<br>Setup qualified: ${x.setup_qualified===true?'Yes':x.setup_qualified===false?'No':'Unknown'} · chase ${esc(x.chase_risk||'UNKNOWN')}<br>Bar age ${value(minutes(x.bar_end),1)} min · invalidation ${money(x.invalidation_price)}<br>WATCH is not entry confirmation. Verify the current trigger, bid/ask and quote time.</p><details class="details" data-ticker="${esc(x.ticker)}" data-section="plan"><summary>My entry plan · saved on this device</summary><div class="plan-fields">${[['contract','Contract / expiration','text'],['entry','Intended premium ($/share)','number'],['maxLoss','Maximum planned loss ($)','number'],['exit','Exit / invalidation condition','text']].map(([field,label,type])=>`<label>${label}<input data-plan-field="${field}" type="${type}" ${type==='number'?'min="0" step="0.01"':''} value="${esc(p[field]||'')}"></label>`).join('')}</div><label><input type="checkbox" data-plan-field="checked" ${p.checked&&p.scanId===data?.scan_id?'checked':''}> I checked a fresh setup and current quote</label><p class="smallnote">A personal reminder, not scanner confirmation or an order. Planned loss is not a guaranteed stop; a long option can lose its full premium. Recheck after each new scan.</p><span class="plan-save-status" role="status"></span></details></section>`;
}
document.addEventListener('input',event=>{
 const input=event.target,field=input.dataset?.planField;if(!field)return;
 const box=input.closest('[data-plan-key]'),plans=read('0dteEntryPlans',{}),key=box.dataset.planKey;
 plans[key]={...plans[key],checked:plans[key]?.scanId===data?.scan_id&&!!plans[key]?.checked,[field]:input.type==='checkbox'?input.checked:input.value,scanId:data?.scan_id,updatedAt:new Date().toISOString()};
 const saved=save('0dteEntryPlans',plans);box.querySelector('.plan-save-status').textContent=saved?'Saved on this device':'Could not save on this device';
});
function readinessPanel(x){
 const reasons=Array.isArray(x.qualification_reasons)?x.qualification_reasons:null;
 return `<section class="entry-plan"><b>Entry: ${esc(x.expiration_window?'Later-expiry research only':entryReadiness(x,dataDownloadFailed?{...data,generated_at:null}:data))}</b><p class="smallnote">Recorded state: ${esc(recordedState(x))} · underlying bar age ${value(minutes(x.bar_end),1)} min<br>${reasons===null?'Qualification reasons unavailable in this older snapshot.':reasons.length?'Missing confirmation: '+esc(reasons.join('; ')):'Setup qualification checks passed. Verify the current trigger and quote.'}<br>Contract eligibility alone does not confirm an entry.</p></section>`;
}
function contract(o,ticker){const p=quoteProvenance(o);return `<div class="contract"><div class="smallnote">Bid ${money(o.bid)} · spread ${value(o.spread_pct,1)}% · Δ ${value(o.delta)} · Γ ${value(o.gamma,4)} · volume ${value(o.volume,0)} · OI ${value(o.oi,0)}<br>Theta ${o.theta_available===true?value(o.theta,4):'Unavailable'} · estimated decay / ask ${value(thetaDecayPct(o),1)}% per day<br>${esc(p.source)} · ${esc(p.source_class)} · ${esc(p.freshness)} · ${value(o.distance_pct,1)}% strike distance<br>Quote ${esc(time(p.quote_time))} · collected ${esc(time(p.collected_at))} · minimum delay ${p.minimum_delay_minutes??'unknown'} min · timestamp basis ${esc(p.timestamp_basis)}</div>${stockLink(ticker)}</div>`;}
function displaySuggestions(row,data,min,max){return publicOptionSuggestions(row,data,min,max,Date.now(),{allowHistorical:true});}
function suggestionLabel(pick){return pick?.historical?'HISTORICAL SUGGESTION':'UNVERIFIED SUGGESTION';}
function optionEmptyLabel(row){return !row.expiration_window&&row.chain_status==='EMPTY_UNVERIFIED'&&!row.options?.length?'No same-day contracts returned':contractGapLabel(row);}
function optionEmptyExplanation(row,min,max){return !row.expiration_window&&row.chain_status==='EMPTY_UNVERIFIED'&&!row.options?.length?'This scan returned no same-day contracts for this stock. For later dates, try Expiration → 1 week.':contractExplanation(row,min,max);}
function topReviewMarkup(top){
 const o=top.option;
 return `<span class="tag gray">${top.publicOnly?'UNVERIFIED SUGGESTION':'DELAYED OPTION QUOTE'}</span><small>${top.triggered?'TOP CONTRACT TO REVIEW':'TOP WATCH CONTRACT · NO QUALIFYING TRIGGER'}</small><b>${money(o.strike)} ${esc(o.side.toUpperCase())}</b><span>Observed ask ${money(top.ask)} · ${esc(o.expiry)}</span><span class="smallnote">Bid ${money(top.bid)} · ${money(top.spread)} spread. Exit bid must beat the entry price plus fees to profit. ${top.publicOnly?'Ranked by spread, then strike proximity and volume.':'Top of the existing delta-screened shortlist.'} Profit odds not estimated.</span>`;
}
function suggestionDetails(picks){
 return '<p class="smallnote"><b>'+ (picks[0]?.historical?'Historical suggestions · not current':'Unverified suggestions · research only') +'.</b> These matched the displayed filters except delta, which is unavailable. The public snapshot does not verify a live quote or confirm an entry. Check the exact contract in your broker before acting.</p>'+picks.map(({option:o,bid,ask,spread,volume,historical})=>`<section class="contract-pick"><div class="row"><span class="tag gray">${suggestionLabel({historical})}</span><small>${esc(o.source)}</small></div><h3>${money(o.strike)} ${esc(o.side.toUpperCase())}</h3><p>Expires ${esc(o.expiry)} · observed ask <b>${money(ask)}</b><br><span class="smallnote">Bid ${money(bid)} · spread ${money(spread)} · volume ${value(volume,0)} · delta unavailable · quote time ${esc(o.option_timestamp?time(o.option_timestamp):'unknown')}</span></p></section>`).join('');
}
function contractPicks(x,picks){
 if(!picks.length)return `<p class="smallnote">No contract shortlist: ${esc(optionEmptyExplanation(x,Number($('askMin').value),Number($('askMax').value)))}</p>`;
 return `<div class="smallnote">${x.direction==='UP'?'Calls match the upward stock direction.':'Puts match the downward stock direction.'} Ranked among returned contracts by delta range (|Δ| ${x.expiration_window==='month'?'0.70–0.80':'0.30–0.50'}), then tighter spread, nearer strike, and volume${x.prefer_low_theta?', then lower estimated decay / ask as a tie-break':''}. Your price and decay filters stay in effect.</div>`+picks.map(p=>{const o=p.option,h=premiumHistory[quoteKey(x.ticker,o)],w={ticker:x.ticker,direction:x.direction,contract_id:o.contract_id||`${o.expiry}|${o.side}|${o.strike}`,expiry:o.expiry,side:o.side,strike:o.strike},key=watchKey(w),watched=contractWatches.some(v=>watchKey(v)===key);return `<section class="contract-pick ${p.rank===1?'primary-pick':''}"><div class="row"><span class="tag ${p.label==='PRIMARY WATCH'?'blue':'gray'}">${esc(p.label)}</span><small>Match #${p.rank}</small></div><h3>${esc(x.ticker)} ${money(o.strike)} ${esc(o.side.toUpperCase())}</h3><div>Expires ${esc(o.expiry)} · observed ask <b>${money(o.ask)}</b><br><span class="smallnote">About ${money(o.ask*100)} per standard 100-share contract, before fees</span></div><p class="smallnote">Why it matches: ${p.preferredDelta?'preferred delta':'minimum delta met'} (|Δ| ${value(Math.abs(o.delta))}) · spread ${money(o.spread)} / ${value(o.spread_pct,1)}% · ${value(o.distance_pct,1)}% from the stock · volume ${value(o.volume,0)}.</p><button type="button" data-watch="${esc(encodeURIComponent(JSON.stringify(w)))}" aria-pressed="${watched}">${watched?'Remove contract watch':'Watch this contract'}</button>${readinessPanel(x)}<p><b>Contract: QUALIFIES UNDER YOUR FILTERS</b><br><b>Entry: ${esc(x.expiration_window?'Later-expiry research only':entryReadiness(x,dataDownloadFailed?{...data,generated_at:null}:data))}</b></p><p class="smallnote">${h?`First observed ask ${money(h.firstAsk)} (${esc(time(h.firstSeen))}) → latest observed ${money(h.lastAsk)} (${esc(time(h.lastSeen))}) · ${movePercent(premiumChange(h))}. ${premiumChange(h)>=25?'Premium rose 25% or more; reassess the setup and your maximum entry price.':''}`:'No comparison recorded yet.'}<br>Delayed source observations saved by this browser, not live quotes or fills. Source quote time: ${esc(time(o.option_timestamp))}.</p><p class="pick-guidance">${esc(p.guidance)} Each re-entry requires a new confirmed setup.</p>${contract(o,x.ticker)}</section>`;}).join('');
}
function stateColor(state){return ({'CONFIRMED DELAYED':'green',TRIGGERED:'yellow','SECOND-WAVE':'purple',WATCH:'blue',DECAYING:'orange',PASS:'gray','STALE PRICE DATA':'orange','STALE SCAN':'orange','MARKET CLOSED':'gray','DATA UNAVAILABLE':'red'})[state]||'gray';}
function classicCard(x){const state=recordedState(x),freshness=dataStatus(x,dataDownloadFailed?{...data,generated_at:null}:data),opts=selectableContracts(x,Number($('askMin').value),Number($('askMax').value)),levels=x.key_levels||{},picks=contractShortlist(x,dataDownloadFailed?{...data,generated_at:null}:data,Number($('askMin').value),Number($('askMax').value));
const suggestions=picks.length?[]:displaySuggestions(x,dataDownloadFailed?{...data,generated_at:null}:data,Number($('askMin').value),Number($('askMax').value));
const top=topContractReview(x,dataDownloadFailed?{...data,generated_at:null}:data,picks,suggestions);
const links=(x.news_items||[]).slice(0,1).map(n=>{let safe=false;try{safe=['http:','https:'].includes(new URL(n.url).protocol);}catch{}return safe?`<a target="_blank" rel="noopener" href="${esc(n.url)}">${esc(n.title)}</a>`:esc(n.title);}).join('<br>');
return `<article class="candidate ${!!dataStatus(x,dataDownloadFailed?{...data,generated_at:null}:data)?'stale':''}"><div class="row"><div class="row"><button class="star" data-star="${esc(x.ticker)}" aria-label="Star ${esc(x.ticker)}">${stars.includes(x.ticker)?'★':'☆'}</button><b class="ticker">${esc(x.ticker)}</b></div><div class="candidate-status"><small>LAST STOCK SETUP</small><span class="tag ${stateColor(state)}">${esc(stateLabel(x,state))}</span><small>${x.last_status?.observed_at?`Updated ${esc(new Date(x.last_status.observed_at).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}))} ET`:'No timestamped setup recorded'}</small>${freshness&&x.last_status?'<small class="historical-note">Historical · not a live signal</small>':''}</div></div><div class="row"><strong class="price">${money(x.price)}</strong><span>${esc(x.direction)} · day ${movePercent(x.day_move)} · from open ${movePercent(x.open_move)}</span></div><div class="metrics"><div class="metric"><small>5 MIN</small><b>${movePercent(x.move_5m)}</b></div><div class="metric"><small>15 MIN</small><b>${movePercent(x.recent_move)}</b></div><div class="metric"><small>VOL BURST</small><b>${value(x.volume_ratio)}×</b></div><div class="metric"><small>ACCEL</small><b>${value(x.volume_acceleration)}×</b></div><div class="metric"><small>SCORE</small><b>${value(x.score,1)}</b></div></div>${top?`<div class="contract-preview">${topReviewMarkup(top)}</div>`:''}${trendContext(x)}<div class="smallnote">${esc(x.catalyst_level)} catalyst · ${esc(x.momentum_state)} · chase ${esc(x.chase_risk)}<br>Call/put volume balance: ${esc(x.volume_balance||'UNKNOWN')} · core ETF context ${esc(x.market_alignment||'UNKNOWN')}</div><div class="news">${links||'No company-specific headline confirmed.'}</div><div class="levels"><div class="level"><small>TRIGGER</small><b>${money(x.trigger_price)}</b></div><div class="level"><small>INVALIDATION</small><b>${money(x.invalidation_price)}</b></div><div class="level"><small>VWAP</small><b>${money(x.vwap)}</b></div><div class="level"><small>EXTENSION 1</small><b>${money(levels.target_1)}</b></div><div class="level"><small>EXTENSION 2</small><b>${money(levels.target_2)}</b></div></div><div class="smallnote">${x.second_wave_event?'New development: '+esc(x.second_wave_event)+'<br>':''}Completed bar: ${esc(time(x.bar_end))} · ${x.session_bar_count||0} session bars · ${value(minutes(x.bar_end),1)} min old<br>Options: ${esc(x.chain_status||'UNKNOWN')} · ${opts.length} pass your contract filters</div><details class="details" data-ticker="${esc(x.ticker)}"><summary>${picks.length?`Contracts · ${esc(picks[0].label)}: ${money(picks[0].option.strike)} ${esc(picks[0].option.side.toUpperCase())}`:suggestions.length?`Contracts · ${suggestionLabel(suggestions[0])}: ${money(suggestions[0].option.strike)} ${esc(suggestions[0].option.side.toUpperCase())} · observed ask ${money(suggestions[0].ask)}`:`Contracts · ${esc(optionEmptyLabel(x))}`}</summary>${suggestions.length?suggestionDetails(suggestions):contractPicks(x,picks)}${opts.length>3?`<p class="smallnote">Showing the top 3 of ${opts.length} matching contracts.</p>`:''}<p class="smallnote">${(x.revisit_contracts||[]).length} eligible contracts above $0.30 retained for revisits.<br>${esc(x.option_source||'Chain not attempted')} · quote time ${esc(x.option_data_freshness||'UNKNOWN')}<br>Bar source: ${esc(x.price_source||'Unknown')}. No gamma minimum is assumed. Missing values remain unavailable.</p></details>${tradeChecklist(x)}${stockLink(x.ticker)}<div class="smallnote">Opens the stock page. Choose Trade, then your option expiration and strike. Your phone may open the app or website.</div></article>`;}
function compactCard(x){
 const effective=dataDownloadFailed?{...data,generated_at:null}:data,state=recordedState(x),freshness=dataStatus(x,effective),t=trendSummary(x);
 const min=Number($('askMin').value),max=Number($('askMax').value),picks=contractShortlist(x,effective,min,max),opts=selectableContracts(x,min,max),levels=x.key_levels||{};
 const updated=x.last_status?.observed_at?new Date(x.last_status.observed_at).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' ET':'No status timestamp';
 const alignment={ALIGNED:'Daily trends match scan',AGAINST_TREND:'Against daily trends',MIXED:'Mixed daily trends',UNKNOWN:'Daily alignment unavailable'};
 const links=(x.news_items||[]).slice(0,2).map(n=>{try{if(!['http:','https:'].includes(new URL(n.url).protocol))return esc(n.title);}catch{return esc(n.title);}return `<a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a>`;}).join('<br>');
 const suggestions=picks.length?[]:displaySuggestions(x,effective,min,max),suggested=suggestions[0]?.option;
 const top=topContractReview(x,effective,picks,suggestions);
 const first=picks[0],contractPreview=top?topReviewMarkup(top):first?`<span class="tag ${first.label==='PRIMARY WATCH'?'blue':'gray'}">${esc(first.label)}</span><b>${money(first.option.strike)} ${esc(first.option.side.toUpperCase())}</b><span>Ask ${money(first.option.ask)} · ${esc(first.option.expiry)}</span>`:suggested?`<span class="tag gray">${suggestionLabel(suggestions[0])}</span><b>${money(suggested.strike)} ${esc(suggested.side.toUpperCase())}</b><span>Observed ask ${money(suggested.ask)} · ${esc(suggested.expiry)} · not a live quote</span>`:`<b>${esc(optionEmptyLabel(x))}</b><span>${esc(optionEmptyExplanation(x,min,max))}</span>`;
 return `<article class="candidate compact-card ${freshness?'stale':''}">
 <div class="card-heading"><div class="ticker-group"><button class="star" data-star="${esc(x.ticker)}" aria-label="Star ${esc(x.ticker)}">${stars.includes(x.ticker)?'★':'☆'}</button><b class="ticker">${esc(x.ticker)}</b></div><div class="candidate-status"><small>LAST STOCK SETUP</small><span class="tag ${stateColor(state)}">${esc(stateLabel(x,state))}</span></div></div>
 <div class="status-time">Updated ${esc(updated)}${freshness?'<span class="historical-note">Historical · not a live signal</span>':''}</div>
 ${freshnessStrip(x,first)}<div class="catalyst-preview"><b>${esc(x.catalyst_level||'Unknown')} catalyst</b> · ${links||'No company-specific headline confirmed.'}</div><div class="price-row"><strong class="price">${money(x.price)}</strong><div class="price-change"><b>${esc(x.direction)}</b><span>Day ${movePercent(x.day_move)} · open ${movePercent(x.open_move)}</span></div></div>
 <div class="quick-metrics"><div><small>5 MIN</small><b>${movePercent(x.move_5m)}</b></div><div><small>15 MIN</small><b>${movePercent(x.recent_move)}</b></div><div><small>VOLUME BURST</small><b>${value(x.volume_ratio)}×</b></div></div>
 <div class="trend-strip" aria-label="Daily trend summary">${t.periods.map((p,i)=>`<div><small>${['1W','2W','1M'][i]}</small><b>${movePercent(p.change)}</b><span>${esc(p.direction)}</span></div>`).join('')}</div><p class="trend-caption">${esc(alignment[t.alignment])} · ${t.asOf?'daily bars '+esc(t.asOf):'daily data unavailable'}${t.status!=='READY'?' · '+esc(t.status):''}</p>
 <details class="details contract-details" data-ticker="${esc(x.ticker)}" data-section="contracts"><summary><small>CONTRACT SHORTLIST</small><div class="contract-preview"${quoteMode?' data-quote-contract="'+esc(JSON.stringify(quotePilot.displayContract(x.ticker,top?.option||first?.option||suggested)))+'"':''}>${contractPreview}</div><span class="disclosure-hint">View contracts &amp; quote details</span></summary>${suggestions.length?suggestionDetails(suggestions):contractPicks(x,picks)}${opts.length>3?`<p class="smallnote">Top 3 of ${opts.length} matching contracts.</p>`:''}<p class="smallnote">${(x.revisit_contracts||[]).length} eligible contracts above $0.30 retained for revisits. ${esc(x.option_source||'Chain not attempted')} · ${esc(x.option_data_freshness||'UNKNOWN')}.</p></details>
 <details class="details setup-details" data-ticker="${esc(x.ticker)}" data-section="setup"><summary>Setup, trends &amp; sources <span class="disclosure-hint">Levels · catalyst · freshness</span></summary><p class="smallnote">${esc(entryReadiness(x,effective))}. ${freshness?esc(freshness.detail):'Delayed research data; verify current quotes.'}</p><div class="levels">${[['TRIGGER',x.trigger_price],['INVALIDATION',x.invalidation_price],['VWAP',x.vwap],['EXTENSION 1',levels.target_1],['EXTENSION 2',levels.target_2]].map(([label,n])=>`<div class="level"><small>${label}</small><b>${money(n)}</b></div>`).join('')}</div><p class="smallnote">Score ${value(x.score,1)} · acceleration ${value(x.volume_acceleration)}×<br>${esc(x.catalyst_level)} catalyst · ${esc(x.momentum_state)} · chase ${esc(x.chase_risk)}<br>Call/put volume balance ${esc(x.volume_balance||'UNKNOWN')} · core ETF context ${esc(x.market_alignment||'UNKNOWN')}</p>${trendContext(x)}<div class="news">${links||'No company-specific headline confirmed.'}</div><p class="smallnote">${x.second_wave_event?'Development: '+esc(x.second_wave_event)+'<br>':''}Completed bar ${esc(time(x.bar_end))} · ${x.session_bar_count||0} session bars · ${value(minutes(x.bar_end),1)} min old.<br>Options ${esc(x.chain_status||'UNKNOWN')} · ${opts.length} pass your filters.<br>Bar source ${esc(x.price_source||'Unknown')}.</p></details>
 ${tradeChecklist(x)}<div class="card-footer">${stockLink(x.ticker)}<small>Opens stock page · choose Trade</small></div></article>`;
}

function streamlinedCard(html,x){
 const template=document.createElement('template');template.innerHTML=html;
 const article=template.content.firstElementChild,drawer=document.createElement('details');
 drawer.className='details clean-drawer';drawer.dataset.ticker=x.ticker;drawer.dataset.section='all';
 drawer.innerHTML='<summary>Details &amp; entry plan <span class="disclosure-hint">Contracts · trends · evidence · sources</span></summary>';
 // Preserve all controls and evidence; only rearrange their presentation.
 const preview=article.querySelector('.contract-preview');
 if(preview){const box=document.createElement('div');box.className='clean-contract';box.append(preview);article.querySelector('.price-row')?.after(box);}
 const brief=document.createElement('div');brief.className='clean-levels';
 const pick=contractShortlist(x,dataDownloadFailed?{...data,generated_at:null}:data,Number($('askMin').value),Number($('askMax').value))[0]?.option;
 if(quoteMode){
  const exact=preview?.dataset.quoteContract?JSON.parse(preview.dataset.quoteContract):quotePilot.displayContract(x.ticker,pick);
  article.dataset.quoteTicker=x.ticker;
  if(exact)article.dataset.quoteContract=JSON.stringify(exact);
  const stock=document.createElement('p');stock.className='smallnote clean-quote';stock.dataset.liveStock='';
  const price=article.querySelector('.price');
  if(price){
   const caption=document.createElement('small');caption.className='smallnote';caption.textContent='Scanner bar';
   price.before(caption,' ');price.closest('.price-row,.row')?.before(stock);
  }
  if(exact){
   const option=document.createElement('p');option.className='smallnote clean-quote';option.dataset.liveOption='';
   (article.querySelector('.clean-contract')||stock).after(option);
  }
 }
 const action=purchaseRecordAction(x,pick),record=document.createElement('button');
 record.type='button';record.className='record-purchase';record.dataset.recordFill=encodeURIComponent(JSON.stringify(action.contract));record.textContent=action.label;
 const purchase=document.createElement('div');purchase.className='purchase-action';purchase.append(record);
 const hint=document.createElement('p');hint.className='smallnote';hint.textContent=pick?'Records a purchase you already made. Enter your actual fill; nothing is bought here.':'Already bought an option? Enter its exact contract and actual fill. This does not make it scanner-qualified.';purchase.append(hint);
 (article.querySelector('.clean-contract')||article.querySelector('.price-row')||article.querySelector('.row'))?.after(purchase);
 brief.innerHTML='<span>Trigger <b>'+money(x.trigger_price)+'</b></span><span>Invalidation <b>'+money(x.invalidation_price)+'</b></span>';
 article.querySelector('.quick-metrics')?.after(brief);
 const ages=article.querySelector('.source-ages');
 if(ages){const summary=document.createElement('p');summary.className='clean-quote smallnote';const picked=contractShortlist(x,dataDownloadFailed?{...data,generated_at:null}:data,Number($('askMin').value),Number($('askMax').value))[0]?.option;
 summary.textContent=(ages.querySelector('b')?.textContent||'Research only')+' · Stock '+shortAge(x.bar_end)+(picked?' · Option '+shortAge(picked.option_timestamp):'');
 ages.before(summary);drawer.append(ages);}
 for(const node of [...article.querySelectorAll(':scope > .details,:scope > .trend-strip,:scope > .trend-caption,:scope > .entry-plan,:scope > .status-time')])drawer.append(node);
 article.querySelector('.card-footer')?.before(drawer);
 if(!drawer.isConnected&&!article.contains(drawer))article.append(drawer);
 return article.outerHTML;
}
function shortAge(ts){const age=minutes(ts);return age===null||age<-.5?'time unknown':Math.max(0,age).toFixed(1)+'m old';}

function card(x){
 const effective=dataDownloadFailed?{...data,generated_at:null}:data;
 const checks=signalChecklist(x,effective,Number($('askMin').value),Number($('askMax').value));
 const panel=`<details class="details" data-ticker="${esc(x.ticker)}" data-section="signals"><summary>Why this setup · signal checklist${earlyWatchVisible(x,effective)?' · EARLY WATCH (shadow)':''}</summary><p class="smallnote">Evidence checklist, not a confidence percentage. Shadow patterns and RVOL do not change scores or entry eligibility. OBSERVED means measured—not a pass.</p>${checks.map(c=>`<div class="change-item"><b>${esc(c.label)}: ${esc(c.state)}</b><p class="smallnote">${esc(c.detail)}</p></div>`).join('')}</details>`;
 return streamlinedCard((document.body.classList.contains('compact-glass')?compactCard(x):classicCard(x)).replace(/(<article[^>]*>)/,'$1'+panel),x);
}
const filterDefaults={thetaMax:'prefer',expiration:'today',state:'ACTIVE',direction:'ALL',trendPeriod:'overall',trendDirection:'ALL',trendAlignment:'ALL',catalyst:'ALL',askMin:'0.10',askMax:'0.30',onlyContracts:'all',sort:'state'};
function ageLabel(ts){const age=minutes(ts);return age===null||age<-.5?'Unknown time':`${Math.max(0,age).toFixed(1)} min old · ${time(ts)}`;}
function freshnessStrip(x,first){
 const news=(x.news_items||[])[0],headlineAge=news?.published_at?ageLabel(news.published_at):finite(news?.age_hours)!==null?`About ${news.age_hours} hours old at scan time; publication timestamp unavailable`:'Unknown time';
 const q=first?.option,p=quoteProvenance(q),problem=dataStatus(x,dataDownloadFailed?{...data,generated_at:null}:data);
 return `<div class="source-ages"><b>${problem?'RESEARCH ONLY · '+esc(problem.state):'Delayed research · verify current quotes'}</b><span>Stock bar: ${esc(ageLabel(x.bar_end))}</span><span>Shortlisted option: ${q?esc(ageLabel(p.quote_time)):esc(optionEmptyLabel(x))}${q?' · '+esc(p.source_class)+' · '+esc(p.source)+' · minimum delay '+esc(p.minimum_delay_minutes??'unknown')+' min · collected '+esc(time(p.collected_at))+' · timestamp basis '+esc(p.timestamp_basis):''}</span><span>Headline: ${esc(headlineAge)}</span></div>`;
}
function renderChanges(){
 const prefix=lastChecked?`Checked ${time(lastChecked)} · ${checkChanged?'New published scan loaded.':'No newer scan published.'}`:'Waiting for first successful check.';
 if(!previous||String(previous.session_open_at)!==String(data.session_open_at)||!data.session_open_at){$('changes').textContent=prefix+' Comparison starts after the next distinct scan in this session.';return;}
 const prior=new Map((previous.candidates||[]).map(x=>[x.ticker,x])),items=[];
 for(const row of data.candidates||[]){const old=prior.get(row.ticker);if(!old){items.push(`${row.ticker}: new to scanned results`);continue;}
 const details=[];if(recordedState(old)!==recordedState(row))details.push(`${recordedState(old)} → ${recordedState(row)}`);
 const a=finite(old.price),b=finite(row.price);if(a!==null&&a>0&&b!==null&&old.bar_end!==row.bar_end&&Math.abs((b/a-1)*100)>=.5)details.push(`stock ${(b/a*100-100).toFixed(2)}%`);
 const v=finite(old.volume_ratio),w=finite(row.volume_ratio);if(v!==null&&w!==null&&old.bar_end!==row.bar_end&&Math.abs(w-v)>=1)details.push(`volume burst ${v.toFixed(1)}× → ${w.toFixed(1)}×`);
 if(details.length)items.push(`${row.ticker}: ${details.join(' · ')}`);}
 $('changes').innerHTML=`<p class="smallnote">${esc(prefix)}<br>Compared ${esc(time(previous.generated_at))} → ${esc(time(data.generated_at))}. Stock threshold 0.5%; volume burst change 1×. Missing rows can reflect coverage changes.</p>`+(items.length?items.slice(0,30).map(t=>`<div class="change-item">${esc(t)}</div>`).join('')+(items.length>30?`<p>${items.length-30} additional changes.</p>`:''):'No state changes, new candidates, or moves above these thresholds.');
}
function persistFilters(){save('0dteCleanDashboardFilters',Object.fromEntries(Object.keys(filterDefaults).map(id=>[id,$(id).value])));}
function restoreFilters(values){if(!values||typeof values!=='object')return;for(const id of Object.keys(filterDefaults)){const el=$(id),v=values[id];if(typeof v!=='string')continue;if(el.tagName==='SELECT'&&![...el.options].some(o=>o.value===v))continue;if(el.type==='number'&&(finite(v)===null||Number(v)<0))continue;el.value=v;}}
const storedFilters=read('0dteCleanDashboardFilters',{});
if(!read('0dteSkipDefaultMigrated',false)){
 if(storedFilters.state==='ALL')storedFilters.state='ACTIVE';
 save('0dteSkipDefaultMigrated',true);
}
restoreFilters(storedFilters);
const shortcuts=document.createElement('div');shortcuts.className='controls';shortcuts.setAttribute('aria-label','Saved dashboard views');
shortcuts.innerHTML='<button data-view="starred">★ Watchlist</button><button data-view="calls">Calls</button><button data-view="puts">Puts</button><button data-view="preferred">$0.10–$0.30</button><button data-view="save">Save this view</button><button data-view="restore">My saved view</button><span id="viewNotice" role="status" class="smallnote">Filters remembered on this device</span>';
$('activeFilters')?.before(shortcuts);
shortcuts.onclick=e=>{const view=e.target.dataset.view;if(!view)return;if(view==='save'){const ok=save('0dteCleanSavedView',Object.fromEntries(Object.keys(filterDefaults).map(id=>[id,$(id).value])));$('viewNotice').textContent=ok?'View saved on this device':'Could not save view';return;}if(view==='restore'){const saved=read('0dteCleanSavedView',null);if(!saved){$('viewNotice').textContent='Save a view first';return;}restoreFilters(saved);}else if(view==='starred')$('onlyContracts').value='starred';else if(view==='calls'||view==='puts')$('direction').value=view==='calls'?'UP':'DOWN';else if(view==='preferred'){ $('askMin').value='0.10';$('askMax').value='0.30';$('onlyContracts').value='contracts';}applyFilters();};
function renderFilterChips(){
 if(!$('activeFilters'))return;
 const labels={thetaMax:'Time decay',expiration:'Expiration',state:'State',direction:'Direction',trendPeriod:'Timeframe',trendDirection:'Trend',trendAlignment:'Alignment',catalyst:'Catalyst',onlyContracts:'Display',sort:'Sort'};
 const changed=Object.keys(filterDefaults).filter(id=>['askMin','askMax'].includes(id)?Number($(id).value)!==Number(filterDefaults[id]):$(id).value!==filterDefaults[id]);
 const chips=changed.filter(id=>!['askMin','askMax'].includes(id)).map(id=>`<button class="filter-chip" data-clear-filter="${id}" aria-label="Clear ${esc(labels[id])} filter">${esc($(id).selectedOptions[0].textContent)} <span aria-hidden="true">×</span></button>`);
 if(changed.some(id=>['askMin','askMax'].includes(id)))chips.push(`<button class="filter-chip" data-clear-filter="price" aria-label="Reset ask range">Ask ${money($('askMin').value)}–${money($('askMax').value)} <span aria-hidden="true">×</span></button>`);
 $('activeFilters').innerHTML=chips.join('')+(changed.length?'<button class="filter-reset" data-clear-filter="all">Reset all</button>':'');
 $('filterSummary').textContent=`${changed.length?changed.length+' controls changed':'All candidates'} · ask ${money($('askMin').value)}–${money($('askMax').value)}`;
}

function tickerMatches(ticker,query){return String(ticker||'').toUpperCase().includes(String(query||'').trim().toUpperCase());}
const navigation=document.createElement('div');navigation.className='board-navigation';
navigation.innerHTML='<label>Find a ticker<input id="tickerSearch" type="search" placeholder="e.g. NVDA" autocomplete="off" autocapitalize="characters" spellcheck="false"></label><div class="controls"><button id="allStocks" type="button">All stocks</button><button id="watchStocks" type="button">★ Watchlist</button><button id="clearSearch" type="button">Clear search</button></div><p id="watchlistNotice" class="smallnote" role="status"></p>';
$('board').before(navigation);
$('tickerSearch').addEventListener('input',()=>render());
$('clearSearch').onclick=()=>{$('tickerSearch').value='';render();$('tickerSearch').focus();};
$('allStocks').onclick=()=>{$('onlyContracts').value='all';persistFilters();render();};
$('watchStocks').onclick=()=>{$('onlyContracts').value='starred';persistFilters();render();};
const expandedCards=new Set();
$('board').addEventListener('toggle',event=>{const el=event.target;if(el.tagName!=='DETAILS'||!el.dataset.ticker||!el.isConnected)return;const key=el.dataset.ticker+'|'+(el.dataset.section||'contracts');if(el.open)expandedCards.add(key);else expandedCards.delete(key);},true);
function boardAnchor(){const el=[...$('board').querySelectorAll('article')].find(el=>el.getBoundingClientRect().bottom>0);return el?{ticker:el.querySelector('[data-star]')?.dataset.star,top:el.getBoundingClientRect().top}:null;}
function restoreBoardAnchor(anchor){if(!anchor||anchor.top>innerHeight)return;const el=[...$('board').querySelectorAll('article')].find(el=>el.querySelector('[data-star]')?.dataset.star===anchor.ticker);if(el)window.scrollBy(0,el.getBoundingClientRect().top-anchor.top);}

const earlyPanel=document.createElement('section');earlyPanel.className='panel';earlyPanel.id='earlyWatchPanel';
earlyPanel.innerHTML='<h2>EARLY WATCH · shadow research</h2><p class="smallnote">Pre-breakout pattern hypotheses, not entry signals. Requires a company catalyst, compression, quiet volume, directional structure and proximity to a level. Uses completed bars only. Existing ranking and contract gates remain unchanged.</p><div id="earlyWatchList"></div>';
$('candidateBoard').before(earlyPanel);
const laterExpiryPanel=document.createElement('section');laterExpiryPanel.className='panel';laterExpiryPanel.id='laterExpiryShadowPanel';
laterExpiryPanel.innerHTML='<h2>1–7 DTE · shadow coverage</h2><p class="smallnote">Research-only rotating coverage. It has no ranking, eligibility, scoring, or alert effect.</p><div id="laterExpiryShadowList"></div>';
$('candidateBoard').before(laterExpiryPanel);
const suggestionsNotice=document.createElement('p');suggestionsNotice.className='smallnote';suggestionsNotice.hidden=true;
const showResearch=document.createElement('button');showResearch.type='button';showResearch.textContent='Show all matching contracts';
const suggestionsNote=document.createTextNode('');
suggestionsNotice.append(suggestionsNote,showResearch);
$('board').before(suggestionsNotice);
showResearch.onclick=()=>{$('state').value='ALL';$('onlyContracts').value='contracts';persistFilters();render();};
const contractWatchPanel=document.createElement('section');contractWatchPanel.className='panel';contractWatchPanel.id='contractWatchPanel';
contractWatchPanel.innerHTML='<h2>Contract watch</h2><p class="smallnote">Saved on this device. Status changes come from published delayed research; verify live Robinhood quotes before any decision. In-page alerts appear while this page reloads. Discord monitoring requires an explicit private sync and remains off until the service is enabled.</p><div id="contractWatchList" role="status" aria-live="polite"></div><button type="button" id="syncContractWatches">Sync watches for Discord</button> <button type="button" id="testWatchDiscord" disabled>Send Discord test message</button><p id="watchSyncStatus" class="smallnote" role="status"></p>';
$('candidateBoard').before(contractWatchPanel);
if(location.origin!==API){$('syncContractWatches').disabled=true;$('watchSyncStatus').innerHTML=`Open the <a href="${API}/dashboard_clean.html" target="_blank" rel="noopener">Cloudflare dashboard</a> to sign in and sync watches privately.`;}
async function syncContractWatches(){
 if(location.origin!==API)return;
 const status=$('watchSyncStatus');status.textContent='Syncing private watches…';
 try{
  const response=await fetch('/private/watch',{method:'PUT',headers:{'Content-Type':'application/json','X-Requested-With':'ContractWatch'},body:JSON.stringify({watches:contractWatches}),credentials:'same-origin'});const result=await response.json();if(!response.ok)throw Error(result.error||`HTTP ${response.status}`);
  status.textContent='Write accepted. Reading the private list back…';
  for(let attempt=0;attempt<3;attempt++){
   if(attempt)await new Promise(resolve=>setTimeout(resolve,attempt*1200));
   const check=await fetch('/private/watch',{credentials:'same-origin',cache:'no-store'});const saved=await check.json();if(!check.ok)throw Error(saved.error||`Read-back HTTP ${check.status}`);
   $('testWatchDiscord').disabled=!saved.test_available;
   if(saved.revision===result.revision&&saved.watches.length===result.count&&saved.watches.map(watchKey).sort().join('\n')===contractWatches.map(watchKey).sort().join('\n')){
    status.textContent=`Confirmed ${saved.watches.length} watches privately. Discord delivery ${saved.enabled?'enabled':'not enabled yet'}.`;return;
   }
  }
  status.textContent='Write accepted, but read-back is still pending. Cloudflare storage may take up to a minute to converge; refresh and check again before enabling alerts.';
 }
 catch(e){status.textContent=`Private sync failed: ${e.message}. Local watches remain on this device; Discord list may differ.`;}
}
$('syncContractWatches').onclick=syncContractWatches;
if(location.origin===API)fetch('/private/watch',{credentials:'same-origin',cache:'no-store'}).then(async response=>{
 if(!response.ok)return;const saved=await response.json();$('testWatchDiscord').disabled=!saved.test_available;
 $('watchSyncStatus').textContent=`Private list: ${saved.watches.length} watches. Device list: ${contractWatches.length}. Discord delivery ${saved.enabled?'enabled':'not enabled yet'}. Sync after any change.`;
}).catch(()=>{});
$('testWatchDiscord').onclick=async()=>{
 if(!confirm('Send one TEST ONLY message to your configured Discord channel now?'))return;
 const button=$('testWatchDiscord'),status=$('watchSyncStatus');button.disabled=true;status.textContent='Sending one Discord test message…';
 try{const response=await fetch('/private/watch',{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'ContractWatch'},credentials:'same-origin',body:JSON.stringify({action:'test'})});const result=await response.json();if(!response.ok)throw Error(result.error||`HTTP ${response.status}`);status.textContent='Discord test message accepted. Check your channel. Scheduled alerts remain controlled by the separate enable switch.';}
 catch(e){status.textContent=`Discord test failed: ${e.message}. No scheduled alerts were enabled.`;}
 finally{button.disabled=false;}
};
function renderContractWatches(){
 const rows=new Map((data?.candidates||[]).map(x=>[x.ticker,x]));
 $('contractWatchList').innerHTML=contractWatches.length?contractWatches.map(w=>{
  const row=rows.get(w.ticker),key=watchKey(w),alerts=watchEvents.filter(e=>e.key.endsWith('|'+key));
  const expired=w.expiry<data.generated_at.slice(0,10);
  const status=expired?'EXPIRED':row?.direction!==w.direction?'DIRECTION CHANGED':row?.execution_state||'NOT IN THIS SCAN';
  return `<div class="change-item"><b>${esc(w.ticker)} ${money(w.strike)} ${esc(String(w.side).toUpperCase())} · ${esc(w.expiry)}</b> <span class="tag ${stateColor(status)}">${esc(status)}</span>${alerts.length?'<p class="smallnote">WATCH → TRIGGERED observed '+esc(time(alerts[0].generated_at))+'; live quote and setup recheck required.</p>':''}<p class="smallnote">${expired?'Expired contract. ':''}Scanner state is for the stock/direction, not proof this exact option still qualifies.</p><button type="button" data-remove-watch="${esc(key)}">Remove</button></div>`;
 }).join(''):'<p class="smallnote">No contracts saved. Open a candidate’s contract shortlist and tap Watch this contract.</p>';
}
contractWatchPanel.addEventListener('click',e=>{const key=e.target.closest('[data-remove-watch]')?.dataset.removeWatch;if(!key)return;contractWatches=contractWatches.filter(w=>watchKey(w)!==key);save('0dteContractWatches',contractWatches);renderContractWatches();render();});
function needsFullSnapshot(){
 return data?.delivery_window==='today'&&$('expiration').value!=='today';
}
function applyFilters(){
 persistFilters();render();
 if(needsFullSnapshot())void load();
}
function render(){if(!data)return;
 renderContractWatches();
 if(typeof renderLaterExpiryShadow==='function')renderLaterExpiryShadow();
 const anchor=boardAnchor();
 const age=minutes(data.generated_at),usable=!dataDownloadFailed&&snapshotUsable(data);
 const sessionKnown=Date.now()>=Date.parse(data.session_open_at)&&Date.now()<Date.parse(data.session_close_at);
 $('session').textContent=sessionKnown?'REGULAR SESSION':'OUTSIDE VERIFIED SESSION';
 notice('freshness',`${usable?'Research snapshot':'STALE / RESEARCH ONLY'} · generated ${time(data.generated_at)} · ${age===null?'unknown age':value(age,1)+' min old'}. Options remain delayed; unknown quote times cannot confirm an entry.`,usable?'warn':'bad');
 // Update freshness above even while protecting an in-progress entry-plan edit.
 if($('board').contains(document.activeElement)&&document.activeElement.matches('input,textarea,select'))return;
 if(needsFullSnapshot()){
   $('board').textContent='Full expiration snapshot required.';
   $('earlyWatchList').replaceChildren();$('shown').textContent='';suggestionsNotice.hidden=true;
   renderFilterChips();
   return;
 }
 const all=(data.candidates||[]).map(x=>({...expirationView(x,$('expiration').value),prefer_low_theta:$('thetaMax').value!=='off',theta_limit_pct:['prefer','off'].includes($('thetaMax').value)?null:Number($('thetaMax').value)})),counts={};for(const x of all){const s=recordedState(x);counts[s]=(counts[s]||0)+1;}
 const c=data.coverage||{};
 $('stats').innerHTML=[['STOCK ROWS',c.stocks_received??data.scanned_rows??0],['CHAIN ATTEMPTS',c.chains_attempted??'Unknown'],['WITH SAME-DAY CHAIN',c.chains_with_contracts??'Unknown'],['LAST TRIGGERED',counts.TRIGGERED||0],['LAST SECOND-WAVE',counts['SECOND-WAVE']||0],['LAST CONFIRMED',counts['CONFIRMED DELAYED']||0]].map(([a,b])=>`<div class="panel stat"><b>${esc(b)}</b><span>${a}</span></div>`).join('');
 const report=coverageReport(c);
 $('coverage').textContent=`${report.summary} ${report.incomplete?'Missed-candidate analysis is incomplete because not all chains were checked. ':''}Universe: ${data.universe_size??'unknown'} · ${c.chains_not_attempted??'unknown'} chains not yet attempted · ${Object.entries(c.chain_status_counts||{}).map(([a,b])=>a+': '+b).join(' · ')}. Broader discovery: ${Object.entries(data.discovery||{}).map(([a,b])=>a+' '+b.status).join(', ')}.`;
 const min=Number($('askMin').value),max=Number($('askMax').value);$('filterNotice').textContent=(!Number.isFinite(min)||!Number.isFinite(max)||min<0||max<min)?'Enter a valid minimum and maximum.':'';
 const effective=dataDownloadFailed?{...data,generated_at:null}:data,suggestionCache=new Map();
 const getSuggestions=x=>{if(!suggestionCache.has(x))suggestionCache.set(x,displaySuggestions(x,effective,min,max));return suggestionCache.get(x);};
 const scope=all.filter(x=>tickerMatches(x.ticker,$('tickerSearch').value)&&($('direction').value==='ALL'||x.direction===$('direction').value)&&matchesTrend(x,$('trendPeriod').value,$('trendDirection').value,$('trendAlignment').value,effective)&&($('catalyst').value==='ALL'||x.catalyst_level===$('catalyst').value));
 const mode=$('onlyContracts').value;
 let rows=scope.filter(x=>matchesState(x,effective,$('state').value)&&(mode!=='contracts'||selectableContracts(x,min,max).length||getSuggestions(x).length)&&(mode!=='starred'||stars.includes(x.ticker)));
 const more=$('state').value==='ACTIVE'&&mode!=='starred'&&!rows.some(x=>getSuggestions(x).length)&&scope.some(x=>recordedState(x)==='PASS'&&getSuggestions(x).length);
 suggestionsNotice.hidden=!more;
 suggestionsNote.textContent=more?'Unverified suggestions match your option filters on stocks marked SKIP. These are research ideas, not stock triggers. ':'';
 const order={'CONFIRMED DELAYED':7,TRIGGERED:6,'SECOND-WAVE':5,WATCH:4,DECAYING:3,PASS:2,'STALE PRICE DATA':1,'STALE SCAN':1,'MARKET CLOSED':1,'DATA UNAVAILABLE':0};
 rows.sort((a,b)=>$('sort').value==='score'?(b.score||0)-(a.score||0):$('sort').value==='move'?Math.abs(b.move_5m||0)-Math.abs(a.move_5m||0):(order[recordedState(b)]||0)-(order[recordedState(a)]||0)||contractRank(b,min,max)-contractRank(a,min,max)||(b.score||0)-(a.score||0));
 const early=rows.filter(x=>earlyWatchVisible(x,dataDownloadFailed?{...data,generated_at:null}:data));
 $('earlyWatchList').innerHTML=early.length?early.map(x=>`<div class="change-item"><b>${esc(x.ticker)} · ${esc(x.direction)} · EARLY WATCH</b><p class="smallnote">Observed stock ${money(x.price)} · reference trigger ${money(x.pattern_research.trigger)} · bar ${esc(time(x.bar_end))}. Await a fresh level break with volume and qualifying option quotes; no entry approval.</p>${stockLink(x.ticker)}</div>`).join(''):'<p class="smallnote">No fresh shadow patterns match these filters. Older snapshots without pattern evidence remain unknown; no setup is manufactured.</p>';
 const detailKey=d=>d.dataset.ticker+'|'+(d.dataset.section||'contracts');
 const opened=new Set([...expandedCards,...[...$('board').querySelectorAll('details[open]')].map(detailKey)]);
 $('shown').textContent=rows.length+' candidates';$('board').innerHTML=rows.map(card).join('')||'<p class="empty">No candidates match. Clear the search or adjust your filters. Star a stock to add it to your watchlist.</p>';
 for(const details of $('board').querySelectorAll('details'))details.open=opened.has(detailKey(details));
 updateScannerQuotes();
 const watching=$('onlyContracts').value==='starred',available=new Set(all.map(x=>x.ticker)),missing=stars.filter(t=>!available.has(t));
 $('watchStocks').textContent='★ Watchlist ('+stars.length+')';
 $('watchStocks').setAttribute('aria-pressed',String(watching));$('allStocks').setAttribute('aria-pressed',String(!watching));
 $('watchlistNotice').textContent=watching?(stars.length?rows.length+' shown of '+stars.length+' starred. Other filters still apply.'+(missing.length?' Not in this scan: '+missing.join(', ')+'.':''):'Your watchlist is empty. Open All stocks and tap a star. Stars are saved on this device.'):'Search covers tickers in this scan. Other filters still apply.';
 renderFilterChips();
 renderChanges();
 const f=data.option_feedback||{};$('feedback').innerHTML=`<p>${f.today_count||0} observations recorded today.</p>`+(f.recent||[]).slice(-5).reverse().map(x=>`<div class="change-item"><b>${esc(x.ticker)} ${esc(x.side)} ${money(x.strike)}</b> · observed ask ${money(x.entry_ask)} · ${esc(time(x.observed_at))}<br>${Object.entries(x.markouts||{}).map(([h,m])=>`${h}m: bid ${money(m.exit_bid)}, gross quote change ${money(m.gross_quote_change_per_contract)} / contract · ${esc(m.interpretation)}`).join('<br>')||'Waiting for a later, changed source snapshot.'}</div>`).join('');
 restoreBoardAnchor(anchor);
}
function renderLaterExpiryShadow(){
 const target=$('laterExpiryShadowList');if(!target)return;
 if(!laterExpiryShadow){target.innerHTML='<p class="smallnote">No shadow coverage artifact has published yet.</p>';return;}
 const rows=laterExpiryShadow.candidates||[];
 const header=`<p class="smallnote">Generated ${esc(time(laterExpiryShadow.generated_at))} · source scan ${esc(laterExpiryShadow.source_scan_id||'unknown')} · ranking ${esc(laterExpiryShadow.ranking_effect)} · eligibility ${esc(laterExpiryShadow.eligibility_effect)} · alerts ${esc(laterExpiryShadow.alert_effect)}</p>`;
 target.innerHTML=header+(rows.length?rows.map(x=>`<div class="change-item"><b>${esc(x.ticker)} · ${esc(x.direction)} · 1–7 DTE SHADOW</b><p class="smallnote">${(x.contracts||[]).length} eligible delayed-research contracts retained. Chain ${esc(x.chain_status||'UNKNOWN')}; this is not an entry signal.</p></div>`).join(''):'<p class="smallnote">No eligible 1–7 DTE contracts were retained in this rotation.</p>');
}
function rememberRefresh(r){lastRefresh=r;save('0dteLastRefresh',r);}
function renderRefresh(){
 const r=active||lastRefresh;
 enableScan(!refreshBlocksNewRequest(active));
 const steps=r&&!r.busy?refreshProgress({requestStatus:r.requestStatus,run:r.run,published:!!r.receipt,closed:!!r.closed,waiting:!!r.waiting,following:r.following}):[];
 if(r?.unverified){for(const step of steps)if(step.state==='active'||step.state==='waiting'){step.state='unverified';step.detail='Publication could not be verified';}steps.at(-1).label='Check ended';}
 const elapsed=r?Math.max(0,Math.floor(((r.finished||Date.now())-r.started)/1000)):0;
 let message=r?.message||'Ready to refresh. Live progress will appear here.';
 if(r?.receipt){const c=r.receipt.coverage||{};message=`Refresh completed. Published ${time(r.receipt.generated_at)} · ${c.stocks_received??'—'} stock rows · ${c.chains_attempted??'—'} chain checks.${data?.scan_id!==r.id?' Newer results are already displayed.':''}`;}
 if(r?.closed)message='Market closed · refresh finished. The last scan and its recorded statuses are retained.';
 if(r?.waiting)message=`Waiting for the first completed five-minute market bar${r.waiting.retry_after?' at '+time(r.waiting.retry_after):''}. This request finished without new market data. The next scheduled scan will try again; the last snapshot is retained.`;
 if(!active&&!r?.busy&&schedulerRun?.publicationNote&&schedulerRun.status!=='completed')message=schedulerRun.publicationNote;
 if(active?.run?.publicationNote)message=active.run.publicationNote;
 const current=steps.find(s=>s.state==='active'),title=r?.unverified?'Run finished · data not verified':r?.waiting?'Waiting for first bar':r?.closed?'Market closed':r?.receipt?'Refresh complete':r?.failed?'Refresh interrupted':r?.busy?'Scan request not started':active?.following?'Following existing scan':current?.label||'Scanner updates';
 $('scanProgress').innerHTML=`<div class="refresh-box ${r?.failed?'failed':r?.finished?'finished':''}" role="status" aria-live="polite"><div class="row"><b>${esc(title)}</b><small>${r?.busy?'Not started':r?.finished?'Finished':active?'In progress':'Ready'}</small></div><p class="refresh-message">${esc(message)}</p><p class="smallnote">Displayed snapshot: ${esc(time(data?.generated_at))}${dataDownloadFailed?' · Download failed; prior snapshot retained.':backendHealth?.error?' · Latest scan reported an error; displayed data may be from an earlier run.':''}</p>${steps.length?`<ol class="refresh-timeline">${steps.map(s=>`<li class="${s.state}" ${s.state==='active'?'aria-current="step"':''} title="${esc(s.detail)}"><span>${s.state==='done'?'✓':s.state==='failed'?'!':s.state==='skipped'?'—':s.state==='active'?'●':'○'}</span> ${esc(s.label)}${s.state==='skipped'?' (skipped)':''}</li>`).join('')}</ol>`:''}${current?.detail?`<p class="smallnote">${esc(current.detail)}</p>`:''}<div class="smallnote">${r?`Requested ${esc(time(r.started))} · ${Math.floor(elapsed/60)}m ${elapsed%60}s${r.run?.url?` · <a href="${esc(r.run.url)}" target="_blank" rel="noopener">View run</a>`:''}`:''}${reloadMessage?`<br>${esc(reloadMessage)}`:''}${backendHealth?`<br>Latest scanner result: ${esc(backendHealth.status)} · ${esc(time(backendHealth.updated_at))}${backendHealth.error?' · '+esc(backendHealth.error):''}`:''}</div></div>`;
 if($('cleanScanBrief')){$('cleanScanBrief').textContent=title+' · details';if(r?.failed||r?.unverified||dataDownloadFailed||backendHealth?.error)$('cleanScanDetails').open=true;}

}
function applyVerifiedRefresh(request,result){
 if(!result||(active?active.id!==request.id:lastRefresh?.id!==request.id))return;
 rememberRefresh(result);
 if(active?.id===request.id){active=null;save('0dteActiveScan',null);}
 enableScan(!refreshBlocksNewRequest(active));renderRefresh();
}
async function load(manual=false){
 if(quoteDemo){data=quotePilot.quoteDemoSnapshot();render();return;}
 if(loadPromise)return loadPromise;
 const requestedWindow=$('expiration').value;
 loadPromise=(async()=>{try{
   const oldId=data?.scan_id,d=await loadDashboardSnapshot(DATA,requestedWindow,url=>fetch(url,{cache:'no-store',signal:AbortSignal.timeout(20000)}));
   if(d.delivery_window==='today'&&$('expiration').value!=='today')return;
    checkChanged=!!data&&(d.scan_id||d.generated_at)!==(data.scan_id||data.generated_at);lastChecked=new Date().toISOString();if(checkChanged){previous=data;const seen=new Set(watchEvents.map(e=>e.key));for(const event of watchTransitions(contractWatches,data,d))if(!seen.has(event.key)){watchEvents.unshift(event);seen.add(event.key);}watchEvents=watchEvents.slice(0,100);save('0dteContractWatchEvents',watchEvents);}data=d;laterExpiryShadow=await json(DATA+'later-expiry-shadow.json?v='+Date.now()).catch(()=>null);dataDownloadFailed=false;premiumHistory=observePremiums(premiumHistory,d.candidates||[],d.generated_at);save('0dtePremiumHistory',premiumHistory);render();renderJournal();
   reloadMessage=`${oldId===d.scan_id?'No newer scan has published.':'Displayed data updated.'} Latest snapshot: ${time(d.generated_at)}.`;
   const health=await json(DATA+'scan-health.json?v='+Date.now()).catch(()=>null);
   if(health)backendHealth=health;
   schedulerRun=isolatedQuoteTest?null:(await json(API+'/health').catch(()=>null))?.latestRun||null;
   // A timed-out request remains eligible for late evidence, including after reopening.
   const r=active||(lastRefresh?.unverified?lastRefresh:null);
   if(r){
     let result=verifiedRefresh(r,data,[],health);
     if(!result&&(r.unverified||(r.run?.status==='completed'&&r.run?.conclusion==='success'))){
       const receipts=await json(DATA+'scan-receipts.json?v='+Date.now()).catch(()=>[]);
       result=verifiedRefresh(r,data,receipts,health);
     }
     applyVerifiedRefresh(r,result);
   }
   renderRefresh();
 }catch(e){dataDownloadFailed=true;if(data)render();notice('freshness','Unable to download new results: '+e.message+'. Last displayed snapshot is retained for research.','bad');}
 })();
 try{await loadPromise;}finally{loadPromise=null;if(requestedWindow!==$('expiration').value)void load();}
}
function enableScan(enabled){enabled=enabled&&!isolatedQuoteTest;$('scan').disabled=!enabled;$('wave').disabled=!enabled;}
async function pollRun(){
 if(!active||document.hidden||polling)return;
 polling=true;const id=active.id;
 try{
   await load();if(!active||active.id!==id)return;
   const h=await json(API+'/health?request_id='+encodeURIComponent(id),35000);
   if(!active||active.id!==id)return; // A data download may finish this request while status is in flight.
   const r=h.latestRun;
   if(r){active.run=r;active.requestStatus='accepted';active.message=r.status==='completed'&&r.conclusion==='success'?'Scan finished; checking that its data has published.':`${active.following?'The existing scan':'Your scan'} is ${r.status.replaceAll('_',' ')}.`;
     if(r.status==='completed'&&r.conclusion!=='success'){
       rememberRefresh({...active,failed:true,finished:Date.now(),message:`Scan ${r.conclusion}. The last validated snapshot is preserved.`});
       active=null;save('0dteActiveScan',null);enableScan(true);renderRefresh();return;
     }
   }else if(active.following&&Date.now()-active.started>=180000){
     rememberRefresh({...active,busy:true,finished:Date.now(),message:'GitHub did not register the existing scan. Use Check data or request another scan.'});
     active=null;save('0dteActiveScan',null);renderRefresh();return;
   }else if(!active.following)active.message=active.requestStatus==='unknown'?'Checking whether GitHub received the request after a connection interruption.':'Request accepted; waiting for GitHub to register this run.';
   save('0dteActiveScan',active);rememberRefresh(active);renderRefresh();
   if(r?.status==='completed'&&r.conclusion==='success'){
     active.verificationStarted??=Date.now();
     save('0dteActiveScan',active);
     await load();
     if(active?.id===id&&publicationCheckExpired(active)){
       rememberRefresh({...active,unverified:true,finished:Date.now(),message:'GitHub finished this run, but a new snapshot or completion receipt could not be verified. The last scan is retained. You can refresh again.'});
       active=null;save('0dteActiveScan',null);enableScan(true);renderRefresh();
     }
   }
   if(active&&Date.now()-active.started>20*60000){active.message='This request is taking longer than expected. View its run for details; you can start another scan.';enableScan(true);renderRefresh();}
 }catch(e){if(active&&active.id===id){active.message='Status check interrupted: '+e.message+'. Tracking will retry.';renderRefresh();}}
 finally{polling=false;}
}
async function startScan(mode){
 if(isolatedQuoteTest)return;
 if(refreshBlocksNewRequest(active))return;
 active={id:crypto.randomUUID(),started:Date.now(),requestStatus:'sending',message:'Sending refresh request…'};
 const id=active.id;save('0dteActiveScan',active);rememberRefresh(active);enableScan(false);renderRefresh();
 let rejected=false;
 try{
   const r=await fetch(API+'/refresh',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({scan_mode:mode,request_id:id}),signal:AbortSignal.timeout(20000)});
   const j=await r.json();
   if(!active||active.id!==id)return;
   if(r.status===409){
     const existing=followExistingScan(active,j.active_request_id);
     active=existing.following?existing:null;
     save('0dteActiveScan',active);rememberRefresh(existing);renderRefresh();
     if(active)await pollRun();else await load();
     return;
   }
   if(!r.ok||!j.ok){rejected=true;throw Error(j.error||'Request failed');}
   active.requestStatus='accepted';active.message='Accepted. Watching your scan through publication.';save('0dteActiveScan',active);rememberRefresh(active);renderRefresh();await pollRun();
 }catch(e){if(!active||active.id!==id)return;
   if(rejected){rememberRefresh({...active,requestStatus:'failed',failed:true,finished:Date.now(),message:'Scan request failed: '+e.message});active=null;save('0dteActiveScan',null);enableScan(true);}
   else{active.requestStatus='unknown';active.message='Connection interrupted. Checking whether your request was accepted before retrying.';save('0dteActiveScan',active);rememberRefresh(active);}
   renderRefresh();if(active)pollRun();
 }
}
function startTimer(){clearInterval(timer);if(auto&&!document.hidden)timer=setInterval(load,Number($('interval').value));$('auto').textContent='Auto-check '+(auto?'ON':'OFF');}
function renderRisk(){settings=Object.fromEntries(['perTrade','dailyLoss','maxExposure','timeStop','cutoff'].map(id=>[id,id==='cutoff'?$(id).value:finite($(id).value)]));save('0dteRisk',settings);const r=riskSummary(settings,trades,finite($('riskAsk').value),Number($('riskQty').value));$('riskResult').innerHTML=`<p>Proposed premium: <b>${money(r.cost)}</b> · recorded open premiums and fees: ${money(r.exposure)} · today’s realized P/L after entered fees: ${money(r.dayPL)}</p>`+r.alerts.map(a=>`<div class="notice bad">${esc(a)}</div>`).join('');}
function renderJournal(){const closed=trades.filter(t=>t.exit!==null),pnl=closed.reduce((n,t)=>n+tradePL(t),0);$('journal').innerHTML=`<p>${closed.length} closed · ${trades.length-closed.length} open · realized P/L after entered fees ${money(pnl)}</p>`+trades.slice(0,100).map(t=>`<section class="contract-pick"><div class="row"><h3>${esc(t.ticker)} ${esc(t.contract)}</h3><span class="tag ${t.exit===null?'blue':'gray'}">${t.exit===null?'OPEN':'CLOSED'}</span></div><p>Filled entry ${money(t.entry)} · quantity ${t.qty} · entered fees ${money(t.fees)}<br>Opened ${esc(time(t.time))} · expiration ${esc(t.expiry||'Not entered')}</p>${t.exit===null?`<p>Bid-based estimate: ${money(positionEstimate(t,'bid'))} · mark-based estimate: ${money(positionEstimate(t,'mark'))}<br><small>Manual bid ${money(t.bid)} · manual mark ${money(t.mark)} · updated ${esc(time(t.quoteAt))}. Estimates use entered fees; quotes may be stale and do not guarantee fills.</small></p>`:`<p>Filled exit ${money(t.exit)} · realized P/L ${money(tradePL(t))}</p>`}<p>Loss-review bid ${money(t.lossReview)} · profit-review bid ${money(t.target)} · maximum entry ${money(t.maxEntry)}<br>Exit conditions: ${esc(t.exitConditions||'Not entered')}<br>Entry reason: ${esc(t.entryReason||'Not entered')} · confirmation ${esc(time(t.confirmationAt))}</p>${reentryProblem(t,trades.filter(p=>p.id!==t.id))?`<div class="notice warn">${esc(reentryProblem(t,trades.filter(p=>p.id!==t.id)))}</div>`:''}${positionAlerts(t).map(a=>`<div class="notice warn">${esc(a)} Based on your manually entered data.</div>`).join('')}<div class="controls">${t.exit===null?`<button data-quote="${esc(t.id)}">Update bid / mark</button><button data-close="${esc(t.id)}">Record exit fill</button>`:''}<button data-edit="${esc(t.id)}">Edit fill / plan</button><button data-delete="${esc(t.id)}">Delete</button></div></section>`).join('');renderRisk();}
$('addTrade').onclick=()=>{const opened=$('jtime').value?new Date($('jtime').value).toISOString():new Date().toISOString();const t={...trades.find(t=>t.id===editingTrade),id:editingTrade||crypto.randomUUID(),time:opened,ticker:$('jt').value.trim().toUpperCase(),contract:$('jc').value.trim(),entry:finite($('je').value),exit:finite($('jx').value),qty:Number($('jq').value),fees:finite($('jf').value),expiry:$('jexpiry').value,lossReview:finite($('jloss').value),target:finite($('jtarget').value),maxEntry:finite($('jmax').value),exitConditions:$('jconditions').value.trim(),entryReason:$('jreason').value.trim(),confirmationAt:$('jconfirm').value?new Date($('jconfirm').value).toISOString():null};if(!editingTrade&&$('addTrade').dataset.executionId){t.provider_execution_id=$('addTrade').dataset.executionId;t.provider_executed_at=$('addTrade').dataset.executedAt;t.time=t.provider_executed_at;if(trades.some(p=>p.provider_execution_id===t.provider_execution_id)){notice('journalNotice','This execution is already recorded. Edit the existing fill instead.','bad');return;}}if(!validTrade(t)||!validPlan(t)){notice('journalNotice','Enter ticker, contract, positive entry, whole quantity, and nonnegative fees/exit.','bad');return;}if(t.maxEntry!==null&&t.entry>t.maxEntry){notice('journalNotice','Your actual fill exceeds the recorded maximum entry. Saved for review.','warn');}const reentry=reentryProblem(t,trades.filter(p=>p.id!==t.id));if(t.exit!==null)t.closedAt=t.closedAt||new Date().toISOString();else delete t.closedAt;trades=trades.filter(p=>p.id!==t.id);trades.unshift(t);editingTrade=null;$('addTrade').textContent='Save trade';save('0dteJournal',trades);renderJournal();notice('journalNotice',reentry?'Actual fill saved for an accurate journal. '+reentry:t.maxEntry!==null&&t.entry>t.maxEntry?'Fill saved; it exceeded your maximum entry price.':'Trade saved.',reentry||t.maxEntry!==null&&t.entry>t.maxEntry?'warn':'ok');};
$('journal').onclick=e=>{const edit=e.target.dataset.edit;if(edit){delete $('addTrade').dataset.executionId;delete $('addTrade').dataset.executedAt;const t=trades.find(t=>t.id===edit);editingTrade=edit;for(const [id,k] of Object.entries({jt:'ticker',jc:'contract',je:'entry',jx:'exit',jq:'qty',jf:'fees',jexpiry:'expiry',jloss:'lossReview',jtarget:'target',jmax:'maxEntry',jconditions:'exitConditions',jreason:'entryReason'}))$(id).value=t[k]??'';for(const [id,k] of [['jtime','time'],['jconfirm','confirmationAt']]){const d=new Date(t[k]);$(id).value=t[k]&&Number.isFinite(+d)?new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16):'';}$('addTrade').textContent='Save changes';$('jt').scrollIntoView({block:'center'});return;}const id=e.target.dataset.close,del=e.target.dataset.delete,qid=e.target.dataset.quote;if(qid){const t=trades.find(t=>t.id===qid);const br=prompt('Current observed bid per share (blank = unknown):',t.bid??'');if(br===null)return;const mr=prompt('Current observed mark per share (blank = unknown):',t.mark??'');if(mr===null)return;const bid=finite(br),mark=finite(mr);if((br.trim()&&(bid===null||bid<0))||(mr.trim()&&(mark===null||mark<0)))return;trades=trades.map(t=>t.id===qid?{...t,bid,mark,quoteAt:new Date().toISOString()}:t);}else if(id){const raw=prompt('Exit premium per share:');if(raw===null||raw.trim()==='')return;const exit=finite(raw);if(exit===null||exit<0)return;const feesRaw=prompt('Total fees for entry and exit ($):','0');if(feesRaw===null)return;const fees=finite(feesRaw);if(fees===null||fees<0)return;trades=trades.map(t=>t.id===id?{...t,exit,fees,closedAt:new Date().toISOString()}:t);}else if(del&&confirm('Delete this journal entry?'))trades=trades.filter(t=>t.id!==del);else return;save('0dteJournal',trades);renderJournal();};
$('export').onclick=()=>{const blob=new Blob([JSON.stringify({version:1,exported_at:new Date().toISOString(),trades,settings,stars},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='0DTE-journal-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
$('import').onchange=async e=>{try{const f=e.target.files[0];if(!f)return;if(f.size>5_000_000)throw Error('Backup is too large');const b=JSON.parse(await f.text());if(b.version!==1||!Array.isArray(b.trades)||!b.trades.every(t=>validTrade(t)&&validPlan(t)))throw Error('Invalid backup');const ids=new Set(trades.map(t=>t.id));for(const t of b.trades)if(!ids.has(t.id)){trades.push({...t,id:t.id||crypto.randomUUID()});ids.add(t.id);}save('0dteJournal',trades);if(b.settings&&typeof b.settings==='object'){for(const id of ['perTrade','dailyLoss','maxExposure','timeStop','cutoff'])$(id).value=b.settings[id]??'';}stars=[...new Set([...stars,...(Array.isArray(b.stars)?b.stars.filter(x=>typeof x==='string'):[])])];save('0dteStars',stars);renderJournal();render();notice('journalNotice','Backup imported; existing trade IDs were preserved.','ok');}catch(err){notice('journalNotice','Import failed: '+err.message,'bad');}};
$('board').onclick=e=>{const watch=e.target.closest('[data-watch]')?.dataset.watch;if(watch){let w;try{w=JSON.parse(decodeURIComponent(watch));}catch{return;}const key=watchKey(w);contractWatches=contractWatches.some(v=>watchKey(v)===key)?contractWatches.filter(v=>watchKey(v)!==key):[...contractWatches,w];save('0dteContractWatches',contractWatches);render();return;}const t=e.target.dataset.star;if(!t)return;stars=stars.includes(t)?stars.filter(x=>x!==t):[...stars,t];save('0dteStars',stars);render();};
$('scan').onclick=()=>startScan('manual');$('wave').onclick=()=>startScan('second-wave');$('check').onclick=()=>load(true);$('auto').onclick=()=>{auto=!auto;startTimer();};$('interval').onchange=startTimer;
if($('activeFilters'))$('activeFilters').onclick=e=>{const id=e.target.closest('button')?.dataset.clearFilter;if(!id)return;const reset=id==='all'?Object.keys(filterDefaults):id==='price'?['askMin','askMax']:[id];for(const key of reset)$(key).value=filterDefaults[key];applyFilters();};
for(const id of ['thetaMax','expiration','state','direction','trendPeriod','trendDirection','trendAlignment','catalyst','askMin','askMax','onlyContracts','sort'])$(id).addEventListener('input',applyFilters);
for(const id of ['perTrade','dailyLoss','maxExposure','timeStop','cutoff']){$(id).value=settings[id]??'';$(id).addEventListener('input',renderRisk);}
for(const id of ['riskAsk','riskQty'])$(id).addEventListener('input',renderRisk);

function setupCleanLayout(){
 const filters=$('filterPanel'),panel=filters.closest('section'),toolbar=document.createElement('div');toolbar.className='clean-toolbar';
 const nav=$('tickerSearch').closest('.board-navigation');toolbar.append(nav);
 const range=document.createElement('div');range.className='clean-range';for(const id of ['askMin','askMax'])range.append($(id).closest('label'));toolbar.append(range);
 panel.prepend(toolbar);
 // Saved-view controls remain, while duplicated shortcuts are removed.
 for(const button of shortcuts.querySelectorAll('[data-view]'))if(!['save','restore'].includes(button.dataset.view))button.remove();
 const controls=$('scan').closest('.controls'),advanced=document.createElement('details');advanced.className='clean-scan-options';advanced.innerHTML='<summary>Refresh options</summary>';
 for(const node of [...controls.children])if(!['scan','check','auto'].includes(node.id))advanced.append(node);
 controls.append(advanced);$('check').textContent='Check data';$('scan').textContent='Run scan';
 const progress=document.createElement('details');progress.id='cleanScanDetails';progress.innerHTML='<summary id="cleanScanBrief">Scan status · details</summary>';
 $('scanProgress').before(progress);progress.append($('scanProgress'));
 const help=document.createElement('details');help.className='clean-help';help.innerHTML='<summary>How to read this dashboard</summary>';
 const explainer=filters.querySelector(':scope > p.smallnote');if(explainer)help.append(explainer);
 panel.append(help);
 for(const title of ['Prospective option observations','Your trade limits','Position tracker & trade journal']){
 const section=[...document.querySelectorAll('main > section')].find(s=>s.querySelector('h2')?.textContent===title);if(!section)continue;
 const wrapper=document.createElement('details');wrapper.className='panel clean-secondary';wrapper.innerHTML='<summary>'+esc(title)+'</summary>';section.before(wrapper);wrapper.append(section);section.classList.remove('panel');
 if(title==='Position tracker & trade journal')wrapper.id='cleanJournal';
 }
 const journalLink=document.querySelector('.clean-nav [href="#cleanJournal"]');if(journalLink)journalLink.onclick=()=>{$('cleanJournal').open=true;};
 const changes=$('changes').closest('section');changes.id='cleanChanges';
}
setupCleanLayout();
if(quoteMode)updateScannerQuotes=quotePilot.mountScannerQuotes({board:$('board'),mode:quoteMode,getSnapshot:()=>data,isStarred:ticker=>stars.includes(ticker)});
attachTradeExitAssistant({board:$('board'),journal:$('journal'),getSnapshot:()=>data});

active=read('0dteActiveScan',null);lastRefresh=read('0dteLastRefresh',null);enableScan(!refreshBlocksNewRequest(active));renderRefresh();renderJournal();await load();startTimer();if(active)pollRun();
setInterval(()=>{if(!document.hidden){$('clock').textContent=new Date().toLocaleString('en-US',{timeZone:'America/New_York'})+' ET';render();renderJournal();}},15000);
setInterval(pollRun,5000);
setInterval(()=>{if(!document.hidden&&active)renderRefresh();},1000);
document.addEventListener('visibilitychange',()=>{startTimer();if(!document.hidden){load();pollRun();}});




import {bindPoolEntry,poolHistory,poolRank} from './pool-checkpoints.mjs';
import {askInRange,isUncappedQaRange} from '../contract-ask-range.js';
import {createHash} from 'node:crypto';
import {SUGGESTION_MINUTES,suggestionIntradayWindows} from '../isolated-suggestion-handoff.js';
export const MINUTES = SUGGESTION_MINUTES;
const MINUTE = 60_000, MAX_SCAN_AGE = 8 * MINUTE;
const clock = value => typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
 Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const amount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const good = (condition, message) => { if (!condition) throw new Error(message); };
const stamp = ms => new Date(ms).toISOString();
const etDate = value => new Intl.DateTimeFormat('en-CA', {timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date(value));
function symbol(c) {
 good(c && typeof c.ticker === 'string' && /^[A-Z][A-Z0-9.-]{0,9}$/.test(c.ticker) &&
  date(c.expiry) && ['call','put'].includes(c.side) && amount(c.strike) && c.strike > 0 && c.strike <= 1e6, 'Invalid exact contract');
 return {ticker:c.ticker, expiry:c.expiry, side:c.side, strike:c.strike};
}
const contractId = c => [c.ticker,c.strike,c.side,c.expiry].join(' ');
function matches(id,c) {
 if(typeof id!=='string'||id.length>64) return false;
 const legacy=/^([A-Z][A-Z0-9.-]{0,9}) (\d{1,7}(?:\.\d{1,6})?) (call|put) (\d{4}-\d{2}-\d{2})$/.exec(id);
 const current=/^([A-Z][A-Z0-9.-]{0,9}):(\d{4}-\d{2}-\d{2}):(call|put):(\d{1,7}(?:\.\d{1,6})?)$/.exec(id);
 if(legacy) return legacy[1]===c.ticker && Number(legacy[2])===c.strike && legacy[3]===c.side && legacy[4]===c.expiry;
 return !!current && current[1]===c.ticker && current[2]===c.expiry && current[3]===c.side && Number(current[4])===c.strike;
}
const digest = row => createHash('sha256').update(JSON.stringify(row)).digest('hex');
const identifier = (value, pattern, reason) => {
 good(typeof value === 'string' && pattern.test(value), reason);
 return value;
};
function session(s) {
 const open = clock(s?.open_at), close = clock(s?.close_at);
 good(Number.isFinite(open) && Number.isFinite(close) && close > open && etDate(open) === s.date &&
  etDate(close) === s.date, 'Invalid exchange session');
 return {date:s.date, open_at:stamp(open), close_at:stamp(close)};
}
function book(raw, contract, lower, upper, phase) {
 if (!raw || !matches(raw.contract_id,contract) || raw.quote_check !== 'QUOTE_CHECK_PASSED' ||
  raw.source !== 'Robinhood Quotes' || raw.multiplier !== 100 || !amount(raw.bid) || !amount(raw.ask) || raw.bid <= 0 || raw.ask < raw.bid) return null;
 const at=clock(raw.observed_at), received=clock(raw.received_at);
 const size = x => Number.isSafeInteger(x) && x >= 0 ? x : null;
 const bid_size=size(raw.bid_size), ask_size=size(raw.ask_size);
 if (!Number.isFinite(at) || !Number.isFinite(received) || at < lower ||
  at > received || received > upper || received - at > MINUTE ||
  (phase === 'entry' ? !ask_size : !bid_size)) return null;
 return {contract_id:contractId(contract), quote_at:stamp(at), received_at:stamp(received),
  bid:raw.bid, ask:raw.ask, bid_size, ask_size, timing_verified:true};
}
// Call only on a same-run render handoff or an explicitly designated replay.
// Its digest detects later edits; it is not proof that an input was actually rendered.
export function freezeSuggestion(input, now = Date.now(), entryPack) {
 const {display:d, quote:q, future_sessions:future=[]}=input;
 good(['ISOLATED_DISPLAY','PINNED_REPLAY'].includes(d?.cohort), 'Missing display/replay classification');
 const stock=session(d.session), c=symbol(d.contract), at=clock(d.rendered_at), generated=clock(d.generated_at), bar=clock(d.bar_end);
 const open=clock(stock.open_at), close=clock(stock.close_at);
 good(Number.isFinite(now) && Number.isFinite(at) && at <= now && at >= open && at < close &&
  Number.isFinite(generated) && generated >= open && generated <= at && at-generated <= MAX_SCAN_AGE &&
  Number.isFinite(bar) && bar >= open && bar <= generated && at-bar <= MAX_SCAN_AGE &&
  c.expiry >= stock.date, 'Invalid, stale, or out-of-session display');
 good(d.cohort !== 'ISOLATED_DISPLAY' || now-at <= MINUTE, 'Display freeze is not prospective');
 good(d.bar_complete === true && d.setup_qualified === true &&
  ['TRIGGERED','CONFIRMED'].includes(d.stock_state) && d.direction === (c.side==='call'?'UP':'DOWN'),
  'Stock trigger not eligible for outcome capture');
 good(d.rank===1 && ['DELTA_SCREENED','UNVERIFIED_SUGGESTION'].includes(d.display_label), 'Only a current top suggestion can be frozen');
 const f=d.filters;
 const uncapped=f?.expiry_window==='0_14_research'&&d.rank_version==='isolated-private-top-v1'&&isUncappedQaRange(f);
 good(f && (uncapped || (amount(f.ask_min) && amount(f.ask_max) && f.ask_min<=f.ask_max)) &&
  (['today','week','two_weeks','month'].includes(f.expiry_window) || (f.expiry_window==='0_14_research' && d.rank_version==='isolated-private-top-v1')) &&
  typeof f.prefer_low_theta === 'boolean' && (f.theta_limit_pct === null || amount(f.theta_limit_pct)), 'Missing display filters');
 const dte=(Date.parse(c.expiry)-Date.parse(stock.date))/86_400_000;
 const [lo,hi]={today:[0,0],week:[1,7],two_weeks:[8,14],month:[15,31],'0_14_research':[0,14]}[f.expiry_window];
 good(dte>=lo && dte<=hi && amount(d.displayed_ask) && d.displayed_ask>0 &&
  askInRange(d.displayed_ask,f), 'Displayed contract fails its recorded filters');
 good(Array.isArray(future) && future.length<=5, 'Supply up to five consecutive future exchange sessions');
 const sessions=future.map(session);
 good(sessions.every((s,i)=>s.date>(i?sessions[i-1].date:stock.date)), 'Future sessions must be strictly consecutive in provided exchange calendar order');
 const scan_id=identifier(d.scan_id,/^[A-Za-z0-9_.:-]{1,80}$/,'Missing scan ID');
 const scan_revision=d.scan_revision===undefined?null:identifier(d.scan_revision,/^(?:[a-f0-9]{40}|sha256:[a-f0-9]{64})$/,'Invalid pinned scan revision');
 const build_sha=identifier(d.build_sha,/^[a-f0-9]{40}$/,'Missing immutable build revision');
 const rank_version=identifier(d.rank_version,/^[A-Za-z0-9_.:-]{1,64}$/,'Missing ranking version');
 const entry=book(q,c,at-MINUTE,Math.min(now,at+MINUTE,close-1),'entry');
 // Keep an unavailable entry explicitly unscoreable. Public display ask is not a broker quote.
 const tradeBy=clock(input.trade_by), decision=entry ? Math.max(at,clock(entry.received_at)) : at;
 const dateLimit=Number.isFinite(tradeBy) ? tradeBy : -Infinity;
 const executable=entry && decision<dateLimit && askInRange(entry.ask,f) ? entry : null;
 const checkpoints=suggestionIntradayWindows(decision,close,dateLimit);
 const on=[['CLOSE',stock],['NEXT_CLOSE',sessions[0]],['FIFTH_CLOSE',sessions[4]]];
 const expirationSession=sessions.find(s=>s.date===c.expiry);
 if(dte>0 && expirationSession && (!sessions[4] || expirationSession.date<sessions[4].date)) on.push(['EXPIRY_CLOSE',expirationSession]);
 for(const [key,s] of on){
  if(!s || s.date>c.expiry) continue;
  const goal=clock(s.close_at), end=Math.min(goal,dateLimit-1), start=Math.max(goal-MINUTE,decision+1);
  if(start<=end) checkpoints.push({key,from:stamp(start),to:stamp(end)});
 }
 const record={format:'isolated-suggestion-capture-v1',cohort:d.cohort, scan_id, scan_revision, build_sha, rank_version,
  generated_at:stamp(generated), bar_end:stamp(bar), rendered_at:stamp(at), frozen_at:stamp(now),
  market_date:stock.date, session_open_at:stock.open_at, session_close_at:stock.close_at,
  contract:c, contract_id:contractId(c), expiry:c.expiry, rank:1, display_label:d.display_label, stock_state:d.stock_state,
  filters:{ask_min:f.ask_min,ask_max:f.ask_max,expiry_window:f.expiry_window,theta_limit_pct:f.theta_limit_pct,prefer_low_theta:f.prefer_low_theta},
  displayed_ask:d.displayed_ask, decision_at:stamp(decision), entry_quote:executable,
  standard_contract:!!executable, contract_multiplier:executable?100:null,
  round_trip_fees_per_contract:amount(input.round_trip_fees_per_contract)?input.round_trip_fees_per_contract:null,
  checkpoints};
 if(rank_version===poolRank&&d.cohort==='ISOLATED_DISPLAY'){
  good(executable&&scan_revision&&d.display_label==='DELTA_SCREENED','Unverified pool entry');
  record.entry_binding=bindPoolEntry(input,entryPack);
 }
 return {...record, capture_id:digest(record)};
}
export function matchCheckpoints(frozen, quoteHistory, now=Date.now()) {
 const {capture_id,...record}=frozen??{};
 good(record.format==='isolated-suggestion-capture-v1' && capture_id===digest(record), 'Modified or invalid frozen capture');
 // A normalized price array lacks the original broker identities. Only the
 // raw private pack can supply checkpoint evidence for this display type.
 if(record.rank_version===poolRank&&record.cohort==='ISOLATED_DISPLAY')
  quoteHistory=poolHistory(record,quoteHistory);
 good(Array.isArray(quoteHistory) && quoteHistory.length<=2000 && Number.isFinite(now) && now>=clock(record.frozen_at), 'Invalid quote history or evaluation time');
 const markouts={}, diagnostics={};
 for(const plan of record.checkpoints){
  const from=clock(plan.from), to=clock(plan.to), eligible=quoteHistory.map(q=>book(q,record.contract,from,Math.min(to,now),'exit')).filter(Boolean);
  eligible.sort((a,b)=>clock(a.received_at)-clock(b.received_at)||clock(a.quote_at)-clock(b.quote_at));
  const first=eligible[0], conflict=first&&eligible.some(q=>q.received_at===first.received_at&&q.quote_at===first.quote_at&&JSON.stringify(q)!==JSON.stringify(first));
  // A mark collected before a display freeze cannot become a prospective observation.
  const usable=first&&!conflict&&clock(first.quote_at)>clock(record.frozen_at)&&clock(first.received_at)>clock(record.frozen_at);
  const accepted=usable&&record.cohort==='ISOLATED_DISPLAY'&&record.entry_quote;
  if(accepted)markouts[plan.key]=first;
  diagnostics[plan.key]=conflict?'CONFLICTING_QUOTES':accepted?'CAPTURED':record.cohort==='PINNED_REPLAY'?'REPLAY_ONLY':
   !record.entry_quote?'MISSING_TIMED_ENTRY':now>to?'MISSING':now>=from?'OPEN':'UPCOMING';
 }
 const benchmark=record.cohort==='ISOLATED_DISPLAY'&&record.entry_quote ? {
  contract_id:record.contract_id,expiry:record.expiry, market_date:record.market_date, decision_at:record.decision_at,
  session_open_at:record.session_open_at,session_close_at:record.session_close_at,entry_quote:record.entry_quote,
  contract_multiplier:record.contract_multiplier,standard_contract:record.standard_contract,
  round_trip_fees_per_contract:record.round_trip_fees_per_contract,
  markouts:Object.fromEntries(MINUTES.filter(m=>markouts[m]).map(m=>[m,markouts[m]]))
 } : null;
 return {capture_id, diagnostics, markouts, benchmark, limitation:'Quote observations, not executed fills or session acceptance.'};
}

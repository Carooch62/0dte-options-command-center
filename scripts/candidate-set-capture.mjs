// Local-only adapter for an isolated full published snapshot and private quote history.
// The published snapshot is not proof of complete exchange-chain coverage.
import {createHash} from 'node:crypto';
import {freezeCandidateSet} from './candidate-set-profit-benchmark.mjs';
const M=60000,H=[5,10,15];
const fail=(x,m)=>{if(!x)throw Error(m);};
const clock=x=>typeof x==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(x)?Date.parse(x):NaN;
const date=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const num=x=>typeof x==='number'||typeof x==='string'&&x.trim()!==''?Number(x):NaN;
const et=x=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(x));
const iso=x=>new Date(x).toISOString();
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const key=(ticker,o)=>ticker+':'+o.expiry+':'+o.side+':'+num(o.strike);
const revision=x=>typeof x==='string'&&/^(?:[a-f0-9]{40}|sha256:[a-f0-9]{64})$/.test(x);
const tickerOk=x=>typeof x==='string'&&/^[A-Z][A-Z0-9.-]{0,9}$/.test(x);
const finite=x=>Number.isFinite(x)?x:null;
const policy={universe:'isolated-published-screen-pool-v1',ask_min:0,ask_max:null,min_volume:20,dte_min:0,dte_max:14,pending_delta:'RETAIN_UNVERIFIED',quote_valid:true,near_atm:true,usable_spread:true};
function optionFeatures(o){
 return {scanner_ask:finite(num(o.ask)),volume:finite(num(o.volume)),dte:o.dte,delta:finite(num(o.delta)),delta_ok:o.delta_ok===true,
  greeks_verified:o.greeks_verified===true,quote_valid:o.quote_valid===true,near_atm:o.near_atm===true,usable_spread:o.usable_spread===true,
  contract_score:finite(num(o.contract_score))};
}
// Enumerate BEFORE the two-per-ticker/20-overall quote selection; pending delta is not an eligibility pass.
export function enumeratePublishedPool({snapshot,health,scan_revision,ticker}){
 fail(revision(scan_revision)&&tickerOk(ticker)&&Array.isArray(snapshot?.candidates)&&health&&/^test-[A-Za-z0-9_-]+$/.test(snapshot.scan_id||'')&&
  health.scan_id===snapshot.scan_id&&health.generated_at===snapshot.generated_at&&snapshot.market_session==='OPEN'&&health.market_session==='OPEN','Missing matched isolated OPEN snapshot and health');
 const generated=clock(snapshot.generated_at),o=clock(health.session_open_at),c=clock(health.session_close_at);
 fail([generated,o,c].every(Number.isFinite)&&o<=generated&&generated<c&&et(o)===et(c),'Invalid source session');
 const stocks=snapshot.candidates.filter(x=>x.ticker===ticker);
 fail(stocks.length===1,'Missing or duplicate source ticker');
 const stock=stocks[0],bar=clock(stock.bar_end),side=stock.direction==='UP'?'call':stock.direction==='DOWN'?'put':null;
 fail(side&&stock.setup_qualified===true&&stock.bar_complete===true&&['TRIGGERED','CONFIRMED'].includes(stock.execution_state)&&Number.isFinite(bar)&&o<=bar&&bar<=generated&&generated-bar<=8*M,'No fresh qualified stock trigger');
 fail(Array.isArray(stock.options)&&Object.values(stock.expiry_groups||{}).every(g=>Array.isArray(g?.options)),'Missing option arrays');
 const rows=[...stock.options,...Object.values(stock.expiry_groups||{}).flatMap(g=>g.options)];
 const seen=new Map(),pool=[];
 for(const x of rows){
  fail(date(x?.expiry)&&['call','put'].includes(x.side)&&Number.isFinite(num(x.strike))&&num(x.strike)>0,'Malformed published contract');
  const id=key(ticker,x),features=optionFeatures(x);
  if(seen.has(id)){fail(JSON.stringify(seen.get(id))===JSON.stringify(features),'Conflicting duplicate published contract');continue;}
  seen.set(id,features);
  const pending=x.delta_ok!==true&&x.greeks_verified===false&&num(x.delta)===0;
  if(x.side!==side||!(features.scanner_ask>0)||!features.quote_valid||!features.near_atm||!features.usable_spread||
   !(features.volume>=20)||!Number.isInteger(x.dte)||x.dte<0||x.dte>14||x.expiry<et(o)||!(x.delta_ok===true||pending))continue;
  pool.push({contract_id:id,expiry:x.expiry,strike:num(x.strike),features,delta_status:pending?'PENDING_PRIVATE_DELTA':'PUBLIC_DELTA_PASS'});
 }
 fail(pool.length>0,'No published-screen candidates');
 return {format:'isolated-published-pool-v1',scan_id:snapshot.scan_id,scan_revision,ticker,side,stock_state:stock.execution_state,
  market_date:et(o),session_open_at:iso(o),session_close_at:iso(c),generated_at:iso(generated),bar_end:iso(bar),
  source_digest:hash({snapshot,health}),policy:{...policy},candidates:pool,
  expected_contract_ids:pool.map(x=>x.contract_id),limitation:'Published-screen pool only; pending private delta is not a verified pass, and unpublished chain alternatives are unknown.'};
}
// Normalize local quote export IDs; only accept explicit passing standard provider books.
function canonical(id){
 if(typeof id!=='string')return null;
 const m=/^([A-Z][A-Z0-9.-]{0,9}) (\d+(?:\.\d+)?) (call|put) (\d{4}-\d\d-\d\d)$/.exec(id);
 if(m)return m[1]+':'+m[4]+':'+m[3]+':'+Number(m[2]);
 const n=/^([A-Z][A-Z0-9.-]{0,9}):(\d{4}-\d\d-\d\d):(call|put):(\d+(?:\.\d+)?)$/.exec(id);
 return n?n[1]+':'+n[2]+':'+n[3]+':'+Number(n[4]):null;
}
function normalize(q,id,lo,hi,phase){
 if(canonical(q?.contract_id)!==id||q.source!=='Robinhood Quotes'||q.quote_check!=='QUOTE_CHECK_PASSED'||q.multiplier!==100)return null;
 const at=clock(q.observed_at),rec=clock(q.received_at),size=phase==='entry'?q.ask_size:q.bid_size;
 if(![at,rec].every(Number.isFinite)||at<lo||at>rec||rec>hi||rec-at>M||!Number.isSafeInteger(size)||size<1||
  !Number.isFinite(q.bid)||q.bid<=0||!Number.isFinite(q.ask)||q.ask<q.bid)return null;
 return {contract_id:id,bid:q.bid,ask:q.ask,bid_size:Number.isSafeInteger(q.bid_size)?q.bid_size:null,
  ask_size:Number.isSafeInteger(q.ask_size)?q.ask_size:null,quote_at:iso(at),received_at:iso(rec),timing_verified:true};
}
function choose(history,id,lo,hi,phase){
 const valid=history.map(q=>normalize(q,id,lo,hi,phase)).filter(Boolean).sort((a,b)=>clock(a.received_at)-clock(b.received_at)||clock(a.quote_at)-clock(b.quote_at));
 const first=valid[0];
 if(!first)return {status:'MISSING',quote:null};
 // Conflicting books at the first receipt are not resolved by price or input order.
 if(valid.some(q=>q.received_at===first.received_at&&JSON.stringify(q)!==JSON.stringify(first)))return {status:'CONFLICTING_FIRST_RECEIPT',quote:null};
 return {status:'CAPTURED',quote:first};
}
function historyRows(h){fail(Array.isArray(h)&&h.length<=20000,'Invalid or oversized private history');return h;}
// Rank/fee/deadline input must be independently captured at decision; no proposed ranking is invented.
export function freezePublishedPool({snapshot,health,scan_revision,ticker,build_sha,rank_version,trigger_id,decision_at,ranked,history},now=Date.now()){
 const pool=enumeratePublishedPool({snapshot,health,scan_revision,ticker}),d=clock(decision_at),g=clock(pool.generated_at),bar=clock(pool.bar_end),open=clock(pool.session_open_at);
 fail(Number.isFinite(d)&&g<=d&&d-g<=8*M&&d-bar<=8*M,'Stale source at decision');
 fail(Array.isArray(ranked)&&ranked.length===pool.candidates.length&&new Set(ranked.map(x=>x.contract_id)).size===ranked.length&&pool.expected_contract_ids.every(id=>ranked.some(x=>x.contract_id===id)),'Ranks must cover all published candidates');
 const h=historyRows(history),diagnostics={};
 const candidates=pool.candidates.map(x=>{
  const r=ranked.find(v=>v.contract_id===x.contract_id),deadline=clock(r.trade_by);
  const picked=choose(h,x.contract_id,Math.max(open,d-M),d,'entry');
  const quote=Number.isFinite(deadline)&&deadline>d&&r.private_delta_verified===true?picked.quote:null;
  diagnostics[x.contract_id]=!Number.isFinite(deadline)?'MISSING_CONTRACT_DEADLINE':r.private_delta_verified!==true?'PRIVATE_DELTA_UNVERIFIED':picked.status;
  return {...x,features:{...x.features,private_delta_verified:r.private_delta_verified===true,source_digest:pool.source_digest},
   proposed_rank:r.proposed_rank,baseline_rank:r.baseline_rank,trade_by:r.trade_by??null,entry_quote:quote,standard_contract:!!quote,
   contract_multiplier:quote?100:null,round_trip_fees_per_contract:r.round_trip_fees_per_contract??null};
 });
 const frozen=freezeCandidateSet({...pool,cohort:'ISOLATED_CANDIDATE_SET',setup_qualified:true,build_sha,rank_version,trigger_id,decision_at,candidates},now);
 return {frozen,diagnostics,limitation:pool.limitation};
}
// Select the first passing receipt in each independent window, never the best bid.
export function selectCandidateMarkouts(frozen,history,asOf=Date.now()){
 const {capture_id,...record}=frozen??{};
 fail(record.format==='candidate-set-v1'&&capture_id===hash(record)&&Array.isArray(record.candidates)&&Number.isFinite(asOf)&&asOf>=clock(record.frozen_at),'Invalid or modified frozen set');
 const h=historyRows(history),diagnostics={},outcomes=[];
 for(const x of record.candidates){
  const markouts={},states={};diagnostics[x.contract_id]=states;
  for(const m of H){
   const goal=clock(record.decision_at)+m*M,deadline=clock(x.trade_by),close=clock(record.session_close_at),end=Math.min(goal+M,close-1,deadline-1);
   if(!Number.isFinite(deadline)){states[m]='MISSING_CONTRACT_DEADLINE';continue;}
   if(goal>end){states[m]='INVALID_SESSION_OR_EXPIRATION';continue;}
   if(!x.entry_quote){states[m]='MISSING_TIMED_ENTRY';continue;}
   const p=choose(h,x.contract_id,Math.max(goal,clock(record.frozen_at)+1),Math.min(end,asOf),'exit');
   if(p.quote)markouts[m]=p.quote;
   states[m]=p.status==='MISSING'?(asOf<goal?'UPCOMING':asOf<=end?'OPEN':'MISSING'):p.status;
  }
  outcomes.push({capture_id,contract_id:x.contract_id,markouts});
 }
 return {outcomes,diagnostics,limitation:'First eligible receipt in supplied history only; an incomplete history cannot prove no earlier quote existed.'};
}

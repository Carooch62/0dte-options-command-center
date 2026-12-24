// Offline candidate-set research only. No provider, dashboard, or order actions.
import {createHash} from 'node:crypto';
import {measuredOutcome} from './option-profit-readiness.mjs';
const H=[5,10,15], M=60000;
const fail=(ok,msg)=>{if(!ok)throw new Error(msg);};
const time=x=>typeof x==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(x)?Date.parse(x):NaN;
const date=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const et=x=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(x));
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(x);
const money=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const iso=x=>new Date(x).toISOString();
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const unique=a=>new Set(a).size===a.length;
function session(g){
 const o=time(g.session_open_at),c=time(g.session_close_at),d=time(g.decision_at);
 fail(date(g.market_date)&&Number.isFinite(o)&&Number.isFinite(c)&&Number.isFinite(d)&&o<=d&&d<c&&et(o)===g.market_date&&et(c)===g.market_date&&et(d)===g.market_date&&!([0,6].includes(new Date(g.market_date).getUTCDay())), 'Invalid session/date/decision');
 return {o,c,d};
}
function entry(q,key,d,o){
 if(q==null)return null;
 fail(plain(q)&&q.contract_id===key&&q.timing_verified===true&&money(q.bid)&&q.bid>0&&money(q.ask)&&q.ask>=q.bid&&Number.isSafeInteger(q.ask_size)&&q.ask_size>=1&&Number.isFinite(time(q.quote_at))&&Number.isFinite(time(q.received_at))&&time(q.quote_at)>=Math.max(o,d-M)&&time(q.quote_at)<=time(q.received_at)&&time(q.received_at)<=d,'Invalid frozen entry book');
 return {contract_id:key,bid:q.bid,ask:q.ask,ask_size:q.ask_size,quote_at:iso(time(q.quote_at)),received_at:iso(time(q.received_at)),timing_verified:true};
}
function rankPermutation(a,k){
 fail(a.map(x=>x[k]).sort((a,b)=>a-b).every((x,i)=>x===i+1),'Invalid or duplicate '+k);
}
function validate(g,now){
 fail(plain(g)&&g.cohort==='ISOLATED_CANDIDATE_SET'&&id(g.trigger_id)&&id(g.scan_id)&&id(g.rank_version)&&/^[a-f0-9]{40}$/.test(g.build_sha??'')&&/^(?:[a-f0-9]{40}|sha256:[a-f0-9]{64})$/.test(g.scan_revision??''),'Invalid prospective trigger provenance');
 fail(typeof g.ticker==='string'&&/^[A-Z][A-Z0-9.-]{0,9}$/.test(g.ticker)&&['call','put'].includes(g.side)&&['TRIGGERED','CONFIRMED'].includes(g.stock_state)&&g.setup_qualified===true,'Invalid trigger identity/state');
 const {o,c,d}=session(g);
 fail(Number.isFinite(now)&&now>=d&&now-d<=M&&now<c,'Freeze must be in session and within one minute of decision');
 fail(plain(g.policy)&&Object.keys(g.policy).length>0,'Missing frozen eligibility policy');
 fail(Array.isArray(g.expected_contract_ids)&&g.expected_contract_ids.length>0&&g.expected_contract_ids.every(id)&&unique(g.expected_contract_ids),'Missing or duplicate eligible universe IDs');
 fail(Array.isArray(g.candidates)&&g.candidates.length===g.expected_contract_ids.length,'Incomplete candidate set');
 const candidates=g.candidates.map(x=>{
  fail(plain(x)&&date(x.expiry)&&x.expiry>=g.market_date&&money(x.strike)&&x.strike>0&&x.contract_id===g.ticker+':'+x.expiry+':'+g.side+':'+x.strike,'Invalid candidate identity/expiry');
  const deadline=time(x.trade_by);
  fail(x.trade_by==null||Number.isFinite(deadline)&&deadline>d&&et(deadline)<=x.expiry,'Invalid exact contract deadline');
  fail(plain(x.features)&&Object.keys(x.features).length>0,'Missing frozen candidate features');
  fail(x.round_trip_fees_per_contract==null||money(x.round_trip_fees_per_contract),'Invalid explicit fees');
  const q=entry(x.entry_quote,x.contract_id,d,o);
  fail(!q||Number.isFinite(deadline)&&x.standard_contract===true&&x.contract_multiplier===100,'Entry multiplier or deadline not verified');
  return {contract_id:x.contract_id,expiry:x.expiry,strike:x.strike,trade_by:Number.isFinite(deadline)?iso(deadline):null,features:x.features,
   proposed_rank:x.proposed_rank,baseline_rank:x.baseline_rank,entry_quote:q,standard_contract:x.standard_contract===true,
   contract_multiplier:x.contract_multiplier??null,round_trip_fees_per_contract:x.round_trip_fees_per_contract??null};
 });
 const ids=candidates.map(x=>x.contract_id);
 fail(unique(ids)&&g.expected_contract_ids.every(x=>ids.includes(x)),'Candidate set differs from declared eligible universe');
 rankPermutation(candidates,'proposed_rank');rankPermutation(candidates,'baseline_rank');
 return {format:'candidate-set-v1',cohort:g.cohort,trigger_id:g.trigger_id,scan_id:g.scan_id,scan_revision:g.scan_revision,
  build_sha:g.build_sha,rank_version:g.rank_version,ticker:g.ticker,side:g.side,stock_state:g.stock_state,setup_qualified:true,
  market_date:g.market_date,session_open_at:iso(o),session_close_at:iso(c),decision_at:iso(d),frozen_at:iso(now),
  policy:g.policy,expected_contract_ids:[...g.expected_contract_ids].sort(),candidates};
}
export function freezeCandidateSet(input,now=Date.now()){
 const record=JSON.parse(JSON.stringify(validate(input,now)));
 return {...record,capture_id:digest(record)};
}
function checked(f){
 const {capture_id,...record}=f??{};
 fail(record.format==='candidate-set-v1'&&capture_id===digest(record),'Modified or invalid candidate freeze');
 fail(JSON.stringify(validate(record,time(record.frozen_at)))===JSON.stringify(record),'Invalid frozen candidate structure');
 return f;
}
function marks(row,h,g,x,asOf){
 const q=row?.markouts?.[h], deadline=time(x.trade_by), goal=time(g.decision_at)+h*M;
 if(!Number.isFinite(deadline))return {status:'MISSING_CONTRACT_DEADLINE'};
 if(goal>=deadline||goal>=time(g.session_close_at))return {status:'INVALID_SESSION_OR_EXPIRATION'};
 if(q&&(!Number.isFinite(time(q.quote_at))||!Number.isFinite(time(q.received_at))||time(q.quote_at)<=time(g.frozen_at)||time(q.received_at)>asOf||time(q.received_at)>=deadline))return {status:'MISSING_TIMED_EXIT'};
 return measuredOutcome({...x,market_date:g.market_date,decision_at:g.decision_at,session_open_at:g.session_open_at,session_close_at:g.session_close_at,markouts:q?{[h]:q}:{}},h);
}
function summary(values){
 const n=values.length;
 return {n,positive:n?values.filter(v=>v>0).length/n:null,mean_net:n?values.reduce((a,b)=>a+b,0)/n:null,
  loss_count:values.filter(v=>v<0).length,worst_net:n?Math.min(...values):null};
}
export function compareCandidateSets({captures,outcomes,development_sessions,holdout_sessions},asOf=Date.now()){
 fail(Number.isFinite(asOf)&&Array.isArray(captures)&&Array.isArray(outcomes),'Invalid comparison input');
 for(const a of [development_sessions,holdout_sessions])fail(Array.isArray(a)&&a.length>0&&a.every(date)&&unique(a),'Missing or duplicate session split');
 fail([...development_sessions].sort().at(-1)<[...holdout_sessions].sort()[0],'Holdout must follow all development sessions');
 const groups=captures.map(checked), keys=groups.map(g=>g.capture_id);
 fail(unique(keys)&&unique(groups.map(g=>g.trigger_id))&&unique(groups.map(g=>JSON.stringify([g.market_date,g.scan_id,g.ticker,g.side]))),'Duplicate capture or stock trigger');
 const sessions=new Set([...development_sessions,...holdout_sessions]);
 fail(groups.every(g=>sessions.has(g.market_date)&&time(g.frozen_at)<=asOf),'Unassigned session or future capture');
 const hold=groups.filter(g=>holdout_sessions.includes(g.market_date));
 const covered=new Set(hold.map(g=>g.market_date));
 fail(new Set(groups.map(g=>g.rank_version)).size<=1,'Mixed ranking versions');
 fail(new Set(groups.map(g=>JSON.stringify(g.policy))).size<=1,'Mixed eligibility policies');
 const index=new Map();
 for(const row of outcomes){
  const g=groups.find(g=>g.capture_id===row?.capture_id);
  fail(g&&g.candidates.some(x=>x.contract_id===row.contract_id)&&plain(row.markouts),'Unknown outcome identity or invalid markouts');
  fail(Object.keys(row.markouts).every(h=>H.includes(Number(h))&&String(Number(h))===h),'Unexpected outcome horizon');
  const k=JSON.stringify([row.capture_id,row.contract_id]);
  fail(!index.has(k),'Duplicate candidate outcome');index.set(k,row);
 }
 const horizons={};
 for(const h of H){
  const result={eligible_triggers:hold.length,eligible_candidates:0,measured_candidates:0,complete_candidate_triggers:0,paired_triggers:0,missing:{},comparison_missing:{}};
  const values={proposed:[],first_qualifying:[],cost_liquidity:[]},deltas={vs_first:[],vs_cost:[]};
  for(const g of hold){
   const c=g.candidates, evaluated=new Map();
   result.eligible_candidates+=c.length;
   for(const x of c){
    const r=marks(index.get(JSON.stringify([g.capture_id,x.contract_id])),h,g,x,asOf);
    evaluated.set(x.contract_id,r);
    if(r.status==='MEASURED_QUOTE_OUTCOME')result.measured_candidates++;
    else result.missing[r.status]=(result.missing[r.status]??0)+1;
   }
   if([...evaluated.values()].every(r=>r.status==='MEASURED_QUOTE_OUTCOME'))result.complete_candidate_triggers++;
   const picks={proposed:c.find(x=>x.proposed_rank===1),first_qualifying:c.find(x=>x.baseline_rank===1),
    cost_liquidity:c.every(x=>x.entry_quote)?[...c].sort((a,b)=>a.entry_quote.ask-b.entry_quote.ask||
     (a.entry_quote.ask-a.entry_quote.bid)-(b.entry_quote.ask-b.entry_quote.bid)||b.entry_quote.ask_size-a.entry_quote.ask_size||a.baseline_rank-b.baseline_rank)[0]:null};
   const selected=Object.fromEntries(Object.entries(picks).map(([k,x])=>[k,x?evaluated.get(x.contract_id):null]));
   const missing=Object.entries(selected).filter(([,v])=>v?.status!=='MEASURED_QUOTE_OUTCOME');
   if(missing.length){for(const [k,v] of missing){const reason=k+':'+(v?.status??'MISSING_BASELINE_INPUT');result.comparison_missing[reason]=(result.comparison_missing[reason]??0)+1;}continue;}
   result.paired_triggers++;
   for(const k of Object.keys(values))values[k].push(selected[k].net_per_contract);
   deltas.vs_first.push(selected.proposed.net_per_contract-selected.first_qualifying.net_per_contract);
   deltas.vs_cost.push(selected.proposed.net_per_contract-selected.cost_liquidity.net_per_contract);
  }
  horizons[h]={...result,comparison_coverage:hold.length?result.paired_triggers/hold.length:null,
   methods:Object.fromEntries(Object.entries(values).map(([k,v])=>[k,summary(v)])),
   paired_net_difference:Object.fromEntries(Object.entries(deltas).map(([k,v])=>[k,summary(v)]))};
 }
 return {release:'SHADOW_ONLY',primary_horizon:15,development_sessions:[...development_sessions].sort(),
  holdout_sessions:[...holdout_sessions].sort(),holdout_sessions_with_capture:[...covered].sort(),
  holdout_sessions_without_capture:holdout_sessions.filter(x=>!covered.has(x)).sort(),
  horizons,limitations:['Declared universe completeness is not independent proof of scanner coverage.',
   'Session bounds and exact broker deadlines must come from trusted sources.',
   'Digest detects accidental edits, not authenticity. No fill, odds, or production acceptance implied.']};
}

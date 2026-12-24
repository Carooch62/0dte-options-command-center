import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {askInRange,quoteBatchAskRange} from '../contract-ask-range.js';
import {projectCandidates} from '../private-candidates.js';
import {candidateQuotes} from '../candidate-quotes.js';
import {bestVerifiedContract} from '../private-contract-rank.js';
import {privateSetupCheck} from '../private-setup-check.js';
import {validateRobinhoodPack} from '../robinhood-review.js';

export const PRODUCTION_REVISION = '496fecdb99f296d272662f7fe6bcbc83815d3d07';
const fingerprints = {
 'production-option-suggestions.js':'8fa733a13b0cb0ae73ca131639865886dbae09d0b858627e22597f38087931fe',
 'dashboard-logic.js':'e885159ba0c28e4db35df8085e30ffd1fe3c6c7594f86ec41829970c702d9efd'
};
const hash = text=>createHash('sha256').update(text).digest('hex');
const url = source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
export async function loadProductionReference(directory){
 const sources=Object.fromEntries(await Promise.all(Object.entries(fingerprints).map(async ([name,digest])=>{
  const bytes=await readFile(join(directory,name));
  if(hash(bytes)!==digest)throw Error('Production reference hash mismatch: '+name);
  return [name,bytes.toString('utf8')];
 })));
 const logic=url(sources['dashboard-logic.js']);
 const suggest=url(sources['production-option-suggestions.js'].replace('./dashboard-logic.js?v=20261113-shadow-provenance',logic));
 return {...await import(logic),...await import(suggest)};
}
const wall=value=>typeof value==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/.test(value)?Date.parse(value):NaN;
const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
 Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
function exact(ticker,o){
 const strike=Number(o?.strike);
 return /^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker||'')&&date(o?.expiry)&&['call','put'].includes(o?.side)&&Number.isFinite(strike)&&strike>0
  ? {ticker,expiry:o.expiry,side:o.side,strike}:null;
}
const same=(a,b)=>a&&b&&a.ticker===b.ticker&&a.expiry===b.expiry&&a.side===b.side&&a.strike===b.strike;
const quoteOnly=pack=>{
 if(pack==null)return [];
 if(pack.format!=='robinhood-research-v1'||pack.coverage_mode!=='observations_only'||
  !Array.isArray(pack.accounts)||pack.accounts.length||!Array.isArray(pack.bars)||pack.bars.length||
  !Array.isArray(pack.observations)||pack.observations.length>20)throw Error('Use an isolated quote-only pack with no accounts or bars');
 return validateRobinhoodPack(pack).observations;
};
const completeBook=r=>Number.isSafeInteger(r?.bid_size)&&r.bid_size>0&&Number.isSafeInteger(r?.ask_size)&&r.ask_size>0;
const theta=r=>typeof r?.theta==='number'&&Number.isFinite(r.theta)&&r.theta<=0;

export function compareProductionAndVerified({snapshot,reference,filters,as_of,quotePack=null}){
 const cutoff=wall(as_of), generated=wall(snapshot?.generated_at);
 if(!Array.isArray(snapshot?.candidates)||typeof snapshot.scan_id!=='string'||
  !reference?.snapshotUsable?.(snapshot,cutoff)||!Number.isFinite(cutoff)||!Number.isFinite(generated)||generated>cutoff)
  throw Error('Need a pinned OPEN snapshot and explicit in-session comparison time');
 const f=filters??{};
 if(!Number.isFinite(f.ask_min)||f.ask_min<0||!Number.isFinite(f.ask_max)||f.ask_max<f.ask_min||
  !['today','week','two_weeks','month'].includes(f.expiry_window)||typeof f.prefer_low_theta!=='boolean'||
  !(f.theta_limit_pct===null||Number.isFinite(f.theta_limit_pct)&&f.theta_limit_pct>=0))throw Error('Use explicit production dashboard filters');
 const observations=quoteOnly(quotePack);
 const eligibleBatch=projectCandidates(snapshot,{environment:'isolated_test',source:'same pinned snapshot'});
 const qaFilter=quoteBatchAskRange(eligibleBatch);
 const evaluated=candidateQuotes(eligibleBatch,observations,cutoff);
 const byTicker=new Map();
 for(const c of eligibleBatch.candidates){
  const matches=[];
  for(const option of c.options){
   const key=option.contract_id||`${c.ticker} ${option.strike} ${option.side} ${option.expiry}`;
   const rows=evaluated.filter(q=>q.contract===key);
   if(rows.length===1)matches.push({row:rows[0],option,ticker:c.ticker});
  }
  byTicker.set(c.ticker,[...(byTicker.get(c.ticker)||[]),...matches]);
 }
 const [minDte,maxDte]={today:[0,0],week:[1,7],two_weeks:[8,14],month:[15,31]}[f.expiry_window];
 const checked=[];
 for(const raw of snapshot.candidates){
  const row={...reference.expirationView(raw,f.expiry_window),prefer_low_theta:f.prefer_low_theta,theta_limit_pct:f.theta_limit_pct};
  const shortlist=reference.contractShortlist(row,snapshot,f.ask_min,f.ask_max,cutoff);
  const suggestions=shortlist.length?[]:reference.publicOptionSuggestions(row,snapshot,f.ask_min,f.ask_max,cutoff,{allowHistorical:false});
  const pick=reference.topContractReview(row,snapshot,shortlist,suggestions,cutoff);
  const public_id=exact(raw.ticker,pick?.option);
  const candidates=(byTicker.get(raw.ticker)||[]).filter(c=>c.option.setup_context?.dte>=minDte&&c.option.setup_context?.dte<=maxDte);
  const usable=candidates.filter(c=>c.option.setup_context?.bar_complete===true&&theta(c.row)&&completeBook(c.row));
  const privatePick=bestVerifiedContract(eligibleBatch,usable.map(c=>c.row),cutoff);
  const verified=usable.find(x=>x.row===privatePick);
  const verified_id=exact(raw.ticker,verified?.option);
  if(!public_id&&!verified_id)continue;
  const matched=candidates.find(c=>same(public_id,exact(raw.ticker,c.option)));
  let status='NO_PUBLIC_SUGGESTION';
  if(public_id){
   if(!pick.triggered||!['TRIGGERED','CONFIRMED'].includes(raw.execution_state)||raw.bar_complete!==true)status='PUBLIC_WATCH_ONLY';
   else if(!askInRange(pick.ask,qaFilter))status='OUTSIDE_TEST_DISPLAYED_ASK_BAND';
   else if(!matched)status='NOT_IN_ISOLATED_BATCH';
   else if(!matched.row.instrument_id)status='NO_EXACT_BROKER_MATCH';
   else if(matched.row.status!=='QUOTE_CHECK_PASSED')status='BROKER_QUOTE_CHECK_FAILED';
   else if(privateSetupCheck(eligibleBatch,matched.option.setup_context,matched.row,cutoff).research_quote_pass!==true)status='TEST_SETUP_PRICE_DELTA_OR_SPREAD_FAILED';
   else if(!theta(matched.row)||!completeBook(matched.row))status='MISSING_THETA_OR_DEPTH';
   else status='EXACT_VERIFIED_RESEARCH_MATCH';
  }
  checked.push({ticker:raw.ticker,production_replay:public_id?{contract:public_id,observed_ask:pick.ask,label:pick.publicOnly?'UNVERIFIED_SUGGESTION':'DELAYED_OPTION_QUOTE',stock_state:raw.execution_state}:null,
   verified_test:verified_id?{contract:verified_id,broker_ask:privatePick.ask,quote_at:privatePick.observed_at,received_at:privatePick.received_at}:null,
   same_top_contract:Boolean(same(public_id,verified_id)),production_pick_verification:status});
 }
 const counts=Object.create(null);
 for(const row of checked)counts[row.production_pick_verification]=(counts[row.production_pick_verification]||0)+1;
 return {format:'production-vs-verified-research-v1',cohort:'PINNED_REPLAY',production_revision:PRODUCTION_REVISION,
  scan_id:snapshot.scan_id,generated_at:snapshot.generated_at,as_of:new Date(cutoff).toISOString(),
  filters:{ask_min:f.ask_min,ask_max:f.ask_max,expiry_window:f.expiry_window,theta_limit_pct:f.theta_limit_pct,prefer_low_theta:f.prefer_low_theta},
  qa_ask_range:qaFilter,accepted_live_sessions:0,ranking_effect:'NONE',counts,rows:checked};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const [input,assets,...rest]=process.argv.slice(2);
  if(!input||!assets||rest.length)throw Error('Usage: compare-production-verified.mjs INPUT.json PINNED-PROD-ASSET-DIR');
  const data=JSON.parse(await readFile(input,'utf8'));
  const reference=await loadProductionReference(assets);
  console.log(JSON.stringify(compareProductionAndVerified({...data,reference}),null,2));
 }catch(e){console.error(e.message);process.exitCode=1;}
}

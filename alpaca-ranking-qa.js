// Isolated, fixture-only UI. No provider I/O, file input, account data, or trade output.
import {reviewDiscoveredPool} from './alpaca-research-rank.js';
import {normalizeAskRange} from './contract-ask-range.js';
const HOST='0dte-options-command-center-test.h69htk56cq.workers.dev';
const now=Date.parse('2026-12-17T18:20:15Z');
const iso=t=>new Date(t).toISOString();
const scan_id='test-synthetic-ranking-fixture', generated_at=iso(now-15000);
const revision='sha256:'+'a'.repeat(64);
const specs=[
 {ticker:'DEMOA',label:'Synthetic stock A',direction:'UP',price:100,contracts:[
  {strike:101,expiry:'2026-12-18',side:'call',ask:.26,bid:.25,delta:.39,volume:40,theta:-.01},
  {strike:102,expiry:'2026-12-18',side:'call',ask:.86,bid:.85,delta:.45,volume:60,theta:-.02}
 ]},
 {ticker:'DEMOB',label:'Synthetic stock B',direction:'DOWN',price:50,contracts:[
  {strike:50,expiry:'2026-12-18',side:'put',ask:.40,bid:.39,delta:-.42,volume:35,theta:-.07},
  {strike:50,expiry:'2026-12-21',side:'put',ask:.40,bid:.39,delta:-.42,volume:35,theta:-.01}
 ]}
];
const scenarios=new Set(['complete','missing-quote','partial-discovery','stale-quote','duplicate-quote']);
function fixture(spec,ix,preferLowTheta){
 const stock={ticker:spec.ticker,price:spec.price,direction:spec.direction,execution_state:'TRIGGERED',
  setup_qualified:true,bar_complete:true,bar_end:generated_at,chain_status:'SOURCE_FAILURE',
  prefer_low_theta:preferLowTheta===true,qualification_reasons:[],
  qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:true}};
 const contracts=spec.contracts.map(o=>({ticker:spec.ticker,
  occ_symbol:spec.ticker+o.expiry.slice(2).replaceAll('-','')+(o.side==='call'?'C':'P')+String(o.strike*1000).padStart(8,'0'),
  expiry:o.expiry,side:o.side,strike:String(o.strike)}));
 const observations=spec.contracts.map((o,n)=>{
   const id='00000000-0000-4000-8000-'+String(ix*10+n+1).padStart(12,'0');
   return {scan_id,received_at:iso(now-1000),instrument:{id,chain_symbol:spec.ticker,expiration_date:o.expiry,
    type:o.side,strike_price:String(o.strike),state:'active',tradability:'tradable',trade_value_multiplier:100,sellout_datetime:o.expiry+'T20:45:00Z'},
    quote:{instrument_id:id,updated_at:iso(now-2000),bid_price:o.bid,ask_price:o.ask,bid_size:4,ask_size:6,delta:o.delta,theta:o.theta,volume:o.volume}};
 });
 const batch={scan_id,generated_at,environment:'isolated_test',market_session:'OPEN',scan_revision:revision,
  session_open_at:'2026-12-17T14:30:00Z',session_close_at:'2026-12-17T21:00:00Z',candidates:[],
  trigger_stops:{rows:[{ticker:spec.ticker,passed:true,screened:0,published:0}]}};
 const snapshot={scan_id,generated_at,market_session:'OPEN',candidates:[stock]};
 const discovery={format:'alpaca-discovery-only-v1',source:'alpaca_indicative',research_only:true,
  quote_verification:'robinhood_on_demand_required',complete:true,identified:contracts.length,contracts,
  scan:{scan_id,generated_at,revision,source_commit:'b'.repeat(40),bar_end:stock.bar_end,ticker:spec.ticker,mode:'week',discovered_at:iso(now-3000)}};
 const brokerFile={format:'robinhood-research-v1',coverage_mode:'observations_only',accounts:[],bars:[],retrieved_at:iso(now),observations};
 return {batch,snapshot,discovery,brokerFile};
}
const labels={RESEARCH_LEADER:'Synthetic research leader',NO_CONTRACT_PASSED:'No contract matched all checks and selected price range',
 DISCOVERY_INCOMPLETE:'Incomplete discovery — no leader',QUOTE_COVERAGE_INCOMPLETE:'Incomplete or stale quote coverage — no leader',
 QUOTE_MISMATCH:'Duplicate, stale or mismatched quote — no leader'};
export function evaluateRankingFixture({askRange,scenario='complete',preferLowTheta=false}={}){
 const range=normalizeAskRange(askRange);
 if(!range||!scenarios.has(scenario))return {status:'INVALID_INPUT',rows:[]};
 return {status:'SYNTHETIC_ONLY',rows:specs.map((spec,ix)=>{
  const f=fixture(spec,ix,preferLowTheta);
  // Apply the selected failure to A only. B must remain independently rankable.
  if(ix===0){
   if(scenario==='missing-quote')f.brokerFile.observations.pop();
   if(scenario==='partial-discovery')f.discovery.complete=false;
   if(scenario==='stale-quote')f.brokerFile.observations[1].quote.updated_at=iso(now-61000);
   if(scenario==='duplicate-quote')f.brokerFile.observations.push(f.brokerFile.observations[0]);
  }
  const result=reviewDiscoveredPool(f.batch,f.snapshot,f.discovery,f.brokerFile,spec.ticker,'week',range,now);
  const leader=result.researchLeader&&f.discovery.contracts.find(o=>o.occ_symbol===result.researchLeader.occ_symbol);
  return {label:spec.label,status:result.status,description:labels[result.status]??'No synthetic leader',
    leader:leader?{expiry:leader.expiry,strike:Number(leader.strike),side:leader.side,ask:result.researchLeader.ask}:null,
    strict_capture_ready:false,eligibility_effect:'NONE'};
 })};
}
export function mountRankingQa(doc,hostname){
 if(hostname!==HOST)return false;
 const get=id=>doc.getElementById(id);const ui=get('ranking-qa');if(!ui)return false;
 ui.hidden=false;get('ranking-unavailable').hidden=true;
 function render(){
  const result=evaluateRankingFixture({askRange:{ask_min:get('ranking-min').value,ask_max:get('ranking-max').value},
    scenario:get('ranking-scenario').value,preferLowTheta:get('ranking-theta').checked});
  const rows=get('ranking-results');rows.replaceChildren();
  get('ranking-status').textContent=result.status==='INVALID_INPUT'?'Enter a valid minimum and maximum ask.':'Synthetic fixtures only. No live recommendations or session credit.';
  for(const row of result.rows){
   const li=doc.createElement('li');li.textContent=row.label+': '+row.description+
    (row.leader?' · '+row.leader.strike+' '+row.leader.side+' · '+row.leader.expiry+' · $'+row.leader.ask.toFixed(2)+' ask':'');
   rows.appendChild(li);
  }
 }
 for(const id of ['ranking-min','ranking-max','ranking-scenario','ranking-theta'])get(id).addEventListener('change',render);
 get('ranking-run').addEventListener('click',render);render();return true;
}
if(typeof document!=='undefined')mountRankingQa(document,location.hostname);

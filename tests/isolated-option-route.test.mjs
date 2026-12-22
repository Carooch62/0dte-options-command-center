import assert from 'node:assert/strict';
import test from 'node:test';
import {buildDiscoveryHandoff,reviewDiscoveryHandoff,discoveryQuoteRequest} from '../alpaca-discovery-handoff.js';
const now=Date.parse('2026-12-17T18:20:15Z'),iso=t=>new Date(t).toISOString(),
 scan_id='test-manual-fixture',generated_at=iso(now-15000),id='22222222-2222-4222-8222-222222222222';
const batch={scan_id,generated_at,environment:'isolated_test',market_session:'OPEN',scan_revision:'sha256:'+'a'.repeat(64),qa_ask_range:{ask_min:0,ask_max:null},
 session_open_at:'2026-12-17T14:30:00Z',session_close_at:'2026-12-17T21:00:00Z',candidates:[],
 trigger_stops:{rows:[{ticker:'FIX',passed:true,screened:0,published:0}]}};
const row={ticker:'FIX',setup_qualified:true,direction:'UP',execution_state:'TRIGGERED',bar_end:iso(now-15000),bar_complete:true,price:100,chain_status:'SOURCE_FAILURE'};
const snapshot={scan_id,generated_at,market_session:'OPEN',candidates:[row]};
const o={scan_id,received_at:iso(now-1000),instrument:{id,chain_symbol:'FIX',expiration_date:'2026-12-18',type:'call',strike_price:'101',
 state:'active',tradability:'tradable',trade_value_multiplier:100,sellout_datetime:'2026-12-18T20:45:00Z'},
 quote:{instrument_id:id,updated_at:iso(now-2000),bid_price:.24,ask_price:.26,bid_size:4,ask_size:6,delta:.4,theta:-.05,volume:25}};
const pack=(observations=[o])=>({format:'robinhood-research-v1',coverage_mode:'observations_only',accounts:[],bars:[],retrieved_at:iso(now),observations});

const ident={occ_symbol:'FIX261218C00101000',ticker:'FIX',expiry:'2026-12-18',side:'call',strike:'101'};
const discovery=(contracts=[ident],complete=true)=>({format:'alpaca-discovery-only-v1',source:'alpaca_indicative',research_only:true,
  quote_verification:'robinhood_on_demand_required',complete,contracts,scan:{scan_id,generated_at,revision:batch.scan_revision,source_commit:'b'.repeat(40),bar_end:row.bar_end,ticker:'FIX',mode:'week',discovered_at:iso(now-3000)}});
const check=(opts={})=>reviewDiscoveryHandoff(opts.batch??batch,opts.snapshot??snapshot,opts.d??discovery(),opts.p??pack(),
  'FIX',opts.mode??'week',opts.range??{ask_min:.1,ask_max:1},opts.now??now);
test('explicit isolated replacement deferral, not arbitrary missing or production chain, is eligible for exact discovery',()=>{
 const scan='test-42',b={...batch,scan_id:scan}, d=discovery(),s={...snapshot,scan_id:scan,option_route:'ALPACA_ON_DEMAND',
  candidates:[{...row,chain_status:'NOT_SCANNED',option_route:'ALPACA_ON_DEMAND',chain_attempted:false,
     chain_stop_reason:'DEFERRED_TO_ALPACA_ON_DEMAND',options:[]}]};
 d.scan.scan_id=scan;
 const p=pack([{...o,scan_id:scan}]);
 const review=ss=>reviewDiscoveryHandoff(b,ss,d,p,'FIX','week',{ask_min:.1,ask_max:1},now);
 assert.equal(review(s).priceMatches,1);
 for(const change of [{option_route:undefined},{chain_attempted:true},{options:[{ask:.25}]},
  {chain_stop_reason:undefined},{chain_status:'EMPTY_UNVERIFIED'},{setup_qualified:false}]){
  assert.equal(review({...s,candidates:[{...s.candidates[0],...change}]}).status,'STOCK_NOT_READY');
 }
 assert.equal(review({...s,option_route:undefined}).status,'STOCK_NOT_READY');
 assert.equal(reviewDiscoveryHandoff({...b,environment:'production'},s,d,p,'FIX','week',{ask_min:.1,ask_max:1},now).status,'SCAN_NOT_CURRENT');
 assert.equal(reviewDiscoveryHandoff(b,s,d,p,'FIX','week',{ask_min:.1,ask_max:1},now+61000).checked,0);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {displayedSuggestionWindows} from '../isolated-suggestion-handoff.js';
import {captureWindows} from '../quote-evidence.js';
import {freezeSuggestion,matchCheckpoints} from '../scripts/suggestion-capture.mjs';

const instant = text => Date.parse(text);
const now=instant('2026-12-09T15:05:06Z');
const session = date => ({date,open_at:`${date}T14:30:00Z`,close_at:`${date}T21:00:00Z`});
const id = 'SPY 690 call 2026-12-09';
function book(observed_at='2026-12-09T15:05:04Z',received_at='2026-12-09T15:05:05Z',extra={}){
 return {contract_id:id,observed_at,received_at,bid:.21,ask:.24,bid_size:1,ask_size:1,multiplier:100,
  source:'Robinhood Quotes',quote_check:'QUOTE_CHECK_PASSED',...extra};
}
function input(extra={}){
 return {display:{cohort:'ISOLATED_DISPLAY',scan_id:'test-123',build_sha:'a'.repeat(40),rank_version:'top-contract-v1',
  generated_at:'2026-12-09T15:05:00Z', bar_end:'2026-12-09T15:04:59Z', rendered_at:'2026-12-09T15:05:05Z',
  session:session('2026-12-09'),bar_complete:true,setup_qualified:true,stock_state:'TRIGGERED',direction:'UP',
  rank:1,display_label:'UNVERIFIED_SUGGESTION',displayed_ask:.22,
  contract:{ticker:'SPY',strike:690,side:'call',expiry:'2026-12-09'},
  filters:{ask_min:.10,ask_max:1,expiry_window:'today',theta_limit_pct:null,prefer_low_theta:false}},quote:book(),
  trade_by:'2026-12-09T21:00:01Z',round_trip_fees_per_contract:.10,...extra};
}
const after=instant('2026-12-09T21:30:00Z');

test('freezes displayed rank, settings and ask separately from exact timed entry; strips extra fields',()=>{
 const h=input({account_number:'not-an-account',quote:book(undefined,undefined,{instrument_id:'never-export'})});
 const f=freezeSuggestion(h,now);h.display.filters.ask_max=.30;
 assert.equal(f.displayed_ask,.22);assert.equal(f.entry_quote.ask,.24);
 assert.equal(f.filters.ask_max,1);assert.equal(f.rank,1);assert.equal(f.capture_id.length,64);
 assert.deepEqual(f.checkpoints.map(c=>c.key),['5','10','15','CLOSE']);
 assert.equal(JSON.stringify(f).includes('never-export'),false);assert.equal(JSON.stringify(f).includes('not-an-account'),false);
});
test('accepts same exact contract within both clocks; selects first receipt, not highest bid',()=>{
 const f=freezeSuggestion(input(),now);
 const early=book('2026-12-09T15:10:04Z','2026-12-09T15:10:06Z',{bid:.48,ask:.50});
 const first=book('2026-12-09T15:10:05Z','2026-12-09T15:10:06Z',{bid:.25,ask:.26});
 const cherry=book('2026-12-09T15:10:09Z','2026-12-09T15:10:10Z',{bid:.45,ask:.46});
 const gone=book('2026-12-09T15:15:08Z','2026-12-09T15:16:06Z');
 const wrong=book('2026-12-09T15:20:08Z','2026-12-09T15:20:09Z',{contract_id:'SPY 691 call 2026-12-09'});
 const close=book('2026-12-09T20:59:45Z','2026-12-09T20:59:46Z',{bid:.30,ask:.32});
 const r=matchCheckpoints(f,[early,first,cherry,gone,wrong,close],after);
 assert.deepEqual(r.diagnostics,{'5':'CAPTURED','10':'MISSING','15':'MISSING',CLOSE:'CAPTURED'});
 assert.equal(r.benchmark.markouts['5'].bid,.25);assert.equal(r.markouts.CLOSE.bid,.30);
 assert.deepEqual(Object.keys(r.benchmark.markouts),['5']);
});
test('render offset cannot turn an early book-timer sample into suggestion evidence',()=>{
 const h=input({quote:book('2026-12-09T15:00:00Z','2026-12-09T15:00:01Z')});
 Object.assign(h.display,{generated_at:'2026-12-09T15:00:00Z',bar_end:'2026-12-09T15:00:00Z',rendered_at:'2026-12-09T15:00:31Z'});
 const early=book('2026-12-09T15:05:05Z','2026-12-09T15:05:06Z');
 const onTime=book('2026-12-09T15:05:31Z','2026-12-09T15:05:32Z');
 const f=freezeSuggestion(h,instant(h.display.rendered_at));
 const window=displayedSuggestionWindows(h)[0];
 assert.equal(window.from,'2026-12-09T15:05:31.000Z');
 assert.deepEqual(window,f.checkpoints[0]);
 assert.equal(captureWindows([h.quote,early],instant('2026-12-09T15:07:00Z'))[0].state,'CAPTURED');
 assert.equal(matchCheckpoints(f,[early],after).diagnostics['5'],'MISSING');
 assert.equal(matchCheckpoints(f,[early,onTime],after).diagnostics['5'],'CAPTURED');
 assert.deepEqual(displayedSuggestionWindows({...h,trade_by:'2026-12-09T15:05:31Z'}),[]);
});
test('when quotes tied by clocks disagree, refuses to select even a favorable bid',()=>{
 const f=freezeSuggestion(input(),now);
 const x=book('2026-12-09T15:10:05Z','2026-12-09T15:10:05Z');
 const r=matchCheckpoints(f,[x,{...x,bid:.11}],after);
 assert.equal(r.diagnostics['5'],'CONFLICTING_QUOTES');
 assert.deepEqual(r.benchmark.markouts,{});
});
test('asks for independently timed, positive-sized, exact, source-verified entry; missing fees stay null',()=>{
 for(const quote of [null,book(undefined,undefined,{ask_size:0}),book(undefined,undefined,{source:'Public delayed'}),
  book(undefined,undefined,{ask:2}),book(undefined,undefined,{contract_id:'SPY 691 call 2026-12-09'}),
  book(undefined,'2026-12-09T15:05:07Z'),book('2026-12-09T15:03:58Z')]){
  const f=freezeSuggestion(input({quote}),now);
  assert.equal(f.entry_quote,null);assert.equal(matchCheckpoints(f,[],after).benchmark,null);
 }
 assert.equal(freezeSuggestion(input({round_trip_fees_per_contract:null}),now).round_trip_fees_per_contract,null);
 assert.equal(freezeSuggestion(input({round_trip_fees_per_contract:0}),now).round_trip_fees_per_contract,0);
});
test('rejects stale or unqualified stock setups, contradictory settings, and historical labels',()=>{
 for(const change of [{stock_state:'WATCH'},{stock_state:'SECOND-WAVE'},{display_label:'HISTORICAL'},
  {bar_complete:false},{setup_qualified:false},{direction:'DOWN'},{rank:2},{displayed_ask:1.001},
  {generated_at:'2026-12-09T14:50:00Z'},{filters:null},{build_sha:'mutable-branch'}]){
  const n=input();Object.assign(n.display,change);
  assert.throws(()=>freezeSuggestion(n,now));
 }
 assert.throws(()=>freezeSuggestion(input(),now+61_000),/not prospective/);
});
test('historical replay stays labeled and cannot emit a measured benchmark',()=>{
 const i=input();i.display.cohort='PINNED_REPLAY';
 const f=freezeSuggestion(i,after);
 const q=book('2026-12-09T15:10:06Z','2026-12-09T15:10:07Z');
 const r=matchCheckpoints(f,[q],after);
 assert.equal(r.benchmark,null);assert.equal(r.diagnostics['5'],'REPLAY_ONLY');
});
test('earlier expiry uses the expiry session and never schedules after expiry',()=>{
 const i=input({trade_by:'2026-12-11T21:00:01Z',future_sessions:['2026-12-10','2026-12-11','2026-12-14','2026-12-15','2026-12-16'].map(session)});
 i.display.contract.expiry='2026-12-11';i.display.filters.expiry_window='week';
 i.quote.contract_id='SPY 690 call 2026-12-11';
 const f=freezeSuggestion(i,now);
 assert.deepEqual(f.checkpoints.map(c=>c.key),['5','10','15','CLOSE','NEXT_CLOSE','EXPIRY_CLOSE']);
 assert.equal(f.checkpoints.at(-1).to,'2026-12-11T21:00:00.000Z');
});
test('longer-dated suggestion gets fifth session; a broker deadline blocks later closes',()=>{
 const i=input({trade_by:'2026-12-17T21:00:01Z',future_sessions:['2026-12-10','2026-12-11','2026-12-14','2026-12-15','2026-12-16'].map(session)});
 i.display.contract.expiry='2026-12-17';i.display.filters.expiry_window='two_weeks';
 i.quote.contract_id='SPY 690 call 2026-12-17';
 assert.equal(freezeSuggestion(i,now).checkpoints.at(-1).key,'FIFTH_CLOSE');
 i.trade_by='2026-12-09T20:30:00Z';
 assert.deepEqual(freezeSuggestion(i,now).checkpoints.map(x=>x.key),['5','10','15']);
 i.trade_by=null;
 assert.equal(freezeSuggestion(i,now).entry_quote,null);
});
test('rejects altered frozen files, future results and missing exit depth',()=>{
 const f=freezeSuggestion(input(),now);
 assert.throws(()=>matchCheckpoints({...f,displayed_ask:.01},[],after),/Modified/);
 const q=book('2026-12-09T15:10:05Z','2026-12-09T15:10:07Z',{bid_size:0});
 assert.equal(matchCheckpoints(f,[q],after).diagnostics['5'],'MISSING');
 const window=instant('2026-12-09T15:10:06Z');
 assert.equal(matchCheckpoints(f,[{...q,bid_size:1}],window).diagnostics['5'],'OPEN');
});
test('accepts current scanner ID and legacy textual ID only if all identity components agree',()=>{
 const f=freezeSuggestion(input({quote:book(undefined,undefined,{contract_id:'SPY:2026-12-09:call:690.0'})}),now);
 assert.equal(f.entry_quote.contract_id,id);
 const q=book('2026-12-09T15:10:05Z','2026-12-09T15:10:06Z',{contract_id:'SPY:2026-12-09:call:690.00'});
 assert.equal(matchCheckpoints(f,[q],after).diagnostics['5'],'CAPTURED');
 for(const contract_id of ['SPY:2026-12-09:put:690.0','SPY:2026-12-10:call:690.0','SPY:2026-12-09:call:691.0','SPY:2026-12-09:call:690?']) {
  assert.equal(matchCheckpoints(f,[{...q,contract_id}],after).diagnostics['5'],'MISSING');
 }
});

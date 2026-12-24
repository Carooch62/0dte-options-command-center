import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteGuidance,appendQuoteEvidence,quoteEvidenceInput,quoteDiagnostics,captureWindows,captureAction} from '../quote-evidence.js';
import {sessionPayload,restoreSession} from '../quote-session.js';
const now=Date.parse('2026-10-14T15:00:00Z'),id='bbdbf613-f3e0-4f68-9cc7-fc090ca84e24';
const snapshot={scan_id:'test',generated_at:'2026-10-14T14:59:00Z',account_id:'private',candidates:[{ticker:'TEST',options:[{contract_id:'TEST261016C00100000',strike:100,side:'call',expiry:'2026-10-16'}]}]};
const observation={instrument:{id,chain_symbol:'TEST',strike_price:100,type:'call',expiration_date:'2026-10-16',trade_value_multiplier:100,state:'active',tradability:'tradable',sellout_datetime:'2026-10-16T20:00:00Z',account_id:'private'},quote:{instrument_id:id,bid_price:'.29',ask_price:'.30',updated_at:'2026-10-14T15:00:00Z'},received_at:'2026-10-14T15:00:00Z'};
test('provider depth and mark survive export and recovery at their original clocks',()=>{
 const enriched={...observation,quote:{...observation.quote,bid_size:0,ask_size:7,mark_price:'.295',account_id:'secret'}};
 const history=appendQuoteEvidence(snapshot,[enriched],[],now);
 const recovered=restoreSession(JSON.stringify(sessionPayload(snapshot,[enriched],history,'test',now)),now);
 for(const q of [history[0],quoteEvidenceInput(snapshot,history).observations[0],recovered.history[0],recovered.observations[0].quote]){
  assert.equal(q.bid_size,0);assert.equal(q.ask_size,7);assert.equal(q.mark_price,.295);
 }
 assert.equal(recovered.history[0].observed_at,observation.quote.updated_at);
 assert.equal(recovered.history[0].received_at,observation.received_at);
 assert.equal(recovered.history[0].quote_check,'QUOTE_CHECK_PASSED');
 assert.ok(!JSON.stringify(recovered).includes('secret'));
 assert.deepEqual(appendQuoteEvidence(recovered.scanner,recovered.observations,[],now),history);
});
test('optional evidence rejects malformed sizes and marks without inventing zero',()=>{
 for(const value of [undefined,null,-1,1.5,Infinity,NaN,'3',true,{},Number.MAX_SAFE_INTEGER+1]){
  const fields=quoteDiagnostics({bid_size:value,ask_size:value});
  assert.deepEqual(fields,{});
 }
 for(const value of [undefined,null,0,-1,'',true,{},Infinity,'NaN','0x10','0b1','0o7'])assert.deepEqual(quoteDiagnostics({mark_price:value}),{});
 assert.deepEqual(quoteDiagnostics({bid_size:0,ask_size:2,mark_price:'.295'}),{bid_size:0,ask_size:2,mark_price:.295});
});
test('optional evidence does not borrow depth or mark from older observations',()=>{
 const old={...observation,received_at:'2026-10-14T14:59:59Z',quote:{...observation.quote,updated_at:'2026-10-14T14:59:59Z',bid_size:9,ask_size:8,mark_price:'.295'}};
 for(const rows of [[old,observation],[observation,old]]){
  const [q]=appendQuoteEvidence(snapshot,rows,[],now);
  for(const key of ['bid_size','ask_size','mark_price'])assert.equal(Object.hasOwn(q,key),false);
 }
});
test('conflicting depth or mark at the same receipt cannot supply arbitrary evidence',()=>{
 for(const fields of [{bid_size:2},{ask_size:3},{mark_price:'.295'}]){
  const other={...observation,quote:{...observation.quote,...fields}};
  for(const rows of [[observation,other],[other,observation]])assert.equal(appendQuoteEvidence(snapshot,rows,[],now).length,0);
 }
});
test('guidance distinguishes metadata, price limit and refresh problems',()=>{
 assert.match(quoteGuidance({reasons:['NONSTANDARD_OR_UNKNOWN_MULTIPLIER']}),/refreshing the price cannot/);
 assert.match(quoteGuidance({reasons:['STALE_QUOTE']}),/Refresh matched/);
 assert.match(quoteGuidance({reasons:[],premium_status:'ABOVE_LIMIT'}),/above \$0.30/);
});
test('export preserves quote clocks, excludes account metadata and uses quote receipt as decision',()=>{
 const history=appendQuoteEvidence(snapshot,[observation],[],now),exported=quoteEvidenceInput(snapshot,history,'2026-10-14T15:01:00Z');
 assert.equal(exported.entries[0].decision_at,observation.received_at);assert.equal(exported.entries[0].quote.multiplier,100);
 assert.equal(exported.observations[0].observed_at,observation.quote.updated_at);assert.ok(!JSON.stringify(exported).includes('account_id'));
 assert.equal(appendQuoteEvidence(snapshot,[observation],history,now).length,1);
});
test('next capture action prioritizes open deadlines, later contract clocks and completed exports',()=>{
 const history=appendQuoteEvidence(snapshot,[observation],[],now);
 assert.match(captureAction([]),/Match contracts/);
 assert.match(captureAction(captureWindows(history,now)),/Next capture.*5-minute.*11:05:00 AM.*11:06:00 AM ET.*5:00/);
 assert.match(captureAction(captureWindows(history,now+5*60000)),/Refresh now.*Closes in 1:00/);
 const windows=captureWindows(history,now+6*60000+1);
 assert.match(captureAction(windows),/Next capture.*10-minute.*earlier contract windows missed/);
 const earlier={...windows[1],state:'OPEN',closes:now+100,minutes:10,seconds:1};
 assert.match(captureAction([{...earlier,closes:now+200,minutes:15},earlier]),/10-minute/);
 assert.match(captureAction(captureWindows(history,now+16*60000+1)),/finished: 0\/3 captured.*Export/);
 assert.equal(quoteEvidenceInput(snapshot,history).entries[0].decision_at,observation.received_at);
});
test('failed quote checks cannot supply an entry estimate',()=>{
 const bad={...observation,quote:{...observation.quote,bid_price:'.10'}};
 const history=appendQuoteEvidence(snapshot,[bad],[],now);
 assert.equal(history[0].multiplier,null);assert.equal(quoteEvidenceInput(snapshot,history).entries.length,0);
});

test('known multiplier and wide spread remain distinct through export and session recovery',()=>{
 const wide={...observation,quote:{...observation.quote,bid_price:'.02',ask_price:'.03'}};
 const history=appendQuoteEvidence(snapshot,[wide],[],now);
 assert.equal(history[0].metadata_multiplier,100);
 assert.deepEqual(history[0].quote_check_reasons,['WIDE_SPREAD']);
 assert.equal(history[0].multiplier,null);
 assert.equal(quoteEvidenceInput(snapshot,history).entries.length,0);
 const saved=sessionPayload(snapshot,[wide],history,'test',now);
 const restored=restoreSession(JSON.stringify(saved),now);
 assert.deepEqual(restored.history,history);
 assert.equal(quoteEvidenceInput(restored.scanner,restored.history).entries.length,0);
});

test('missing and nonstandard metadata remain unverified with specific diagnostic reasons',()=>{
 for(const value of [undefined,10]){
  const bad={...observation,instrument:{...observation.instrument,trade_value_multiplier:value}};
  const history=appendQuoteEvidence(snapshot,[bad],[],now);
  assert.equal(history[0].metadata_multiplier,value??null);
  assert.deepEqual(history[0].quote_check_reasons,['NONSTANDARD_OR_UNKNOWN_MULTIPLIER']);
  assert.equal(history[0].multiplier,null);
  assert.equal(quoteEvidenceInput(snapshot,history).entries.length,0);
 }
});

test('legacy diagnostics stay unknown and unrecognized diagnostic content is not persisted',()=>{
 assert.deepEqual(quoteDiagnostics({multiplier:null,quote_check:'REQUIRES_RECHECK'}),{});
 assert.deepEqual(quoteDiagnostics({metadata_multiplier:NaN,quote_check_reasons:['WIDE_SPREAD','account:secret','WIDE_SPREAD',{}]}),{metadata_multiplier:null,quote_check_reasons:['WIDE_SPREAD']});
 const history=appendQuoteEvidence(snapshot,[observation],[],now);
 delete history[0].metadata_multiplier;delete history[0].quote_check_reasons;
 const restored=restoreSession(JSON.stringify(sessionPayload(snapshot,[observation],history,'test',now)),now);
 assert.equal(Object.hasOwn(restored.history[0],'metadata_multiplier'),false);
 assert.equal(Object.hasOwn(restored.history[0],'quote_check_reasons'),false);
});


test('evidence values, clocks and timing come from the same newest observation in either order',()=>{
 const old={...observation,received_at:'2026-10-14T14:00:00Z',quote:{...observation.quote,bid_price:'.10',ask_price:'.20',updated_at:'2026-10-14T14:00:00Z'},request_timing:{browser_ms:999}};
 const fresh={...observation,request_timing:{browser_ms:123}};
 for(const rows of [[old,fresh],[fresh,old]]){
  const [q]=appendQuoteEvidence(snapshot,rows,[],now);
  assert.equal(q.observed_at,fresh.quote.updated_at);assert.equal(q.received_at,fresh.received_at);
  assert.equal(q.bid,.29);assert.equal(q.ask,.30);assert.equal(q.request_timing.browser_ms,123);
 }
});
test('latest failed book is exported as failed rather than borrowing an earlier passing book',()=>{
 const old={...observation,received_at:'2026-10-14T14:59:59Z',quote:{...observation.quote,updated_at:'2026-10-14T14:59:59Z'}};
 const bad={...observation,quote:{...observation.quote,bid_price:'.02',ask_price:'.03'}};
 for(const rows of [[old,bad],[bad,old]]){
  const [q]=appendQuoteEvidence(snapshot,rows,[],now);assert.equal(q.bid,.02);assert.equal(q.multiplier,null);
  assert.equal(q.received_at,bad.received_at);assert.deepEqual(q.quote_check_reasons,['WIDE_SPREAD']);
 }
});
test('same provider clock and later receipt keep the later receipt timing',()=>{
 const later={...observation,received_at:'2026-10-14T15:00:01Z',request_timing:{browser_ms:45}};
 const [q]=appendQuoteEvidence(snapshot,[observation,later],[],now+1000);
 assert.equal(q.observed_at,observation.quote.updated_at);assert.equal(q.received_at,later.received_at);assert.equal(q.request_timing.browser_ms,45);
});
test('conflicting latest observations never create an entry estimate in either ordering',()=>{
 const other={...observation,quote:{...observation.quote,bid_price:'.28'}};
 for(const rows of [[observation,other],[other,observation]])assert.equal(quoteEvidenceInput(snapshot,appendQuoteEvidence(snapshot,rows,[],now)).entries.length,0);
});

test('history rollover preserves first passing decisions and newest evidence through recovery',()=>{
 const first='2026-10-14T14:00:00.000Z',contract=snapshot.candidates[0].options[0].contract_id;
 const history=Array.from({length:2000},(_,index)=>({contract_id:contract,observed_at:new Date(Date.parse(first)+index*1000).toISOString(),received_at:new Date(Date.parse(first)+index*1000).toISOString(),bid:.29,ask:.30,multiplier:100,quote_check:'QUOTE_CHECK_PASSED'}));
 history[1]={...history[1],contract_id:'OTHER'};
 const next=appendQuoteEvidence(snapshot,[observation],history,now);
 assert.equal(next.length,2000);
 assert.equal(history.length,2000);assert.equal(history[0].received_at,first);
 assert.equal(next.at(-1).received_at,observation.received_at);
 const entries=quoteEvidenceInput(snapshot,next).entries;
 assert.equal(entries.find(e=>e.candidate_id===contract).decision_at,first);
 assert.equal(entries.find(e=>e.candidate_id==='OTHER').decision_at,history[1].received_at);
 const recovered=restoreSession(JSON.stringify(sessionPayload(snapshot,[observation],next,'test',now)),now);
 assert.deepEqual(quoteEvidenceInput(recovered.scanner,recovered.history).entries,entries);
});

const manual={...snapshot,selection_policy:'private-delta-handoff-v2'};
const eligible={...observation,quote:{...observation.quote,delta:'.40',theta:'-.02'}};
test('manual evidence retains a passing book without theta only for diagnostics',()=>{
 const missing={...eligible,quote:{...eligible.quote}};delete missing.quote.theta;
 const history=appendQuoteEvidence(manual,[missing],[],now);
 assert.equal(history[0].quote_check,'QUOTE_CHECK_PASSED');
 assert.equal(history[0].greeks_status,'THETA_UNVERIFIED');
 assert.equal(history[0].multiplier,null);
 assert.equal(quoteEvidenceInput(manual,history).entries.length,0);
 assert.equal(captureWindows(history,now).length,0);
 const legacy=appendQuoteEvidence(snapshot,[missing],[],now);
 const saved=sessionPayload(manual,[missing],legacy,'test',now),restored=restoreSession(JSON.stringify(saved),now);
 assert.equal(restored.scanner.selection_policy,'private-delta-handoff-v2');
 assert.equal(quoteEvidenceInput(manual,legacy).entries.length,0);
 assert.equal(captureWindows(restored.history,now).length,0);
 assert.equal(quoteEvidenceInput(manual,appendQuoteEvidence(manual,[eligible],[],now)).entries.length,1);
});
test('manual evidence withholds conflicting same-clock Greeks in either order and invalidates a prior copy',()=>{
 const different={...eligible,quote:{...eligible.quote,delta:'.60'}};
 const prior=appendQuoteEvidence(manual,[eligible],[],now);
 assert.equal(quoteEvidenceInput(manual,prior).entries.length,1);
 for(const observations of [[eligible,different],[different,eligible]]){
  const history=appendQuoteEvidence(manual,observations,prior,now);
  assert.equal(quoteEvidenceInput(manual,history).entries.length,0);
  assert.equal(history[0].multiplier,null);
  assert.equal(history[0].delta,undefined);
  assert.deepEqual(history[0].quote_check_reasons,['CONFLICTING_QUOTE_OBSERVATIONS']);
  assert.equal(appendQuoteEvidence(manual,[eligible],history,now)[0].multiplier,null);
 }
});
test('manual capture requires provider timestamp and receipt inside original 5/10/15 windows',()=>{
 const history=appendQuoteEvidence(manual,[eligible],[],now);
 for(const minutes of [5,10,15]){
  const end=now+minutes*60000+60000;
  const sample=(received,observed)=>({...eligible,received_at:new Date(received).toISOString(),quote:{...eligible.quote,updated_at:new Date(observed).toISOString()}});
  const late=appendQuoteEvidence(manual,[sample(end+10000,end-1000)],history,end+10000);
  assert.equal(captureWindows(late,end+10000).find(w=>w.minutes===minutes).state,'MISSING');
  assert.equal(quoteEvidenceInput(manual,late).observations[1].received_at,new Date(end+10000).toISOString());
  const timely=appendQuoteEvidence(manual,[sample(end,end-1000)],history,end);
  assert.equal(captureWindows(timely,end).find(w=>w.minutes===minutes).state,'CAPTURED');
 }
});

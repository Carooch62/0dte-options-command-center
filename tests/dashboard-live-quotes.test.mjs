import test from 'node:test';
import assert from 'node:assert/strict';
import {createScannerQuotePoller,displayContract,equityObservation,optionObservation,quoteCaption,
 liveQuoteMode,quoteSession,quoteTargets,quoteDemoSnapshot} from '../dashboard-live-quotes.js';
import {dataStatus,stateLabel} from '../dashboard-logic.js';
import {publicOptionSuggestions} from '../production-option-suggestions.js';
import {requestJSON} from '../private-request.js';

const start = Date.parse('2026-12-11T16:54:00Z');
const stamp = time => new Date(time).toISOString();
const contract = {ticker:'CIFR',expiry:'2026-12-18',side:'put',strike:7};
const instrument = {id:'00000000-0000-4000-8000-000000000001',chain_symbol:'CIFR',type:'put',
 expiration_date:contract.expiry,strike_price:7,state:'active',tradability:'tradable',
 trade_value_multiplier:100,sellout_datetime:'2026-12-18T20:45:00Z'};
const stockQuote = time => ({symbol:'CIFR',last_trade_price:6.92,venue_last_trade_time:stamp(time)});
const optionQuote = time => ({instrument_id:instrument.id,bid_price:.45,ask_price:.55,updated_at:stamp(time)});

test('test modes restrict broker calls to the two known Worker origins', () => {
 const prod = 'https://0dte-options-command-center.h69htk56cq.workers.dev/';
 const testHost = 'https://0dte-options-command-center-test.h69htk56cq.workers.dev/';
 assert.equal(liveQuoteMode(new URL(prod)),null);
 assert.equal(liveQuoteMode(new URL(prod+'?live-quotes=demo')),null);
 assert.equal(liveQuoteMode(new URL(testHost+'?live-quotes=demo')),'demo');
 assert.equal(liveQuoteMode(new URL(testHost+'?live-quotes=broker')),'broker');
 assert.equal(liveQuoteMode(new URL('https://example.com/?live-quotes=broker')),null);
});

test('the demo matches the stale scanner setup and its historical option', () => {
 const snapshot = quoteDemoSnapshot(start), [row] = snapshot.candidates;
 assert.equal(dataStatus(row,snapshot,start).state,'STALE PRICE DATA');
 assert.equal(stateLabel(row),'LEVEL CROSSED · UNQUALIFIED');
 assert.equal(publicOptionSuggestions(row,snapshot,.10,.30,start,{allowHistorical:true})[0].historical,true);
 assert.equal(quoteSession(snapshot,start),start-3_600_000);
 assert.equal(quoteSession(snapshot,start+3_600_000),null);
});

test('target selection prefers visible cards, includes stars, and caps batches', () => {
 const visible = Array.from({length:16},(_,i)=>({ticker:'T'+i,visible:true}));
 const star = {ticker:'CIFR',starred:true};
 assert.deepEqual(quoteTargets([star,visible[0],{ticker:'HIDDEN'}]),[visible[0],star]);
 assert.equal(quoteTargets(visible).length,12);
});

test('quote captions use the provider timestamp and reject wrong or crossed quotes', () => {
 const open = start-3_600_000;
 const stock = equityObservation(stockQuote(start-2_000),stamp(start-100),start,open);
 assert.match(quoteCaption(stock,start,true),/^Live \$6.92.*2s old/);
 assert.match(quoteCaption(stock,start+61_000,true),/^Last known/);
 assert.equal(equityObservation(stockQuote(start+100),stamp(start),start,open),null);
 assert.equal(equityObservation(stockQuote(open-1),stamp(start),start,open),null);
 const option = optionObservation(contract,instrument,optionQuote(start-2_000),stamp(start),start,open);
 assert.match(quoteCaption(option,start,true),/^Live \$0.45 bid \/ \$0.55 ask/);
 assert.equal(optionObservation({...contract,strike:8},instrument,optionQuote(start),stamp(start),start,open),null);
 assert.equal(optionObservation(contract,instrument,{...optionQuote(start),bid_price:.57},stamp(start),start,open),null);
 assert.equal(displayContract('CIFR',{...contract,expiry:'2026-02-30'}),null);
});

function harness() {
 let time = start, hidden = false, open = true, failure = null, missing = false, pending = null;
 const calls = [];
 const poller = createScannerQuotePoller({
  now:()=>time, visible:()=>!hidden, session:()=>open?start-3_600_000:null,
  targets:()=>[{ticker:'CIFR',contract}],
  request:async (path,body) => {
   calls.push([path,body.kind]);
   if (pending && body.kind==='equity') await pending;
   if (failure) throw failure;
   if (path==='resolve') return {results:[{contract,instrument,status:'EXACT_METADATA_MATCH'}]};
   const quote = body.kind==='equity'?stockQuote(time-1000):optionQuote(time-1000);
   return {received_at:stamp(time),observations:missing?[]:[{quote}]};
  }
 });
 return {poller,calls,advance:ms=>{time+=ms;},hide:()=>{hidden=true;},close:()=>{open=false;},
  fail:error=>{failure=error;},omit:()=>{missing=true;},defer:promise=>{pending=promise;}};
}

test('independent lanes resolve once, publish exact quotes, and pause when hidden or closed', async () => {
 const {poller,calls,advance,hide,close} = harness();
 await poller.tick();
 assert.match(poller.display('CIFR',contract).stock,/^Live/);
 assert.equal(poller.display('CIFR',contract).option,null);
 await poller.tick();
 assert.match(poller.display('CIFR',contract).option,/^Live/);
 advance(30_000);
 await poller.tick();
 assert.equal(calls.filter(([path])=>path==='resolve').length,1);
 const count=calls.length;
 hide();
 advance(70_000);
 await poller.tick();
 assert.equal(calls.length,count);
 assert.match(poller.display('CIFR',contract).stock,/^Last known/);
 close();
 assert.equal(poller.display('CIFR',contract).status,'Outside verified session');
});

test('missing responses and throttle preserve only last-known prices and honor Retry-After', async () => {
 const {poller,calls,advance,fail,omit} = harness();
 await poller.tick();
 await poller.tick();
 advance(30_000);
 omit();
 await poller.tick();
 assert.match(poller.display('CIFR',contract).option,/^Last known/);
 advance(30_000);
 fail(Object.assign(Error('throttled'),{status:429,retryAfterMs:90_000}));
 await poller.tick();
 assert.match(poller.display('CIFR',contract).status,/throttled/);
 const count=calls.length;
 advance(89_000);
 await poller.tick();
 assert.equal(calls.length,count);
 advance(1_000);
 fail(null);
 await poller.tick();
 assert.ok(calls.length>count);
});

test('slow equity refresh stays single-flight without blocking option updates', async () => {
 const {poller,calls,advance,defer} = harness();
 let complete;
 defer(new Promise(resolve=>{complete=resolve;}));
 const initial=poller.tick();
 await new Promise(resolve=>setImmediate(resolve));
 advance(30_000);
 await poller.tick();
 assert.equal(calls.filter(([,kind])=>kind==='equity').length,1);
 assert.match(poller.display('CIFR',contract).option,/^Live/);
 complete();
 await initial;
});

test('private request returns throttle guidance without exposing response data', async () => {
 const fetcher = async () => Response.json({error:'private details'}, {status:429,headers:{'Retry-After':'90'}});
 await assert.rejects(requestJSON('/private/test',{},1000,fetcher), error =>
  error.status===429 && error.retryAfterMs===90_000 && !error.message.includes('private details'));
});

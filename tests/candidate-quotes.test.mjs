import test from 'node:test';
import assert from 'node:assert/strict';
import {candidateQuotes} from '../candidate-quotes.js';
const now=Date.parse('2026-10-12T15:00:00Z');
const id='bbdbf613-f3e0-4f68-9cc7-fc090ca84e24';
const scanner=()=>({candidates:[{ticker:'SPY',score:72,options:[{contract_id:'SPY261012C00778000',strike:778,side:'call',expiry:'2026-10-12'}]}]});
const observation=()=>({instrument:{id,chain_symbol:'SPY',strike_price:'778.0000',type:'call',expiration_date:'2026-10-12',state:'active',tradability:'tradable',trade_value_multiplier:'100',sellout_datetime:'2026-10-12T19:45:00Z'},quote:{instrument_id:id,bid_price:'.80',ask_price:'.81',updated_at:'2026-10-12T14:59:59Z'},received_at:'2026-10-12T14:59:59.500Z'});
test('exact contract passes without changing scanner or source observation',()=>{
 const s=scanner(),o=observation(),before=JSON.stringify([s,o]);const r=candidateQuotes(s,[o],now)[0];assert.equal(r.status,'QUOTE_CHECK_PASSED');assert.equal(r.age_seconds,1);assert.equal(r.ranking_effect,'NONE');assert.equal(JSON.stringify([s,o]),before);
});
test('private Greeks are descriptive, range checked and never change eligibility',()=>{
 const o=observation();Object.assign(o.quote,{delta:'.40',gamma:'.03',theta:'-.02'});
 const r=candidateQuotes(scanner(),[o],now)[0];assert.equal(r.delta,.4);assert.equal(r.gamma,.03);assert.equal(r.theta,-.02);assert.equal(r.delta_check,'PREFERRED_RANGE');assert.equal(r.greek_calculation_time,null);assert.equal(r.eligibility_effect,'NONE');
 for(const [delta,expected] of [['.2','OUTSIDE_PREFERRED_RANGE'],['-.4','UNAVAILABLE'],[null,'UNAVAILABLE'],['NaN','UNAVAILABLE']]){o.quote.delta=delta;assert.equal(candidateQuotes(scanner(),[o],now)[0].delta_check,expected);}
 o.quote.delta='.4';assert.equal(candidateQuotes(scanner(),[o],now+61000)[0].delta_check,'QUOTE_RECHECK_REQUIRED');
 const conflict=structuredClone(o);conflict.quote.delta='.5';assert.ok(candidateQuotes(scanner(),[o,conflict],now)[0].reasons.includes('CONFLICTING_QUOTE_OBSERVATIONS'));
});
test('each identity field must match and duplicate mappings are ambiguous',()=>{
 for(const [field,value] of [['chain_symbol','QQQ'],['strike_price','779'],['type','put'],['expiration_date','2026-10-13']]){const o=observation();o.instrument[field]=value;assert.deepEqual(candidateQuotes(scanner(),[o],now)[0].reasons,['NO_CONTRACT_MATCH']);}
 const a=observation(),b=observation();b.instrument.id='11111111-1111-1111-1111-111111111111';assert.deepEqual(candidateQuotes(scanner(),[a,b],now)[0].reasons,['AMBIGUOUS_CONTRACT']);
});
test('stale, missing and future timestamps fail closed as time advances',()=>{
 assert.ok(candidateQuotes(scanner(),[observation()],now+61000)[0].reasons.includes('STALE_QUOTE'));
 for(const t of [null,'bad','2026-10-12T15:00:01Z']){const o=observation();o.quote.updated_at=t;assert.ok(candidateQuotes(scanner(),[o],now)[0].reasons.includes('INVALID_QUOTE_CLOCK'));}
});
test('missing, crossed, nonfinite and wide books cannot pass',()=>{
 for(const [bid,ask,reason] of [[null,'.81','INVALID_BOOK'],['.9','.8','INVALID_BOOK'],['Infinity','Infinity','INVALID_BOOK'],['.1','.2','WIDE_SPREAD'],['1','1.11','WIDE_SPREAD']]){const o=observation();Object.assign(o.quote,{bid_price:bid,ask_price:ask});assert.ok(candidateQuotes(scanner(),[o],now)[0].reasons.includes(reason));}
});
test('UUID mismatch, adjusted contracts and expired deadlines fail',()=>{
 const o=observation();o.quote.instrument_id='wrong';o.instrument.trade_value_multiplier='10';o.instrument.sellout_datetime='2026-10-12T14:00:00Z';
 const reasons=candidateQuotes(scanner(),[o],now)[0].reasons;for(const code of ['QUOTE_ID_MISMATCH','NONSTANDARD_OR_UNKNOWN_MULTIPLIER','DEADLINE_UNKNOWN_OR_PASSED'])assert.ok(reasons.includes(code));
});
test('latest collection supersedes older successful quote even when newest is invalid',()=>{
 const a=observation(),b=observation();b.received_at='2026-10-12T15:00:00Z';b.quote.bid_price=null;assert.ok(candidateQuotes(scanner(),[a,b],now)[0].reasons.includes('INVALID_BOOK'));
});

test('live ask limit is separate from quote checks and becomes unknown on failure',()=>{
 for(const [bid,ask,expected] of [['.08','.09','BELOW_FLOOR'],['.09','.10','WITHIN_LIMIT'],['.29','.30','WITHIN_LIMIT'],['.29','.31','ABOVE_LIMIT']]){const o=observation();o.quote.bid_price=bid;o.quote.ask_price=ask;const r=candidateQuotes(scanner(),[o],now)[0];assert.equal(r.status,'QUOTE_CHECK_PASSED');assert.equal(r.premium_status,expected);assert.equal(candidateQuotes(scanner(),[o],now+61000)[0].premium_status,'UNKNOWN');}
 const s=scanner();s.candidates[0].options[0].ask=.10;const r=candidateQuotes(s,[observation()],now)[0];assert.equal(r.premium_status,'ABOVE_LIMIT');
});

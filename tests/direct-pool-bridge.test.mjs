import test from 'node:test';
import assert from 'node:assert/strict';
import {directResolveRequest,directQuoteRequest,assembleDirectPoolPack} from '../direct-pool-bridge.js';
const at=Date.parse('2026-12-29T15:10:20Z'),now=at+3000,iso=n=>new Date(n).toISOString();
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
function fixture(){
 const options=[100,101].map(strike=>({contract_id:'EXMP261229C'+String(strike*1000).padStart(8,'0'),expiry:'2026-12-29',side:'call',strike}));
 const pin={at,deadline:at+120000,symbol:'EXMP',options,manifest:{format:'isolated-pool-request-v1',source:'isolated_test',scan_id:'test-999',generated_at:iso(at-1000),requested_at:iso(at),candidates:[{ticker:'EXMP',options:structuredClone(options)}]}};
 pin.manifest.scan_revision='sha256:'+'a'.repeat(64);
 pin.batch={environment:'isolated_test',market_session:'OPEN',scan_id:pin.manifest.scan_id,generated_at:pin.manifest.generated_at,scan_revision:pin.manifest.scan_revision,session_close_at:iso(at+3600000)};
 pin.stock={scan_id:pin.batch.scan_id,generated_at:pin.batch.generated_at,market_session:'OPEN'};
 const resolution={ok:true,source:'Robinhood MCP metadata',resolved_at:iso(at+1000),results:options.map((o,i)=>({contract:{ticker:'EXMP',expiry:o.expiry,side:o.side,strike:o.strike},status:'EXACT_METADATA_MATCH',instrument:{id:ids[i],chain_symbol:'EXMP',expiration_date:o.expiry,type:o.side,strike_price:o.strike,state:'active',tradability:'tradable',trade_value_multiplier:100,sellout_datetime:iso(at+600000)}}))};
 const quotes={ok:true,source:'Robinhood MCP',received_at:iso(at+2000),missing:[],observations:ids.map((id,i)=>({quote:{instrument_id:id,bid_price:.18+i*.1,ask_price:.20+i*.1,bid_size:10,ask_size:5,delta:.42,theta:-.03,volume:50,updated_at:iso(at+1500)}}))};
 return {pin,resolution,quotes};
}
test('complete direct response retains exact clocks and only quote observations',()=>{
 const {pin,resolution,quotes}=fixture();
 quotes.accounts=[{private:'never copied'}];quotes.observations[0].quote.secret='never copied';
 assert.equal(directResolveRequest(pin,now).contracts.length,2);
 assert.deepEqual(directQuoteRequest(pin,resolution,now),{kind:'option',instrument_ids:ids});
 const p=assembleDirectPoolPack(pin,resolution,quotes,now);
 assert.equal(p.observations.length,2);assert.equal(p.retrieved_at,quotes.received_at);
 assert.equal(p.observations[0].received_at,quotes.received_at);
 assert.equal(p.observations[0].quote.updated_at,quotes.observations[0].quote.updated_at);
 assert.equal(p.observations[0].scan_id,'test-999');assert.equal(p.observations[0].quote.secret,undefined);
 assert.deepEqual(p.accounts,[]);assert.deepEqual(p.bars,[]);
});
for(const [name,mutate] of [
 ['missing resolution',f=>f.resolution.results.pop()],
 ['missing quote',f=>f.quotes.observations.pop()],
 ['missing marker',f=>f.quotes.missing.push(ids[1])],
 ['duplicate resolution',f=>f.resolution.results[1].instrument.id=ids[0]],
 ['duplicate quote',f=>f.quotes.observations[1].quote.instrument_id=ids[0]],
 ['different strike',f=>f.resolution.results[1].instrument.strike_price=102],
 ['incorrect OCC',f=>{f.pin.options[0].contract_id='WRONG';f.pin.manifest.candidates[0].options[0].contract_id='WRONG'}],
 ['stale pin',f=>f.pin.deadline=at],
 ['late resolution',f=>f.resolution.resolved_at=iso(now+1)],
 ['quote before resolve',f=>f.quotes.received_at=iso(at)],
 ['updated after receipt',f=>f.quotes.observations[0].quote.updated_at=iso(now)],
 ['stale provider clock',f=>f.quotes.observations[0].quote.updated_at=iso(now-60001)],
 ['wrong signed delta',f=>f.quotes.observations[0].quote.delta=-.4],
 ['crossed book',f=>f.quotes.observations[0].quote.bid_price=2],
 ['no bid size',f=>f.quotes.observations[0].quote.bid_size=0],
 ['no theta',f=>delete f.quotes.observations[0].quote.theta],
 ['invalid multiplier',f=>f.resolution.results[0].instrument.trade_value_multiplier=50],
 ['expired sellout',f=>f.resolution.results[0].instrument.sellout_datetime=iso(at)],
 ['closed stock session',f=>f.pin.stock.market_session='CLOSED'],
 ['wrong scan revision',f=>f.pin.batch.scan_revision='sha256:'+'b'.repeat(64)],
 ['wrong source',f=>f.quotes.source='unverified']
]){
 test('rejects '+name,()=>{const f=fixture();mutate(f);assert.throws(()=>assembleDirectPoolPack(f.pin,f.resolution,f.quotes,now));});
}
test('older than 60 seconds at display is rejected',()=>{const f=fixture();assert.throws(()=>assembleDirectPoolPack(f.pin,f.resolution,f.quotes,at+62000));});

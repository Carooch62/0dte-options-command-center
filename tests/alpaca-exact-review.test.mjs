import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {projectCandidates} from '../private-candidates.js';
import {mountOnDemandQuotePanel} from '../alpaca-quote-panel.js';

// Exercise the real test-route adapter, stock projection and panel without any provider I/O.
const start=Date.parse('2026-12-17T18:20:00Z'), at=ms=>new Date(start+ms).toISOString();
const raw={scan_id:'test-42',generated_at:at(5000),market_session:'OPEN',
 candidates:[{ticker:'FIX',setup_qualified:true,direction:'UP',execution_state:'TRIGGERED',
  bar_end:at(0),bar_complete:true,price:100,chain_status:'NOT_SCANNED',chain_attempted:false,options:[]}]};
const stock=JSON.parse(execFileSync('python3',['-c',
 'import sys,json,isolated_option_route as r; print(json.dumps(r.defer_market(json.load(sys.stdin),[])))'],
 {cwd:fileURLToPath(new URL('..',import.meta.url)),input:JSON.stringify(raw),encoding:'utf8'}));
const batch=projectCandidates(stock,{environment:'isolated_test',includeStopReasons:true});
const revision='sha256:'+'a'.repeat(64), expiry='2026-12-18';
const packet={format:'isolated-quote-packet-v1',revision,batch,health:{scan_id:raw.scan_id,
 generated_at:raw.generated_at,market_session:'OPEN',session_open_at:'2026-12-17T14:30:00Z',session_close_at:'2026-12-17T21:00:00Z'}};
const discovery={format:'alpaca-discovery-only-v1',source:'alpaca_indicative',research_only:true,
 quote_verification:'robinhood_on_demand_required',complete:true,
 contracts:[101,102].map(strike=>({occ_symbol:'FIX261218C00'+strike+'000',ticker:'FIX',expiry,side:'call',strike})),
 scan:{scan_id:raw.scan_id,generated_at:raw.generated_at,revision,source_commit:'b'.repeat(40),
  bar_end:at(0),ticker:'FIX',mode:'week',discovered_at:at(7000)}};
function observation(strike,receipt=12000){
 const id='22222222-2222-4222-8222-222222222'+strike;
 return {scan_id:raw.scan_id,received_at:at(receipt),instrument:{id,chain_symbol:'FIX',expiration_date:expiry,
  type:'call',strike_price:String(strike),state:'active',tradability:'tradable',trade_value_multiplier:100,
  sellout_datetime:'2026-12-18T20:45:00Z'},quote:{instrument_id:id,updated_at:at(receipt-500),
  bid_price:.24,ask_price:.26,bid_size:4,ask_size:6,delta:.4,theta:-.05,volume:25}};
}
const pack=(...observations)=>({format:'robinhood-research-v1',coverage_mode:'observations_only',
 accounts:[],bars:[],retrieved_at:at(13000),observations});
async function panel(publication=packet,tabStorage){
 const nodes=new Map(),calls=[],downloads=[];
 const make=()=>({value:'',textContent:'',replaceChildren(...x){this.value=x[0]?.value||'';}});
 const get=k=>{if(!nodes.has(k))nodes.set(k,make());return nodes.get(k);};
 let clock=10000,tick;
 mountOnDemandQuotePanel({getElementById:get,createElement:make},{
  hostname:'0dte-options-command-center-test.h69htk56cq.workers.dev',
  tabStorage,now:()=>start+clock,setInterval:f=>{tick=f;},download:f=>downloads.push(f),
  fetch:async(url,opts)=>{assert.equal(opts.body,undefined);calls.push(url);
   if(typeof publication==='function')return publication(url);
   return Response.json(url.endsWith('isolated-quote-packet.json')?publication:stock);}});
 await get('load').onclick();
 for(const [k,v] of Object.entries({symbol:'FIX',expiry:'week',min:'.10',max:'1.00'}))get('manual-'+k).value=v;
 const upload=async(id,data)=>{get(id).files=[{size:100,text:async()=>JSON.stringify(data)}];await get(id).onchange();};
 return {get,calls,downloads,upload,advance:(ms,render=true)=>{clock=ms;if(render)tick();},
  discover:()=>upload('alpaca-discovery-file',discovery),
  request:()=>get('alpaca-download').onclick(),
  quote:(...obs)=>upload('manual-fallback-file',pack(...obs)),
  message:()=>get('manual-fallback-result').textContent};
}
test('a sibling listed by Alpaca cannot satisfy the downloaded request',async()=>{
 const p=await panel();await p.discover();p.request();p.advance(14000);
 assert.equal(p.downloads[0].candidates[0].options[0].contract_id,discovery.contracts[0].occ_symbol);
 await p.quote(observation(102));
 assert.doesNotMatch(p.message(),/matched the ask range/);
 await p.quote(observation(101),observation(102));
 assert.doesNotMatch(p.message(),/matched the ask range/);
 await p.quote(observation(101));
 assert.match(p.message(),/1 matched the ask range/);
 assert.equal(p.calls.length,2);
});
test('a deferred scan requires discovery, a request, and a subsequent receipt',async()=>{
 const p=await panel();p.advance(14000);
 await p.quote(observation(101));
 assert.doesNotMatch(p.message(),/matched the ask range/);
 await p.discover();
 assert.equal(p.get('manual-fallback-file').disabled,true);
 await p.quote(observation(101));
 assert.doesNotMatch(p.message(),/matched the ask range/);
 p.request();await p.quote(observation(101));
 assert.doesNotMatch(p.message(),/matched the ask range/);
});
test('selection changes invalidate evidence, including pending file reads',async()=>{
 const p=await panel();await p.discover();p.request();p.advance(14000);
 await p.quote(observation(101));assert.match(p.message(),/1 matched/);
 const input=p.get('manual-fallback-file'),select=p.get('alpaca-exact');
 let resolve;input.files=[{size:100,text:()=>new Promise(r=>{resolve=r;})}];
 const pending=input.onchange();
 select.value=discovery.contracts[1].occ_symbol;select.onchange();
 resolve(JSON.stringify(pack(observation(101))));await pending;
 select.value=discovery.contracts[0].occ_symbol;select.onchange();
 assert.equal(input.disabled,true);
 assert.doesNotMatch(p.message(),/matched the ask range/);
 assert.equal(p.calls.length,2);
});
test('repeating a lookup clears the earlier quote and starts a new receipt window',async()=>{
 const p=await panel();await p.discover();p.request();p.advance(14000);
 await p.quote(observation(101));assert.match(p.message(),/1 matched/);
 p.request();assert.doesNotMatch(p.message(),/matched the ask range/);
 await p.quote(observation(101));assert.match(p.message(),/Fetch a new quote/);
 await p.discover();assert.equal(p.get('manual-fallback-file').disabled,true);
 await p.get('load').onclick();
 assert.equal(p.get('alpaca-download').disabled,true);
 assert.doesNotMatch(p.message(),/matched the ask range/);
});
test('an impossible future receipt cannot become valid on a later clock tick',async()=>{
 const p=await panel();await p.discover();p.request();
 await p.quote(observation(101));assert.match(p.message(),/Fetch a new quote/);
 p.advance(14000);assert.match(p.message(),/Fetch a new quote/);
 await p.quote(observation(101));assert.match(p.message(),/1 matched/);
});
test('provider time and stock cutoff still expire independently of request and receipt',async()=>{
 const p=await panel();await p.discover();p.request();p.advance(14000);
 await p.quote(observation(101));assert.match(p.message(),/1 matched/);
 p.advance(71501);assert.match(p.message(),/more than 60 seconds old/);
 p.advance(480001);
 assert.equal(p.get('alpaca-download').disabled,true);
 assert.equal(p.get('manual-fallback-file').disabled,true);
 assert.doesNotMatch(p.message(),/matched the ask range/);
 assert.equal(p.calls.length,2);
});

test('only explicit, qualified isolated deferrals carry a display clock',()=>{
 const opts={environment:'isolated_test',includeStopReasons:true};
 assert.equal(batch.trigger_stops.rows[0].discovery_bar_end,at(0));
 assert.equal(projectCandidates(stock,{includeStopReasons:true}).trigger_stops,undefined);
 for(const change of [{setup_qualified:false},{bar_complete:false},{chain_attempted:true},
  {chain_stop_reason:undefined},{option_route:undefined},{options:[{}]}]){
  const altered={...stock,candidates:[{...stock.candidates[0],...change}]};
  assert.equal(projectCandidates(altered,opts).trigger_stops.rows[0].discovery_bar_end,undefined);
 }
});
test('the stock clock appears before discovery and survives a new request without restarting',async()=>{
 const p=await panel();p.get('manual-symbol').onchange();
 const clock=()=>p.get('discovery-clock').textContent;
 assert.match(clock(),/FIX stock window 7:50/);
 assert.equal(p.get('manual-fallback-file').disabled,true);
 assert.equal(p.calls.length,1);
 await p.discover();p.advance(60000);p.request();
 assert.match(clock(),/7:00/);
 assert.equal(p.get('manual-fallback-file').disabled,false);
 p.advance(180000);p.request();assert.match(clock(),/5:00/);
 p.advance(480001);assert.match(clock(),/Stock window closed/);
 for(const id of ['alpaca-download','manual-fallback-file','alpaca-discovery-file'])assert.equal(p.get(id).disabled,true);
 assert.equal(p.calls.length,2);
});
test('a late identity cannot open the expired bar while the scan itself is still fresh',async()=>{
 const p=await panel();p.advance(480001);
 assert.equal(p.get('alpaca-discovery-file').disabled,true);
 await p.discover();
 assert.equal(p.get('alpaca-download').disabled,true);
 assert.equal(p.downloads.length,0);
 assert.match(p.get('discovery-clock').textContent,/Stock window closed/);
});

test('a reload rejects an older public scan or a conflicting ID at the same time',async()=>{
 const values=new Map();
 const tab={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
 const first=await panel(packet,tab);
 assert.match(first.get('scan-status').textContent,/test-42/);
 await first.discover();first.request();
 const change=(scan_id,generated_at)=>({...packet,
  health:{...packet.health,scan_id,generated_at},batch:{...packet.batch,scan_id,generated_at}});
 for(const other of [change('test-40',at(1000)),change('test-41',at(5000))]){
  const reload=await panel(other,tab);
  assert.doesNotMatch(reload.get('scan-status').textContent,/Scan test-/);
  assert.equal(reload.get('alpaca-discovery-file').disabled,true);
  assert.equal(reload.get('manual-fallback-file').disabled,true);
  assert.equal(reload.calls.length,2);
 }
 assert.equal(values.size,1);
 assert.deepEqual(JSON.parse([...values.values()][0]),{scan_id:raw.scan_id,generated_at:raw.generated_at});
 const next=await panel(change('test-43',at(7000)),tab);
 assert.match(next.get('scan-status').textContent,/test-43/);
 assert.equal(next.calls.length,1);
});

test('an invalid or unavailable tab marker never authenticates or prevents a fresh publication',async()=>{
 for(const tab of [
  {getItem(){throw Error('disabled');},setItem(){throw Error('disabled');}},
  {getItem:()=>'{',setItem(){}},
  {getItem:()=>JSON.stringify({scan_id:'test-future',generated_at:at(100000)}),setItem(){}}
 ]){
  const p=await panel(packet,tab);
  assert.match(p.get('scan-status').textContent,/Scan test-42/);
  assert.equal(p.calls.length,1);
 }
});

test('expired file selections are cleared before reading or fetching a snapshot',async()=>{
 for(const id of ['alpaca-discovery-file','manual-fallback-file']){
  const p=await panel();
  if(id==='manual-fallback-file'){await p.discover();p.request();}
  const before=p.calls.length,input=p.get(id);
  let reads=0;
  input.files=[{size:100,text:async()=>{reads++;return JSON.stringify(discovery);}}];
  input.value='late.json';
  p.advance(480001,false); // File picker suspended the one-second UI timer.
  await input.onchange();
  assert.equal(reads,0,id);
  assert.equal(input.value,'');
  assert.equal(p.calls.length,before);
  assert.match(p.message(),/Stock window closed/);
  assert.equal(p.get('alpaca-download').disabled,true);
 }
});
test('expiry during the identity file read prevents a subsequent snapshot fetch',async()=>{
 const p=await panel(),input=p.get('alpaca-discovery-file');
 input.files=[{size:100,text:async()=>{p.advance(480001);return JSON.stringify(discovery);}}];
 await input.onchange();
 assert.equal(p.calls.length,1);
 assert.match(p.message(),/Stock window closed/);
 assert.equal(p.get('alpaca-download').disabled,true);
});
test('a ticker change during a read cancels the old lookup before fetching',async()=>{
 const p=await panel(),input=p.get('alpaca-discovery-file');
 input.files=[{size:100,text:async()=>{
  p.get('manual-symbol').value='OTHER';
  p.get('manual-symbol').onchange();
  return JSON.stringify(discovery);
 }}];
 await input.onchange();
 assert.equal(p.calls.length,1);
 assert.equal(p.get('alpaca-download').disabled,true);
 assert.doesNotMatch(p.message(),/Stock window closed/);
});

test('a quote read crossing the stock deadline clears its pending request',async()=>{
 const p=await panel();await p.discover();p.request();
 const input=p.get('manual-fallback-file');
 input.files=[{size:100,text:async()=>{p.advance(480001,false);return JSON.stringify(pack(observation(101)));}}];
 await input.onchange();
 assert.equal(p.calls.length,2);
 assert.match(p.message(),/Stock window closed/);
 assert.equal(input.disabled,true);
 assert.equal(p.get('alpaca-download').disabled,true);
 assert.equal(p.get('alpaca-exact').value,'');
});

const timing=p=>p.get('transfer-timing').textContent;
test('only an explicit stale response advises waiting for a new scan',async()=>{
 const p=await panel(()=>Response.json({code:'STALE',error:'ignored'},{status:503}));
 assert.match(p.get('scan-status').textContent,/scan is stale/);
 assert.match(timing(p),/reported a stale scan/);
 assert.doesNotMatch(timing(p),/ignored|file received/);
 assert.equal(p.get('alpaca-discovery-file').disabled,true);
 assert.equal(p.calls.length,2);
 let count=0;
 const q=await panel(()=>++count===1?Response.json({code:'STALE'},{status:503}):new Response('bad',{status:503}));
 assert.doesNotMatch(q.get('scan-status').textContent,/stale/);
 assert.match(timing(q),/unavailable/);
});
test('picker delay, read, stock fetch and quote review are distinct with no private content',async()=>{
 const p=await panel(),input=p.get('alpaca-discovery-file');
 input.onclick();
 p.advance(11000);
 input.files=[{name:'sensitive-name',size:100,text:async()=>{p.advance(11125);return JSON.stringify(discovery);}}];
 await input.onchange();
 p.request();
 p.advance(14000);
 p.get('manual-fallback-file').onclick();
 await p.quote(observation(101));
 const events=timing(p);
 assert.match(events,/18:20:10.000Z.*selection requested[\s\S]+file received \(\+1000 ms\)/);
 assert.match(events,/read complete \(\+125 ms\)[\s\S]+snapshot requested[\s\S]+snapshot received[\s\S]+Identities displayed/);
 assert.match(events,/Exact request pinned[\s\S]+Quote · read complete[\s\S]+Using pinned stock[\s\S]+review finished/);
 assert.doesNotMatch(events,/sensitive-name|FIX|test-42|2026-12-18|22222222|0\.26/);
 assert.equal(p.calls.length,2);
 assert.match(p.message(),/1 matched/);
});
test('a picker returning after expiry shows the wait, without a file read or lookup',async()=>{
 const p=await panel();
 p.get('alpaca-discovery-file').onclick();
 p.advance(1061000,false);
 await p.discover();
 assert.match(timing(p),/file received \(\+1051000 ms\)[\s\S]+transfer discarded/);
 assert.doesNotMatch(timing(p),/reading file|snapshot requested/);
 assert.equal(p.calls.length,1);
});
test('cancel and reset keep timing bounded to the current scan',async()=>{
 const p=await panel();
 const input=p.get('alpaca-discovery-file');
 for(let i=0;i<20;i++){input.onclick();input.oncancel();}
 assert.equal(timing(p).split('\n').length,24);
 assert.match(timing(p),/canceled/);
 await p.get('load').onclick();
 assert.doesNotMatch(timing(p),/selection/);
 assert.equal(timing(p).split('\n').length,2);
});
test('a superseded read cannot append events to a new scan',async()=>{
 const p=await panel(),input=p.get('alpaca-discovery-file');
 let resolve;
 input.files=[{size:100,text:()=>new Promise(r=>{resolve=r;})}];
 const read=input.onchange();
 assert.match(timing(p),/reading file/);
 await p.get('load').onclick();
 const after=timing(p);
 resolve(JSON.stringify(discovery));await read;
 assert.equal(timing(p),after);
});

test('strict review keeps the initial volume, spread and ask failures when a quote expires',async()=>{
 const p=await panel();await p.discover();p.request();p.advance(14000);
 const obs=observation(101);
 Object.assign(obs.quote,{volume:0,bid_price:.15,ask_price:1.65});
 await p.quote(obs);
 assert.match(p.message(),/0 of 1 imported quotes passed/);
 assert.match(p.message(),/volume below 20/i);
 assert.match(p.message(),/bid.ask spread exceeds/i);
 assert.match(p.message(),/ask above the selected maximum/i);
 const history=timing(p);
 assert.match(history,/review finished · strict · volume below 20/i);
 assert.doesNotMatch(history,/technical only|FIX|1\.65|test-42|22222222/i);
 p.advance(74000);
 assert.match(p.message(),/more than 60 seconds old/);
 assert.equal(timing(p),history);
 assert.equal(p.calls.length,2);
});
test('strict review separates a range miss from a quote rejection and protects mismatches',async()=>{
 const p=await panel();await p.discover();p.request();p.advance(14000);
 const obs=observation(101);
 Object.assign(obs.quote,{volume:20,bid_price:1.05,ask_price:1.10});
 await p.quote(obs);
 assert.match(p.message(),/1 of 1 imported quotes passed.*0 matched the ask range/);
 assert.match(p.message(),/ask above the selected maximum/i);
 assert.doesNotMatch(p.message(),/volume below|spread exceeds/i);
 p.get('manual-max').value='1.10';p.advance(15000);
 assert.match(p.message(),/1 matched the ask range/);
 assert.doesNotMatch(p.message(),/ask above/i);
 const sibling=observation(102);sibling.quote.volume=0;
 await p.quote(sibling);
 assert.match(p.message(),/does not match/);
 assert.doesNotMatch(p.message(),/volume below|spread exceeds/i);
 assert.equal(p.calls.length,2);
});

test('a qualifying neighbor cannot unlock either file picker for the selected ticker',async()=>{
 const original=packet.batch.trigger_stops.rows[0];
 for(const rows of [[original],[original,{...original,ticker:'OTHER',passed:false}],
   [original,{...original,ticker:'OTHER',screened:1}],[original,{...original,ticker:'OTHER',published:1}],
   [original,{...original,ticker:'OTHER'},{...original,ticker:'OTHER'}]]){
  const p=await panel({...packet,batch:{...batch,trigger_stops:{...batch.trigger_stops,rows}}});
  p.get('manual-symbol').value='OTHER';p.get('manual-symbol').onchange();
  for(const id of ['alpaca-discovery-file','manual-fallback-file']){
   const input=p.get(id);
   assert.equal(input.disabled,true);
   let reads=0;
   input.files=[{size:1,text:async()=>{reads++;return '{}';}}];
   await input.onchange();
   assert.equal(reads,0);
  }
  assert.equal(p.calls.length,1);
 }
});

test('a picker cannot carry a file into a new selection or a reloaded scan',async()=>{
 for(const change of ['ticker','reload','purpose','expiry','request']){
  const p=await panel();
  if(change==='request'){await p.discover();p.request();}
  const input=p.get(change==='request'?'manual-fallback-file':'alpaca-discovery-file');
  input.onclick();
  if(change==='reload')await p.get('load').onclick();
  else if(change==='request'){p.advance(11000);p.request();}
  else{
   const node=p.get(({ticker:'manual-symbol',purpose:'qa-purpose',expiry:'manual-expiry'})[change]);
   const prior=node.value;
   node.value=({ticker:'OTHER',purpose:'technical_transfer_only',expiry:'today'})[change];node.onchange();
   node.value=prior;node.onchange();
  }
  const count=p.calls.length;
  let reads=0;
  input.files=[{size:100,text:async()=>{reads++;return JSON.stringify(discovery);}}];
  await input.onchange();
  assert.equal(reads,0,change);
  assert.equal(p.calls.length,count);
  assert.doesNotMatch(timing(p),/FIX|261218|test-42/);
 }
});

test('a suspended picker click checks expiry immediately and never starts late',async()=>{
 const p=await panel();
 p.advance(480001,false);
 let stopped=false;
 p.get('alpaca-discovery-file').onclick({preventDefault(){stopped=true;}});
 assert.equal(stopped,true);
 assert.equal(p.get('alpaca-discovery-file').disabled,true);
 assert.doesNotMatch(timing(p),/file selection requested/);
});

test('a prepared, canceled and reopened picker still accepts one timely exact receipt',async()=>{
 const p=await panel(),identities=p.get('alpaca-discovery-file'),quote=p.get('manual-fallback-file');
 p.get('manual-symbol').onchange();
 identities.onclick();identities.oncancel();identities.onclick();
 await p.discover();
 assert.equal(quote.disabled,true);
 let reads=0;
 quote.files=[{size:1,text:async()=>{reads++;return '{}';}}];
 await quote.onchange();
 assert.equal(reads,0);
 p.request();quote.onclick();p.advance(14000);
 await p.quote(observation(101));
 assert.match(p.message(),/1 matched/);
 assert.equal(p.calls.length,2);
});

test('the strict shortcut uses a current ticker without a lookup and disappears on expiry',async()=>{
 const p=await panel(),box=p.get('trigger-shortcuts');
 let buttons;
 box.replaceChildren=(...nodes)=>{buttons=nodes;};
 p.get('manual-symbol').value='';
 p.get('qa-purpose').value='technical_transfer_only';p.get('qa-purpose').onchange();
 assert.equal(box.hidden,true);
 p.get('qa-purpose').value='strict';p.get('qa-purpose').onchange();
 assert.equal(buttons.length,1);
 assert.equal(buttons[0].textContent,'Use FIX');
 buttons[0].onclick();
 assert.equal(p.get('manual-symbol').value,'FIX');
 assert.equal(p.get('alpaca-discovery-file').disabled,false);
 assert.equal(p.get('manual-fallback-file').disabled,true);
 assert.equal(p.calls.length,1);
 assert.equal(p.downloads.length,0);
 p.advance(480001);
 assert.equal(box.hidden,true);
 assert.equal(buttons.length,0);
});

test('a matched ask still flags a delta miss and preserves the first review without quote values',async()=>{
 const p=await panel();await p.discover();p.request();p.advance(14000);
 const obs=observation(101);obs.quote.delta=.2187;
 await p.quote(obs);
 assert.match(p.message(),/1 of 1 imported quotes passed.*1 matched the ask range/);
 assert.match(p.message(),/absolute delta outside 0\.30–0\.50/);
 const first=timing(p);
 assert.match(first,/strict · absolute delta outside 0\.30–0\.50/);
 assert.doesNotMatch(first,/2187|FIX|22222222|0\.26/);
 p.advance(74000);
 assert.match(p.message(),/more than 60 seconds old/);
 assert.equal(timing(p),first);
 assert.equal(p.calls.length,2);
});
test('delta feedback respects inclusive limits, independent ask misses and invalid signs',async()=>{
 const p=await panel();await p.discover();p.request();p.advance(14000);
 const obs=observation(101);
 for(const delta of [.30,.50]){
  obs.quote.delta=delta;await p.quote(obs);
  assert.match(p.message(),/1 matched the ask range/);
  assert.doesNotMatch(p.message(),/delta outside/);
 }
 obs.quote.delta=-.4;await p.quote(obs);
 assert.match(p.message(),/0 of 1 imported quotes passed.*delta unavailable/);
 assert.doesNotMatch(p.message(),/delta outside/);
 Object.assign(obs.quote,{bid_price:1.05,ask_price:1.10,delta:.51});
 await p.quote(obs);
 assert.match(p.message(),/0 matched the ask range/);
 assert.match(p.message(),/absolute delta outside 0\.30–0\.50/);
 assert.match(p.message(),/ask above the selected maximum/);
 const sibling=observation(102);sibling.quote.delta=.22;
 await p.quote(sibling);
 assert.match(p.message(),/does not match/);
 assert.doesNotMatch(p.message(),/delta outside/);
 assert.equal(p.calls.length,2);
});

import {freezeSuggestion,matchCheckpoints} from '../scripts/suggestion-capture.mjs';
const full={...discovery,identified:2};
const eligible={...stock,candidates:stock.candidates.map(row=>({...row,qualification_reasons:[],
 qualification_checks:{current_session_data:true,direction_confirmed:true,catalyst_confirmed:true,momentum_confirmed:true}}))};
async function poolPanel(list=full,snapshot=eligible){
 const p=await panel(url=>Response.json(url.endsWith('isolated-quote-packet.json')?packet:snapshot));
 p.get('pool-pin').dataset={build:'c'.repeat(40)};
 p.get('manual-max').value='.30';
 await p.upload('alpaca-discovery-file',list);
 p.get('pool-pin').onclick();
 p.advance(14000);
 return p;
}
test('complete strict display freezes exactly the rendered stock leader and the three original windows',async()=>{
 const p=await poolPanel();
 assert.equal(p.downloads[0]?.candidates[0].options.length,2);
 const one=observation(101),two=observation(102);one.quote.delta=.33;
 await p.upload('pool-file',pack(one,two));
 const label=p.get('pool-result').textContent;
 assert.match(label,/rank 1.*FIX.*102 call.*ask \$0.26.*\+15/);
 assert.equal(p.get('pool-export').disabled,false);
 p.advance(26000);p.get('pool-export').onclick();
 const entry=p.downloads[1];
 assert.equal(entry.display.pool_size,2);
 assert.equal(entry.display.build_sha,'c'.repeat(40));
 assert.equal(entry.display.scan_revision,revision);
 assert.equal(entry.display.rendered_at,at(14000));
 assert.equal(entry.display.filters.ask_max,.30);
 assert.equal(entry.display.contract.strike,102);
 assert.equal(entry.quote.received_at,two.received_at);
 assert.equal(entry.quote.observed_at,two.quote.updated_at);
 assert.equal(JSON.stringify(entry).includes(two.instrument.id),false);
 const frozen=freezeSuggestion(entry,start+26000,pack(one,two));
 assert.equal(frozen.entry_quote.ask,.26);
 const exits=[5,10,15].map(m=>observation(102,14500+m*60000));
 for(const o of exits)o.quote.bid_price=.21;
 const later={...pack(...exits),retrieved_at:at(920000)};
 const result=matchCheckpoints(frozen,later,start+930000);
 assert.deepEqual(Object.keys(result.markouts),['5','10','15']);
 assert.equal(result.markouts['10'].bid,.21);
 p.advance(71501);p.get('pool-export').onclick();
 assert.equal(p.downloads.length,2);
 assert.equal(p.calls.length,2);
});
test('one quote only ranks a genuine one-identity set and never upgrades the sample picker',async()=>{
 const p=await poolPanel({...full,identified:1,contracts:full.contracts.slice(0,1)});
 await p.upload('pool-file',pack(observation(101)));
 assert.equal(p.get('pool-export').disabled,false);
 p.request();assert.equal(p.get('pool-export').disabled,true);
 p.advance(16000);await p.quote(observation(101,15000));
 assert.equal(p.get('pool-export').disabled,true);
 assert.match(p.message(),/sample/);
});
test('incomplete, ambiguous, stale, wrong-clock and out-of-range pools cannot export',async()=>{
 for(const change of [a=>a.pop(),a=>a.push(a[0]),a=>a[0].quote.updated_at=at(100000),
  a=>a[0].received_at=at(14001),a=>a[0]=observation(101,9000),
  a=>a[1].quote.bid_size=0,a=>a.forEach(o=>o.quote.delta=.51),
  a=>a.forEach(o=>Object.assign(o.quote,{bid_price:.32,ask_price:.33})),
  a=>a[0].instrument.trade_value_multiplier=10]){
  const p=await poolPanel(),rows=[observation(101),observation(102)];
  change(rows);await p.upload('pool-file',pack(...rows));
  assert.equal(p.get('pool-export').disabled,true);
  p.get('pool-export').onclick();assert.equal(p.downloads.length,1);
 }
 const p=await poolPanel();p.advance(72000);
 await p.upload('pool-file',pack(observation(101),observation(102)));
 assert.equal(p.get('pool-export').disabled,true);
});
test('requires confirmed stock checks, full discovery, strict purpose and immutable build',async()=>{
 for(const p of [await poolPanel({...full,complete:false}),await poolPanel(discovery),await poolPanel(full,stock)]){
  assert.equal(p.downloads.length,0);assert.equal(p.get('pool-file').disabled,true);
 }
 const p=await poolPanel();p.get('qa-purpose').value='technical_transfer_only';
 p.get('pool-pin').onclick();assert.equal(p.downloads.length,1);
 p.get('qa-purpose').value='strict';p.get('pool-pin').dataset.build='invalid';
 p.get('pool-pin').onclick();assert.equal(p.downloads.length,1);
});
test('changing filters or starting over invalidates the displayed rank and pending reads',async()=>{
 const p=await poolPanel(),data=pack(observation(101),observation(102));
 await p.upload('pool-file',data);
 p.get('manual-max').value='.29';p.get('pool-export').onclick();
 assert.equal(p.downloads.length,1);
 const q=await poolPanel(),input=q.get('pool-file');let finish;
 input.files=[{size:10,text:()=>new Promise(r=>{finish=r;})}];
 const pending=input.onchange();q.get('pool-pin').onclick();
 finish(JSON.stringify(data));await pending;
 assert.equal(q.get('pool-export').disabled,true);
});

import {poolHistory} from '../scripts/pool-checkpoints.mjs';
test('raw private quote-only file retains the exact first eligible bid without broker identifiers',async()=>{
 const p=await poolPanel();
 await p.upload('pool-file',pack(observation(101),observation(102)));
 p.get('pool-export').onclick();
 const frozen=freezeSuggestion(p.downloads[1],start+16000,pack(observation(101),observation(102)));
 const earlier=observation(101,314499),exact=observation(101,315000),other=observation(102,315600);
 const later=observation(101,315800);later.quote.bid_price=.25;
 const missing=observation(101,615000);missing.quote.bid_size=0;
 const unrelated=observation(101,915000);unrelated.scan_id='test-999';
 const quotes={...pack(earlier,other,later,exact,missing,unrelated),retrieved_at:at(920000)};
 const history=poolHistory(frozen,quotes);
 assert.equal(JSON.stringify(history).includes(exact.instrument.id),false);
 const m=matchCheckpoints(frozen,quotes,start+1000000);
 assert.deepEqual(Object.keys(m.markouts),['5']);
 assert.equal(m.markouts['5'].bid,.24);
 assert.throws(()=>poolHistory(frozen,{...quotes,accounts:[{}]}));
 later.instrument.id=later.quote.instrument_id=other.instrument.id;
 assert.throws(()=>poolHistory(frozen,quotes),/Conflicting/);
});

test('a consistent but different broker ID at every exit cannot replace the entry',async()=>{
 const p=await poolPanel(),original=pack(observation(101),observation(102));
 await p.upload('pool-file',original);
 p.get('pool-export').onclick();
 const frozen=freezeSuggestion(p.downloads[1],start+16000,original);
 const exits=[5,10,15].map(n=>observation(101,15000+n*60000));
 const otherId='bbbbbbbb-2222-4222-8222-222222222222';
 for(const exit of exits)exit.instrument.id=exit.quote.instrument_id=otherId;
 const packLater={...pack(...exits),retrieved_at:at(920000)};
 assert.throws(()=>poolHistory(frozen,packLater),/Conflicting/);
 assert.throws(()=>matchCheckpoints(frozen,packLater,start+1000000),/Conflicting/);
 assert.throws(()=>matchCheckpoints(frozen,[],start+1000000));
 assert.ok(!JSON.stringify(frozen).includes(original.observations[0].instrument.id));
});
test('the original observed winner, scan, clocks and book are required before freezing a pool',async()=>{
 const p=await poolPanel(),original=pack(observation(101),observation(102));
 await p.upload('pool-file',original);
 p.get('pool-export').onclick();
 const handoff=p.downloads[1];
 for(const change of [x=>x.quote.ask_price=.27,x=>x.received_at=at(12001),
    x=>x.scan_id='test-other',x=>x.quote.bid_size=1,x=>x.instrument.sellout_datetime=at(50000)]){
  const raw=structuredClone(original);change(raw.observations[0]);
  assert.throws(()=>freezeSuggestion(handoff,start+16000,raw));
 }
 assert.throws(()=>freezeSuggestion(handoff,start+16000));
 assert.throws(()=>freezeSuggestion(handoff,start+16000,pack(observation(101))));
});

import {buildPrivatePack,resolveRequest} from '../scripts/robinhood-pool-import.mjs';

async function brokerFixture(sample=false){
 const p=await poolPanel();
 const batchWithClock={...batch,scan_revision:revision,session_open_at:packet.health.session_open_at,
  session_close_at:packet.health.session_close_at};
 const selection={batch:batchWithClock,stock:eligible,discovery:full,symbol:'FIX',mode:'week',
  range:{ask_min:.10,ask_max:.30},build:'c'.repeat(40)};
 if(sample){p.advance(14500);p.request();}
 const request=p.downloads.at(-1);
 const chain={symbol:'FIX',id:'11111111-1111-4111-8111-111111111111',expiration_dates:[expiry],
  can_open_position:true,trade_value_multiplier:'100.0000',cash_component:null,settle_on_open:false,
  underlying_instruments:[{symbol:'FIX'}]};
 const obs=request.candidates[0].options.map(x=>observation(x.strike,16000));
 const pages=obs.map(o=>({next:'',instruments:[{...o.instrument,underlying_type:'equity',chain_id:chain.id}]}));
 const input={selection,request,chainData:{chains:[chain]},pages,downloadedAt:sample?at(14500):undefined};
 const receipt={started_at:at(15000),received_at:at(16000),data:{results:obs.map(({quote})=>({
  quote:{...quote,extra:'not exported'},close:{price:'999'}})).reverse()}};
 return {input,receipt,p};
}
test('offline connector import matches by ID, strips closes and preserves the displayed winner',async()=>{
 const {p,input,receipt}=await brokerFixture();
 input.pages.reverse();
 assert.throws(()=>resolveRequest(input,start+15000),/exceeds scope/);
 const data=buildPrivatePack(input,receipt,start+17000,2);
 assert.equal(data.observations.length,2);
 assert.equal(data.observations[0].quote.instrument_id,observation(101).instrument.id);
 assert.doesNotMatch(JSON.stringify(data),/not exported|999|chain_id/);
 p.advance(18000);
 await p.upload('pool-file',data);
 assert.match(p.get('pool-result').textContent,/rank 1.*FIX.*101 call/);
 p.get('pool-export').onclick();
 assert.equal(freezeSuggestion(p.downloads.at(-1),start+19000,data).entry_quote.ask,.26);
});
test('exact section 3 download is sample-only with its own clock',async()=>{
 const {p,input,receipt}=await brokerFixture(true);
 const data=buildPrivatePack(input,receipt,start+17000);
 assert.equal(data.observations.length,1);
 p.advance(18000);await p.upload('manual-fallback-file',data);
 assert.match(p.message(),/sample/);
 assert.equal(p.get('pool-export').disabled,true);
 assert.throws(()=>buildPrivatePack({...input,downloadedAt:undefined},receipt,start+17000));
 assert.throws(()=>buildPrivatePack({...input,downloadedAt:at(15001)},receipt,start+17000));
});
test('preflight rejects altered requests, lost qualification and incomplete or adjusted listings',async()=>{
 const {input}=await brokerFixture();
 for(const mutate of [x=>x.request.candidates[0].options.pop(),x=>x.request.scan_revision='sha256:'+'0'.repeat(64),
  x=>x.request.purpose='technical_transfer_only',x=>x.selection.stock.candidates[0].setup_qualified=false,
  x=>x.selection.batch.environment='production',x=>x.selection.discovery.complete=false,
  x=>x.pages[0].next='more',x=>x.pages.pop(),x=>x.pages[0].instruments.push(x.pages[0].instruments[0]),
  x=>x.chainData.chains.push(x.chainData.chains[0]),x=>x.chainData.chains[0].cash_component='1',
  x=>x.chainData.chains[0].underlying_instruments[0].symbol='OTHER',
  x=>x.pages[1].instruments[0].id=x.pages[0].instruments[0].id]){
  const copy=structuredClone(input);mutate(copy);assert.throws(()=>resolveRequest(copy,start+15000,2));
 }
 for(const change of [{strike_price:'102.5'},{expiration_date:'2026-12-24'},{chain_symbol:'OTHER'},{type:'put'},
  {state:'expired'},{tradability:'untradable'},{chain_id:'other'},{trade_value_multiplier:10},{sellout_datetime:at(15000)}]){
  const copy=structuredClone(input);Object.assign(copy.pages[0].instruments[0],change);
  assert.throws(()=>resolveRequest(copy,start+15000,2));
 }
 assert.throws(()=>resolveRequest(input,start+480001,2));
});
test('no partial batch, bad book, reversed clocks, stale quote or substituted ID reaches import',async()=>{
 const {input,receipt}=await brokerFixture();
 for(const mutate of [x=>x.data.results.pop(),x=>x.data.results.push(x.data.results[0]),
  x=>x.data.results[1]=x.data.results[0],x=>x.started_at=at(9000),x=>x.started_at=at(17000),
  x=>x.received_at=at(18000)]){
  const copy=structuredClone(receipt);mutate(copy);
  assert.throws(()=>buildPrivatePack(input,copy,start+17000,2));
 }
 for(const change of [{updated_at:at(4999)},{updated_at:at(16001)},{instrument_id:'wrong'},
  {ask_price:0},{bid_price:.28},{bid_size:0},{ask_size:1.5},{volume:null},{theta:null},{delta:-.4}]){
  const copy=structuredClone(receipt);Object.assign(copy.data.results[0].quote,change);
  assert.throws(()=>buildPrivatePack(input,copy,start+17000,2));
 }
 assert.doesNotThrow(()=>buildPrivatePack(input,receipt,start+75500,2));
 assert.throws(()=>buildPrivatePack(input,receipt,start+75501,2));
});

import {readSelection} from '../scripts/robinhood-pool-import.mjs';
test('original packet and stock work without editing the downloaded request',async()=>{
 const {input,receipt}=await brokerFixture(true);
 const raw={...input,...input.selection,packet};
 const prepared=await readSelection(raw,start+15500);
 assert.equal(buildPrivatePack(prepared,receipt,start+17000).observations.length,1);
 const changed=structuredClone(raw);
 changed.packet.revision='sha256:'+'1'.repeat(64);
 const other=await readSelection(changed,start+15500);
 assert.throws(()=>resolveRequest(other,start+15500));
});

import {parseImportArgs,runImportCommand} from '../scripts/robinhood-pool-import.mjs';
test('CLI defaults to one; explicit cap is numeric, bounded and never inferred',()=>{
 assert.deepEqual(parseImportArgs(['check']),{command:'check',output:undefined,limit:1});
 assert.equal(parseImportArgs(['pack','private.json','--max-contracts=20']).limit,20);
 for(const arg of ['0','21','-1','1.5','02','all','','2e1',' 2'])assert.throws(()=>parseImportArgs(['check','--max-contracts='+arg]));
 for(const args of [['check','--max-contracts=2','--max-contracts=3'],['pack','--max-contracts=2'],['check','unrelated'],['pack','private.json','extra']])assert.throws(()=>parseImportArgs(args));
});
test('CLI complete pool preflight and packing require explicit adequate cap',async()=>{
 const {input,receipt}=await brokerFixture();
 const raw={...input,...input.selection,packet,receipt};
 await assert.rejects(runImportCommand(['check'],raw,start+15000),/exceeds scope/);
 assert.equal((await runImportCommand(['check','--max-contracts=2'],raw,start+15000)).count,2);
 await assert.rejects(runImportCommand(['pack','private.json'],raw,start+17000),/exceeds scope/);
 const out=await runImportCommand(['pack','private.json','--max-contracts=2'],raw,start+17000);
 assert.equal(out.count,2);assert.equal(out.pack.observations.length,2);
 assert.deepEqual(out.pack.accounts,[]);assert.deepEqual(out.pack.bars,[]);
 // Explicit cap does not permit partial data.
 const missing=structuredClone(raw);missing.receipt.data.results.pop();
 await assert.rejects(runImportCommand(['pack','private.json','--max-contracts=20'],missing,start+17000),/Missing or extra/);
});
test('CLI sample remains single-observation even when a larger cap is supplied',async()=>{
 const {input,receipt}=await brokerFixture(true);
 const raw={...input,...input.selection,packet,receipt};
 assert.equal((await runImportCommand(['check'],raw,start+15500)).count,1);
 await assert.rejects(runImportCommand(['check','--max-contracts=2'],raw,start+15500),/complete pool/);
 assert.equal((await runImportCommand(['pack','private.json'],raw,start+17000)).count,1);
});

import {pinPool,preparePoolDisplay} from '../alpaca-pool-display.js';
import {assembleDirectPoolPack,directResolveRequest,directQuoteRequest} from '../direct-pool-bridge.js';
test('direct bridge gives the same isolated rank as approved observations-only input',()=>{
 const b={...batch,scan_revision:revision,session_open_at:packet.health.session_open_at,session_close_at:packet.health.session_close_at};
 const pin=pinPool({batch:b,stock:eligible,discovery:full,symbol:'FIX',mode:'week',range:{ask_min:.10,ask_max:.30},build:'c'.repeat(40)},start+10000);
 const one=observation(101),two=observation(102);one.quote.delta=.33;
 const rows=[one,two],expected=directResolveRequest(pin,start+10000);
 const resolution={ok:true,source:'Robinhood MCP metadata',resolved_at:at(11000),results:rows.map((o,i)=>({contract:expected.contracts[i],status:'EXACT_METADATA_MATCH',instrument:o.instrument}))};
 assert.deepEqual(directQuoteRequest(pin,resolution,start+11000).instrument_ids,rows.map(o=>o.instrument.id));
 const payload={ok:true,source:'Robinhood MCP',received_at:at(12000),missing:[],observations:rows.map(o=>({quote:o.quote}))};
 const p=assembleDirectPoolPack(pin,resolution,payload,start+14000);
 const direct=preparePoolDisplay(pin,p,start+13000,start+14000);
 const manual=preparePoolDisplay(pin,pack(...rows),start+13000,start+14000);
 assert.equal(direct.status,'DISPLAY');assert.equal(direct.label,manual.label);
 assert.deepEqual(direct.payload.display.contract,manual.payload.display.contract);
 assert.match(direct.label,/rank 1.*FIX.*102 call/);
});

import {collectDirectPool} from '../direct-pool-transport.js';
import {bindDirectMetadata} from '../direct-alpaca-metadata.js';
test('guarded no-file transport reaches the real renderer once, or stays inactive',async()=>{
 const b={...batch,scan_revision:revision,session_open_at:packet.health.session_open_at,session_close_at:packet.health.session_close_at};
 const direct=bindDirectMetadata({status:'DISCOVERY_COMPLETE',source:'alpaca_contracts',complete:true,identified:2,contracts:full.contracts},
  {batch:b,stock:eligible,row:eligible.candidates[0],sourceCommit:full.scan.source_commit,ticker:'FIX',mode:'week',receivedAt:start+7000});
 const context={batch:b,stock:eligible,discovery:direct,symbol:'FIX',mode:'week',range:{ask_min:.10,ask_max:.30},build:'c'.repeat(40)};
 assert.throws(()=>pinPool({...context,discovery:JSON.parse(JSON.stringify(direct))},start+10000),/INVALID_DISCOVERY/);
 const pin=pinPool(context,start+10000);
 const rows=[observation(101),observation(102)];rows[0].quote.delta=.33;
 let now=start+10000,calls=[];
 const env={enabled:false,current:p=>p===pin,now:()=>now,request:async(path,body)=>{
  calls.push(path);
  if(path.endsWith('/direct-resolve')){
   now=start+11000;
   return {ok:true,source:'Robinhood MCP metadata',resolved_at:at(11000),results:rows.map((o,i)=>({contract:body.contracts[i],status:'EXACT_METADATA_MATCH',instrument:o.instrument}))};
  }
  assert.deepEqual(body.instrument_ids,rows.map(o=>o.instrument.id));
  now=start+14000;
  return {ok:true,source:'Robinhood MCP',received_at:at(12000),missing:[],observations:rows.map(o=>({quote:o.quote}))};
 }};
 assert.equal((await collectDirectPool(pin,env)).status,'DIRECT_ROUTE_DISABLED');assert.deepEqual(calls,[]);
 const result=await collectDirectPool(pin,{...env,enabled:true});
 assert.equal(result.status,'DISPLAY');assert.match(result.label,/rank 1.*FIX.*102 call/);
 assert.deepEqual(calls,['/private/plaid/robinhood/direct-resolve','/private/plaid/robinhood/direct-quotes']);
});

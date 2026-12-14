// Local-only browser QA with synthetic responses; no brokerage requests.
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
await mkdir('test-results/mobile',{recursive:true});
import assert from 'node:assert/strict';
const server=createServer(async(req,res)=>{try{const path=req.url==='/'?'candidate-quotes.html':req.url.slice(1).split('?')[0];if(!['private-request.js','contract-ask-range.js','candidate-quotes.html','candidate-quotes-panel.js','private-setup-check.js','private-contract-rank.js','isolated-suggestion-handoff.js','private-candidates.js','quote-review-bridge.js','candidate-quotes.js','robinhood-review.js','quote-evidence.js','quote-session.js','quote-timing.js','connection-ui.css','brokerage.html','dashboard-broker.js','dashboard-broker-logic.js','brokerage-history.js','execution-evidence.js','robinhood-panel.js','robinhood-connect.js','server-evidence-link.js'].includes(path)){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':'text/html');res.end(await readFile(new URL('../'+path,import.meta.url)));}catch{res.writeHead(500);res.end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
let quoteOnlySample=null;
try{
 browser=await chromium.launch({headless:true});
 for(const width of [390,430]){
 const context=await browser.newContext({viewport:{width,height:844}});
 await context.tracing.start({screenshots:true,snapshots:true});
 const page=await context.newPage();await page.clock.install();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 try{
 await page.route('**/health',r=>r.fulfill({json:{environment:'staging'}}));
 await page.route('**/data/candidate-snapshot.json',r=>r.fulfill({json:{generated_at:'2026-10-12T14:00:00Z',candidates:[{ticker:'TEST',options:[{contract_id:'SYNTHETIC-LONG-CONTRACT-NAME-261012C00100000',strike:100,side:'call',expiry:'2026-10-12'}]}]}}));
 await page.goto(`http://127.0.0.1:${server.address().port}/`);
 assert.equal(await page.locator('#capture-refresh').innerText(),'Load current $0.30 batch');
 assert.ok(await page.locator('#capture-refresh').isEnabled());
 assert.match(await page.locator('.project-nav a').first().getAttribute('href'),/dashboard_liquid.html$/);
 let followedSignIn=0;
 await page.route('https://private-sign-in.invalid/**',r=>{followedSignIn++;return r.abort();});
 await page.route('**/private/plaid/robinhood/status',r=>r.fulfill({status:302,headers:{Location:'https://private-sign-in.invalid/login'}}));
 await page.locator('#check-connection').click();
 await page.locator('#status').filter({hasText:'Private sign-in required.'}).waitFor();
 assert.equal(followedSignIn,0,'private fetch must not follow the cross-origin Access redirect');
 assert.ok(await page.locator('#private-sign-in').isVisible());
 assert.ok(await page.locator('#retry-request').isEnabled());
 assert.equal(await page.locator('link[href="./connection-ui.css"]').count(),1);
 assert.equal(await page.locator('.project-nav a').count(),3);
 assert.equal(await page.locator('.project-nav a[aria-current=page]').innerText(),'Quotes');
 assert.equal(await page.locator('.project-nav').evaluate(el=>getComputedStyle(el).display),'flex');
 await page.getByText('Snapshot imports and staging fallback',{exact:true}).click();
 await page.getByRole('button',{name:'Load staging scanner snapshot',exact:true}).click();
 await page.getByText('Contract metadata has not been matched.',{exact:false}).waitFor();
 assert.match(await page.locator('#snapshot-info').innerText(),/Staging.*2026-10-12T14:00:00Z/);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'page overflow');
 for(const button of await page.locator('button:visible').all()){const box=await button.boundingBox();assert.ok(box.height>=44);assert.ok(box.x>=0&&box.x+box.width<=width);}
 await page.screenshot({path:`test-results/mobile/${width}-loaded.png`,fullPage:true});
 await page.route('**/health',r=>r.fulfill({json:{environment:'production'}}));
 await page.getByRole('button',{name:'Load staging scanner snapshot',exact:true}).click();
 await page.getByText('This loader requires the staging environment.',{exact:false}).waitFor();
 assert.equal(await page.locator('#rows tr').count(),1,'failed staging load must preserve the prior cohort');
 // Validate the automatic private workflow using sanitized synthetic responses.
 const now=await page.evaluate(()=>new Date().toISOString()),id='22222222-2222-2222-2222-222222222222',contract={ticker:'TEST',strike:100,side:'call',expiry:'2099-01-01'};
 await page.route('**/private/plaid/robinhood/candidates',r=>r.fulfill({json:{snapshot:{generated_at:now,included_contracts:1,total_contracts:1,qualifying_contracts:1,omitted_contracts:0,candidates:[{ticker:'TEST',options:[{...contract,contract_id:'TEST20990101C00100000'}]}]}}}));
 await page.route('**/private/plaid/robinhood/resolve',r=>r.fulfill({json:{results:[{contract,status:'EXACT_METADATA_MATCH',instrument:{id,chain_symbol:'TEST',strike_price:100,type:'call',expiration_date:'2099-01-01',state:'active',tradability:'tradable',trade_value_multiplier:100,sellout_datetime:'2099-01-01T19:45:00Z'}}]}}));
 await page.route('**/private/plaid/robinhood/quotes',async r=>r.fulfill({json:{received_at:await page.evaluate(()=>new Date().toISOString()),request_timing:{setup_ms:60,quote_ms:40,worker_ms:105,setup_reused:false,setup_mode:'stateless',setup_cache_status:'miss'},observations:[{quote:{instrument_id:id,bid_price:'.30',ask_price:'.31',bid_size:0,ask_size:7,mark_price:'.305',updated_at:now}}]}}));
 await page.route('**/data/staging-shadow-evidence-latest.json',r=>r.fulfill({json:{format:'shadow-evidence-v1',packet_id:'a'.repeat(64),scan_id:'staging-test',generated_at:now,captured_at:now,market_session:'OPEN',candidates:[{candidate_id:'TEST20990101C00100000',ticker:'TEST',contract:{contract_id:'TEST20990101C00100000',strike:100,side:'call',expiry:'2099-01-01'}}]}}));
 await page.getByRole('button',{name:'Load staging validation batch',exact:true}).click();
 await page.getByText('Loaded 1 staging contracts',{exact:false}).waitFor();
 assert.match(await page.locator('#snapshot-info').innerText(),/STAGING VALIDATION/);
 await page.getByRole('button',{name:'Load current $0.30 scanner batch',exact:true}).click();
 await page.getByText('Loaded 1 contracts',{exact:false}).waitFor();
 assert.match(await page.locator('#capture-refresh').innerText(),/Match contracts/);
 await page.locator('#capture-refresh').click();
 await page.getByText('Above $0.30 · outside budget',{exact:true}).waitFor();
 await page.getByText('Live ask is above $0.30.',{exact:false}).waitFor();
 assert.equal(await page.locator('#capture-refresh').innerText(),'Refresh captured batch');
 assert.match(await page.locator('#batch-counts').innerText(),/1 selected contracts.*1 matched.*0 unmatched/);
 assert.match(await page.locator('td[data-label="Setup eligibility"]').innerText(),/Stock setup unavailable/);
 assert.match(await page.locator('#workflow-help').innerText(),/does not load a newer scanner batch/);
 await page.locator('#rows .quote-details summary').click();
 await page.clock.runFor(1000);
 assert.ok(await page.locator('#rows .quote-details').evaluate(el=>el.open),'provider details stay open as quote ages tick');
 const downloadPromise=page.waitForEvent('download');
 await page.getByRole('button',{name:'Export private quote observations',exact:true}).click();
 const download=await downloadPromise,exported=JSON.parse(await readFile(await download.path(),'utf8'));
 assert.equal(exported.entries.length,1);
 assert.ok(await page.getByRole('button',{name:'Export quotes for brokerage review',exact:true}).isEnabled());
 const quoteOnlyDownload=page.waitForEvent('download');
 await page.getByRole('button',{name:'Export quotes for brokerage review',exact:true}).click();
 const quoteOnly=JSON.parse(await readFile(await (await quoteOnlyDownload).path(),'utf8'));
 assert.equal(quoteOnly.coverage_mode,'observations_only');
 assert.equal(quoteOnly.observations.length,1);
 assert.deepEqual(quoteOnly.accounts,[]);
 assert.deepEqual(quoteOnly.bars,[]);
 assert.equal(quoteOnly.observations[0].quote.bid_price,.30);
 assert.equal(quoteOnly.observations[0].quote.ask_price,.31);
 assert.equal(quoteOnly.observations[0].quote.updated_at,now);
 assert.equal(quoteOnly.observations[0].received_at,exported.entries[0].quote.received_at);
 if(width===390)quoteOnlySample=quoteOnly;
 assert.match(await page.locator('#validation-clock').innerText(),/5-min:.*10-min:.*15-min:/);assert.equal(exported.entries[0].quote.ask,.31);
 assert.deepEqual(exported.validation_policy.horizons_minutes,[5,10,15]);
 assert.equal(exported.observations[0].request_timing.setup_ms,60);
 assert.match(await page.locator('#request-stages').textContent(),/Setup: 0.060 s.*Quote retrieval: 0.040 s.*Whole Worker handler: 0.105 s/);
 assert.equal(exported.observations[0].request_timing.setup_mode,'stateless');
 assert.equal(exported.observations[0].request_timing.setup_cache_status,'miss');
 assert.equal(await page.locator('.capture-action').evaluate(el=>getComputedStyle(el).position),'sticky');
 assert.equal(exported.observations[0].request_timing.quote_ms,40);
 assert.equal(exported.observations[0].request_timing.worker_ms,105);
 assert.ok(exported.observations[0].request_timing.browser_ms>=0);
 assert.equal(exported.observations[0].observed_at,now);
 assert.equal(exported.observations[0].metadata_multiplier,100);
 assert.deepEqual(exported.observations[0].quote_check_reasons,[]);
 assert.equal(exported.observations[0].bid_size,0);
 assert.equal(exported.observations[0].ask_size,7);
 assert.equal(exported.observations[0].mark_price,.305);
 await page.reload();await page.getByText('Restored this tab’s session',{exact:false}).first().waitFor();
 assert.ok(await page.getByRole('button',{name:'Refresh matched option quotes',exact:true}).isEnabled());
 await page.locator('#verified-only').check();assert.equal(await page.locator('#rows tr').count(),0);await page.locator('#verified-only').uncheck();
 page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:'Load staging validation batch',exact:true}).click();
 assert.equal(await page.locator('#rows tr').count(),1);
 assert.equal(exported.entries[0].decision_at,exported.entries[0].quote.received_at);
 assert.ok(!JSON.stringify(exported).includes('account_id'));
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'private results overflow');
 assert.equal(await page.locator('td[data-label="$0.30 live ask"]').innerText(),'Above $0.30 · outside budget');
 await page.screenshot({path:`test-results/mobile/${width}-private-live.png`,fullPage:true});
 await page.route('**/private/plaid/robinhood/quotes',async r=>r.fulfill({json:{received_at:await page.evaluate(()=>new Date().toISOString()),observations:[{quote:{instrument_id:id,bid_price:'.02',ask_price:'.03',updated_at:now}}]}}));
 await page.getByRole('button',{name:'Refresh matched option quotes',exact:true}).click();
 await page.getByText('The spread exceeds the quote-check limit.',{exact:false}).waitFor();
 assert.match(await page.locator('td[data-label="Quote check"]').innerText(),/Spread: \$0.010 \/ 40.0% of midpoint; limits: \$0.10 and 30% of midpoint/);
 await page.reload();await page.getByText('Restored this tab’s session',{exact:false}).first().waitFor();
 const wideDownload=page.waitForEvent('download');
 await page.getByRole('button',{name:'Export private quote observations',exact:true}).click();
 const wide=JSON.parse(await readFile(await (await wideDownload).path(),'utf8'));
 const failed=wide.observations.at(-1);
 assert.equal(failed.metadata_multiplier,100);assert.equal(failed.multiplier,null);
 assert.deepEqual(failed.quote_check_reasons,['WIDE_SPREAD']);
 assert.equal(Object.hasOwn(failed,'bid_size'),false,'a newer quote must not borrow earlier optional depth');
 assert.equal(Object.hasOwn(failed,'mark_price'),false,'a newer quote must not borrow an earlier mark');
 assert.equal(wide.observations[0].bid_size,0,'earlier reported zero survives reload and a later refresh');
 assert.equal(wide.observations[0].ask_size,7);
 assert.equal(wide.observations[0].mark_price,.305);
 assert.equal(wide.entries.length,1); // Failed refresh cannot replace the earlier passing entry.
 // A rejected provider clock must remain diagnostic without poisoning tab recovery.
 await page.clock.runFor(1000);
 await page.route('**/private/plaid/robinhood/quotes',async r=>{
  const received=await page.evaluate(()=>new Date().toISOString());
  const observed=new Date(Date.parse(received)+160).toISOString().replace('Z','442632Z');
  return r.fulfill({json:{received_at:received,observations:[{quote:{instrument_id:id,bid_price:'.30',ask_price:'.31',bid_size:22,ask_size:118,mark_price:'.305',updated_at:observed}}]}});
 });
 await page.getByRole('button',{name:'Refresh matched option quotes',exact:true}).click();
 await page.getByText('The quote time is missing or inconsistent.',{exact:false}).waitFor();
 const beforeClockReload=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('private-quote-session-v1')).history);
 const invalidClock=beforeClockReload.at(-1);
 assert.equal(invalidClock.multiplier,null);
 assert.deepEqual(invalidClock.quote_check_reasons,['INVALID_QUOTE_CLOCK']);
 assert.ok(Date.parse(invalidClock.observed_at)>Date.parse(invalidClock.received_at));
 await page.reload();await page.getByText('Restored this tab’s session',{exact:false}).first().waitFor();
 assert.deepEqual(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('private-quote-session-v1')).history),beforeClockReload);
 assert.ok(await page.getByRole('button',{name:'Refresh matched option quotes',exact:true}).isEnabled());
 const clockDownload=page.waitForEvent('download');
 await page.getByRole('button',{name:'Export private quote observations',exact:true}).click();
 const clockExport=JSON.parse(await readFile(await (await clockDownload).path(),'utf8'));
 assert.deepEqual(clockExport.observations,beforeClockReload);
 assert.equal(clockExport.entries.length,1);
 assert.equal(clockExport.entries[0].decision_at,exported.entries[0].decision_at);
 assert.equal(clockExport.observations.at(-1).multiplier,null);
 await page.route('**/private/plaid/robinhood/quotes',r=>r.fulfill({status:401,json:{error:'Private sign in required'}}));
 await page.getByRole('button',{name:'Refresh matched option quotes',exact:true}).click();
 await page.locator('#status').filter({hasText:'Private sign-in required.'}).waitFor();
 assert.match(await page.locator('#connection-state').innerText(),/Private sign-in required/);
 assert.equal(await page.locator('td[data-label="Bid / ask"]').innerText(),'Unknown');
 assert.ok(await page.getByRole('button',{name:'Refresh matched option quotes',exact:true}).isEnabled());
 assert.ok(await page.getByRole('link',{name:'Open private sign-in and connection setup',exact:true}).isVisible());
 await page.clock.setSystemTime(new Date(Date.parse(exported.entries[0].decision_at)+5*60000+1000));
 await page.clock.runFor(1000);
 await page.getByText('Capture countdowns by contract',{exact:true}).click();
 await page.waitForFunction(()=>document.getElementById('capture-windows').textContent.includes('REFRESH NOW'));
 assert.match(await page.locator('#validation-clock').innerText(),/closes in/);
 assert.match(await page.locator('#capture-action').innerText(),/Refresh now.*5-minute.*ET/);
 assert.match(await page.locator('#capture-action').innerText(),/0\/1 captured for this horizon/);
 assert.match(await page.locator('#capture-windows').innerText(),/No contract quote received during this window/);
 assert.ok(await page.locator('#capture-refresh').isEnabled());
 await page.clock.setSystemTime(new Date(Date.parse(exported.entries[0].decision_at)+6*60000+1000));
 await page.clock.runFor(1000);
 await page.waitForFunction(()=>document.getElementById('capture-windows').textContent.includes('MISSING'));
 assert.match(await page.locator('#capture-windows').innerText(),/MISSING/);
 assert.match(await page.locator('#capture-action').innerText(),/Next capture.*10-minute/);
 await page.route('**/private/plaid/robinhood/candidates',r=>r.abort('failed'));
 page.once('dialog',d=>d.accept());await page.locator('#load-current').click();
 await page.locator('#status').filter({hasText:'Check your network and retry'}).waitFor();
 assert.ok(await page.locator('#retry-request').isEnabled());
 assert.ok(await page.locator('#export-evidence').isEnabled());
 assert.equal(await page.locator('#rows tr').count(),1,'failed batch replacement must preserve cohort');
 const historyBefore=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('private-quote-session-v1')).history);
 page.once('dialog',d=>d.accept());
 await page.locator('#scanner').setInputFiles({name:'invalid-snapshot.json',mimeType:'application/json',buffer:Buffer.from('{"wrong":true}')});
 await page.locator('#status').filter({hasText:'Expected scanner candidates'}).waitFor();
 assert.deepEqual(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('private-quote-session-v1')).history),historyBefore);
 assert.equal(await page.locator('#rows tr').count(),1,'invalid file replacement must preserve cohort');
 await page.clock.setSystemTime(new Date(Date.parse(exported.entries[0].decision_at)+17*60000));
 await page.clock.runFor(1000);
 assert.equal(await page.locator('#capture-refresh').innerText(),'Export captured observations');
 console.log(`${width}px: loader, capture countdown, failure recovery, evidence preservation, no overflow passed`);
 assert.deepEqual(errors,[]);
 }finally{await page.screenshot({path:`test-results/mobile/${width}-final.png`,fullPage:true});await writeFile(`test-results/mobile/${width}-errors.json`,JSON.stringify(errors));await context.tracing.stop({path:`test-results/mobile/${width}-trace.zip`});await context.close();}
 }
 // Connection states use synthetic data only; never reach real providers.
 for(const width of [390,430,1280]){
 const context=await browser.newContext({viewport:{width,height:900}});
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://**/*',r=>r.request().url().includes('scan-history')?r.fulfill({json:[]}):r.abort());
 let mode='connected';
 await page.route('**/private/plaid/status',r=>r.fulfill({json:{connected:mode==='connected'}}));
 await page.route('**/private/plaid/snapshot',r=>r.fulfill({json:{snapshot:{retrieved_at:new Date().toISOString(),range:{start:'2026-10-01',end:'2026-10-19'},accounts:[{account_id:'synthetic',name:'Synthetic test account'}],securities:[{security_id:'synthetic-security',ticker_symbol:'TEST'}],holdings:[{account_id:'synthetic',security_id:'synthetic-security',quantity:1.234567,institution_value:123.45,institution_price_as_of:'2026-10-19'}],transactions:[],coverage:{total_transactions:0,complete:true}}}}));
 await page.route('**/private/plaid/robinhood/status',r=>mode==='failed'?r.fulfill({status:401,json:{error:'Private sign-in required'}}):r.fulfill({json:{connected:mode==='connected',status:mode==='expired'?'RECONNECT_REQUIRED':'READY',expires_at:mode==='connected'?'2099-01-01T00:00:00Z':null}}));
 try{
 for(const state of ['connected','expired','failed']){
 mode=state;await page.goto(`http://127.0.0.1:${server.address().port}/brokerage.html`);
 await page.waitForFunction(()=>!document.getElementById('rh-connect-help').textContent.startsWith('Checking'));
 await page.waitForFunction(()=>!document.getElementById('plaid-connect-help').textContent.startsWith('Checking'));
 assert.equal(await page.locator('.project-nav a[aria-current=page]').innerText(),'Connections');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'connections page overflow');
 if(state==='connected'){
 assert.ok(await page.locator('#rh-live-connect').isDisabled());assert.ok(await page.locator('#rh-live-test').isEnabled());
 assert.match(await page.locator('#rh-connect-help').innerText(),/Already connected/);
 assert.ok(await page.locator('#plaid-connect').isDisabled());assert.ok(await page.locator('#plaid-sync').isEnabled());
 await page.locator('#plaid-snapshot table').first().waitFor();
 assert.match(await page.locator('#plaid-snapshot').innerText(),/2026-10-19/);
 if(width<760)assert.ok(await page.locator('#plaid-snapshot').evaluate(el=>el.scrollWidth>el.clientWidth),'wide provider table must scroll inside its container');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'populated provider data page overflow');
 }else if(state==='expired'){
 assert.ok(await page.locator('#rh-live-connect').isEnabled());assert.ok(await page.locator('#rh-live-test').isDisabled());
 assert.match(await page.locator('#rh-connect-help').innerText(),/expired/);
 }else{
 assert.ok(await page.locator('#rh-live-connect').isDisabled());assert.ok(await page.locator('#rh-live-test').isDisabled());
 assert.match(await page.locator('#rh-connect-help').innerText(),/could not be checked/);
 }
 if(state==='connected'){
 const stamp=new Date().toISOString(),future=new Date(Date.now()+86400000).toISOString(),instrument={id:'synthetic-review',chain_symbol:'TEST',strike_price:100,type:'call',expiration_date:'2099-01-01'};
 await page.locator('#rh-file').setInputFiles({name:'synthetic-future-clock.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({format:'robinhood-research-v1',retrieved_at:stamp,accounts:[],bars:[],observations:[{instrument,quote:{instrument_id:instrument.id,bid_price:'.29',ask_price:'.30',delta:'.4',theta:'-.01',updated_at:stamp},received_at:future,session_status:'open'}]}))});
 await page.locator('#rh-quotes').getByText('Missing or inconsistent quote clock',{exact:false}).waitFor();
 assert.match(await page.locator('#rh-quotes').innerText(),/Missing or inconsistent quote clock/);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'imported review page overflow');

 // Exercise the full private handoff on a phone: full executed trade -> quote-only -> merged export.
 // This is synthetic data served locally; no real brokerage calls or private records.
 assert.ok(quoteOnlySample?.observations?.length===1,'expected synthetic quote-only export from candidate page');
 await page.locator('#rh-clear').click();
 const syntheticId='22222222-2222-2222-2222-222222222222';
 const filledOrder=(orderId,side,price,at)=>({id:orderId,chain_symbol:'TEST',created_at:at,
  trade_value_multiplier:'100',processed_quantity:'2',placed_agent:'user',
  legs:[{option_id:syntheticId,expiration_date:'2099-01-01',strike_price:'100',
   option_type:'call',side,position_effect:side==='buy'?'open':'close',
   executions:[{id:'synthetic-'+orderId,quantity:'2',price,timestamp:at}]}]});
 const fullTrade={format:'robinhood-research-v1',retrieved_at:stamp,observations:[],bars:[],
  accounts:[{account_key:'synthetic-account',coverage_note:'Synthetic test only',orders:[
   filledOrder('open','buy','0.10','2026-10-30T14:30:00Z'),
   filledOrder('close','sell','0.15','2026-10-30T14:35:00Z')
  ]}]};
 await page.locator('#rh-file').setInputFiles({name:'synthetic-full-trade.json',
  mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fullTrade))});
 await page.locator('#rh-status').filter({hasText:'2 executions; 1 matched round trips'}).waitFor();
 assert.match(await page.locator('#rh-fills').innerText(),/10\.00/);
 await page.locator('#rh-file').setInputFiles({name:'synthetic-quote-only.json',
  mimeType:'application/json',buffer:Buffer.from(JSON.stringify(quoteOnlySample))});
 await page.locator('#rh-quotes').getByText('SCANNER_BATCH_RESEARCH',{exact:false}).waitFor();
 const mergedDownload=page.waitForEvent('download');
 await page.getByRole('button',{name:'Export Robinhood research',exact:true}).click();
 const merged=JSON.parse(await readFile(await (await mergedDownload).path(),'utf8'));
 assert.equal(merged.orders.fills.length,2);
 assert.equal(merged.orders.round_trips.length,1);
 assert.ok(Math.abs(merged.orders.round_trips[0].gross-10)<1e-8,'synthetic gross profit should be $10');
 assert.equal(merged.orders.round_trips[0].net,null,'fees remain unknown');
 assert.equal(merged.source_pack.accounts[0].orders.length,2,'quote-only import must preserve full order coverage');
 assert.equal(merged.source_pack.observations.length,1,'one exact-matched timed quote survived');
 assert.equal(merged.source_pack.observations[0].quote.instrument_id,syntheticId);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'merged review page overflow');
 }
 await page.screenshot({path:`test-results/mobile/${width}-connections-${state}.png`,fullPage:true});
 }
 assert.deepEqual(errors,[]);console.log(`${width}px: connected, expired and failed connection states passed`);
 }finally{await context.close();}
 }
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}







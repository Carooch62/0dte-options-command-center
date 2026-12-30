// Synthetic scanner UI checks. No provider calls or real scan dispatches.
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const allowed=new Set(['dashboard_glass.html','dashboard-app.js','dashboard-logic.js','dashboard-delivery.js','dashboard-mobile.css','connection-ui.css','trade-review.js','signal-checklist.js','refresh-progress.js','brokerage.html','dashboard-broker.js','dashboard-broker-logic.js','brokerage-history.js','execution-evidence.js','robinhood-review.js','robinhood-panel.js','robinhood-connect.js','server-evidence-link.js','private-request.js','dashboard_liquid.html','dashboard-clean-app.js','private-indicative-panel.js','production-verified-panel.js','coverage-report.js','production-option-suggestions.js','trade-exit-assistant.js','exit-benchmarks.js','contract-watch.js']);
const server=createServer(async(req,res)=>{
 try{
  const path=new URL(req.url,'http://localhost').pathname.slice(1);
  if(!allowed.has(path)){res.writeHead(404);res.end();return;}
  res.setHeader('Content-Type',path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':'text/html');
  res.end(await readFile(new URL('../'+path,import.meta.url)));
 }catch{res.writeHead(500);res.end();}
});
await mkdir('test-results/mobile',{recursive:true});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await chromium.launch({headless:true});
 const brokerage=await browser.newPage({viewport:{width:390,height:844}});
 await brokerage.route('https://**/*',r=>r.abort());
 await brokerage.route('**/private/**',r=>r.fulfill({status:503,json:{error:'Synthetic disconnected state'}}));
 await brokerage.goto(`http://127.0.0.1:${server.address().port}/brokerage.html`);
 await brokerage.locator('#server-evidence-export').filter({hasText:'UTC'}).waitFor();
 await brokerage.locator('#server-evidence-day').fill('2026-11-18');
 await brokerage.locator('#server-evidence-day').dispatchEvent('change');
 assert.equal(await brokerage.locator('#server-evidence-export').getAttribute('href'),'/private/plaid/robinhood/evidence?day=2026-11-18');
 assert.match(await brokerage.locator('#server-evidence-export').innerText(),/2026-11-18 UTC/);
 assert.ok(await brokerage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'brokerage page overflow');
 await brokerage.close();

 for(const width of [390,430,1280]){
  const context=await browser.newContext({viewport:{width,height:900},timezoneId:'UTC'}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.clock.install({time:new Date('2026-10-19T14:00:00Z')});
  let fail=false,compactMode=false;
  const fixture={generated_at:'2026-10-19T14:00:00Z',scan_id:'synthetic-qc',market_session:'OPEN',session_open_at:'2026-10-19T13:30:00Z',session_close_at:'2026-10-19T20:00:00Z',universe_size:1,scanned_rows:1,candidates:[{ticker:'TEST',price:100,direction:'UP',execution_state:'WATCH',setup_qualified:false,bar_end:'2026-10-19T14:00:00Z',score:1,options:[],eligible_contracts:[],preferred_contracts:[],news_items:[],chain_status:'NOT_SCANNED'}]};
  await page.route('**/data/**',r=>{
   const path=new URL(r.request().url()).pathname;
   if(path.endsWith('market-dashboard-today.json'))return r.fulfill(compactMode?(fail?{status:503,json:{}}:{json:{...fixture,universe_size:2,delivery_window:'today'}}):{status:404,json:{}});
   if(path.endsWith('market-dashboard.json'))return r.fulfill(fail?{status:503,json:{error:'synthetic failure'}}:{json:fixture});
   return r.fulfill({json:path.endsWith('scan-health.json')?{status:'SUCCESS',updated_at:fixture.generated_at}:[]});
  });
  await page.route('https://**/*',r=>r.request().url().includes('/health')?r.fulfill({json:{ok:true,latestRun:null}}):r.abort());
  try{
   await page.goto(`http://127.0.0.1:${server.address().port}/dashboard_glass.html`);
   await page.locator('#shown').filter({hasText:'1 candidates'}).waitFor();
   assert.equal(await page.locator('.project-nav a[aria-current=page]').innerText(),'Scanner');
   assert.match(await page.locator('#freshness').innerText(),/Research snapshot/);
   assert.match(await page.locator('#freshness').innerText(),/10:00:00 AM ET/);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'scanner page overflow');
   await page.locator('#tickerSearch').fill('MISSING');assert.equal(await page.locator('#board article').count(),0);
   await page.locator('#clearSearch').click();assert.equal(await page.locator('#board article').count(),1);
   await page.locator('[data-star=TEST]').click();await page.locator('#watchStocks').click();assert.equal(await page.locator('#board article').count(),1);
   await page.locator('#filterPanel > summary').click();
   await page.locator('#direction').selectOption('DOWN');assert.equal(await page.locator('#board article').count(),0);
   await page.locator('[data-clear-filter=direction]').click();assert.equal(await page.locator('#board article').count(),1);
   await page.locator('#interval').selectOption({index:1});
   await page.screenshot({path:`test-results/mobile/${width}-scanner-fresh.png`,fullPage:true});
   // Moving the clock past the freshness limit must not leave a fresh headline.
   await page.locator('#auto').click();
   await page.clock.fastForward(9*60*1000);
   assert.match(await page.locator('#freshness').innerText(),/STALE \/ RESEARCH ONLY/);
   fail=true;await page.locator('#check').click();
   await page.locator('#freshness').filter({hasText:'Unable to download new results'}).waitFor();
   assert.equal(await page.locator('#board article').count(),1);
   assert.ok(await page.locator('#scan').isEnabled());
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'scanner failure state overflow');
   // Expiration changes must load retained research, rather than show missing groups as empty.
   compactMode=true;fail=false;await page.locator('#check').click();
   await page.locator('#coverage').filter({hasText:'Universe: 2'}).waitFor({state:'attached'});
   fail=true;await page.locator('#expiration').selectOption('week');
   await page.locator('#shown').filter({hasText:'Selected expiration unavailable'}).waitFor();
   assert.equal(await page.locator('#board article').count(),0);
   fail=false;await page.locator('#check').click();
   await page.locator('#shown').filter({hasText:'1 candidates'}).waitFor();
   await page.locator('#expiration').selectOption('month');
   assert.equal(await page.locator('#board article').count(),1);
   assert.deepEqual(errors,[]);
   await page.screenshot({path:`test-results/mobile/${width}-scanner-stale.png`,fullPage:true});
   console.log(`${width}px: scanner search, watchlist, filter reset, interval, stale data and failed download passed`);
   const liquid=await context.newPage(),liquidErrors=[];
   liquid.on('pageerror',e=>liquidErrors.push(e.message));
   await liquid.clock.setSystemTime(new Date(fixture.generated_at));
   const cases=[
    ['UNCHECKED','NOT_SCANNED','News wasn’t checked this scan.'],
    ['FAILED','SOURCE_FAILURE','News source unavailable this scan.'],
    ['CHECKED','SUCCESS','No company-specific headline confirmed.'],
    ['LEGACY',null,'News check status unavailable.'],
    ['HEADLINE','SUCCESS','Synthetic company headline'],
   ];
   const candidates=cases.map(([ticker,news_status])=>({...fixture.candidates[0],ticker,news_status,catalyst_level: ticker==='HEADLINE'?'LIKELY':'NONE', news_items:ticker==='HEADLINE'?[{title:'Synthetic company headline',url:'https://example.invalid/source'}]:[]}));
   await liquid.route('https://**/*',r=>r.abort());
   await liquid.route('**/data/**',r=>{
    const path=new URL(r.request().url()).pathname;
    if(path.endsWith('market-dashboard-today.json'))return r.fulfill({status:404,json:{}});
    if(path.endsWith('market-dashboard.json'))return r.fulfill({json:{...fixture,candidates,universe_size:candidates.length,scanned_rows:candidates.length}});
    return r.fulfill({json:path.endsWith('scan-health.json')?{status:'SUCCESS',updated_at:fixture.generated_at}:[]});
   });
   await liquid.goto(`http://127.0.0.1:${server.address().port}/dashboard_liquid.html`);
   await liquid.locator('#board article').last().waitFor();
   for(const [ticker,status,expected] of cases){
    const card=liquid.locator('#board article').filter({has:liquid.getByRole('button',{name:`Star ${ticker}`,exact:true})});
    const news=card.locator('.catalyst-preview');
    assert.match(await news.innerText(),new RegExp(expected));
    if(status!=='SUCCESS')assert.doesNotMatch(await news.innerText(),/NONE catalyst|No company-specific headline confirmed/);
    if(ticker==='HEADLINE')assert.equal(await news.getByRole('link',{name:expected}).getAttribute('href'),'https://example.invalid/source');
   }
   assert.ok(await liquid.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Liquid scanner page overflow');
   assert.equal(await liquid.locator('#candidateBoard #expiration').count(),1);
   assert.deepEqual(liquidErrors,[]);
   await liquid.close();
   console.log(`${width}px: Liquid candidate news coverage states and links passed`);

  }finally{await context.close();}
 }
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}

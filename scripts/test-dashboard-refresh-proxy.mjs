import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=fileURLToPath(new URL('../',import.meta.url));
const origin='https://0dte-options-command-center.h69htk56cq.workers.dev';
const fixture=JSON.parse(await readFile(resolve(root,'data/market-dashboard-today.json'),'utf8'));
assert(fixture.candidates?.length,'A public scanner fixture is required');
fixture.candidates=fixture.candidates.slice(0,3);
const base=Date.now();
let phase=0;
const requests=[],errors=[];
function snapshot(today){
 const s=structuredClone(fixture),newer=phase===2,rerun=phase===1;
 s.scan_id=newer?'smoke-new':'smoke-old';
 s.workflow_run_id=newer?'run-2':'run-1';
 s.generated_at=new Date(base-(newer?10000:rerun?30000:60000)).toISOString();
 s.market_date=new Date(base).toISOString().slice(0,10);
 s.session_open_at=new Date(base-3600000).toISOString();
 s.session_close_at=new Date(base+3600000).toISOString();
 s.market_session='OPEN';
 for(const row of s.candidates)row.bar_end=new Date(base-120000).toISOString();
 s.candidates[0].ticker=newer?'SMOKENEW':rerun?'SMOKERUN':'SMOKEOLD';
 s.candidates[0].execution_state='TRIGGERED';
 if(today)s.delivery_window='today';else delete s.delivery_window;
 return s;
}
const browser=await chromium.launch({headless:true});
try{
 const context=await browser.newContext({serviceWorkers:'block'});
 const page=await context.newPage();
 page.on('pageerror',e=>errors.push(String(e)));
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname;
  if(req.method()!=='GET'){errors.push('Unexpected write: '+req.method()+' '+p);return route.abort();}
  if(u.origin===origin&&['/data/market-dashboard.json','/data/market-dashboard-today.json'].includes(p)){
   requests.push({origin:u.origin,path:p});
   return route.fulfill({json:snapshot(p.includes('-today'))});
  }
  if(u.origin===origin&&['/dashboard_liquid.html','/dashboard_liquid'].includes(p))
   return route.fulfill({contentType:'text/html',path:resolve(root,'dashboard_liquid.html')});
  if(u.origin===origin&&(p.endsWith('.js')||p.endsWith('.css'))){
   if(p.includes('..')){errors.push('Invalid asset');return route.abort();}
   try{return await route.fulfill({path:resolve(root,'.'+p),contentType:p.endsWith('.js')?'text/javascript':'text/css'});}
   catch{errors.push('Missing asset: '+p);return route.abort();}
  }
  // All auxiliary requests are local fixtures. Never contact a provider.
  if((u.origin===origin&&['/health','/private/watch'].includes(p))||
     (u.hostname==='raw.githubusercontent.com'&&p.endsWith('.json')))
   return route.fulfill({contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},
    body:p==='/health'||p==='/private/watch'?JSON.stringify({latestRun:null,ok:true,watches:[]}):'null'});
  if(p==='/favicon.ico')return route.fulfill({status:204});
  errors.push('Unexpected request: '+u.origin+p);return route.abort();
 });
 await page.goto(origin+'/dashboard_liquid.html');
 await page.locator('#filterPanel > summary').click();
 await page.locator('#state').selectOption('ALL');
 await page.waitForFunction(()=>document.querySelector('#board')?.textContent.includes('SMOKEOLD'));
 assert(requests.length>0);
 phase=1;
 await page.locator('#check').click();
 await page.waitForFunction(()=>document.querySelector('#board')?.textContent.includes('SMOKERUN'));
 phase=2;
 await page.locator('#check').click();
 await page.waitForFunction(()=>document.querySelector('#board')?.textContent.includes('SMOKENEW'));
 // Later expirations use the full snapshot through the same origin as well.
 await Promise.all([
  page.waitForResponse(r=>new URL(r.url()).pathname==='/data/market-dashboard.json'),
  page.locator('#expiration').selectOption('week')
 ]);
 await page.waitForLoadState('networkidle');
 await page.waitForFunction(()=>document.querySelector('#board')?.textContent.includes('SMOKENEW'));
 phase=3;
 await page.locator('#check').click();
 await page.waitForFunction(()=>document.querySelector('#freshness')?.textContent.includes('Published scan is older'));
 assert((await page.locator('#board').textContent()).includes('SMOKENEW'));
 assert(requests.some(x=>x.path==='/data/market-dashboard-today.json'));
 assert(requests.some(x=>x.path==='/data/market-dashboard.json'));
 assert(requests.every(x=>x.origin===origin));
 assert.deepEqual(errors,[]);
 console.log('Dashboard refresh smoke passed: new scan accepted, older scan rejected, same-origin delivery.');
}finally{await browser.close();}

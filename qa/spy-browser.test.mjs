import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {SPY_SMOKE} from '../spy-quote-smoke-config.js';
import {handleSpyQuoteSmoke} from '../spy-quote-smoke.js';

// Pinned Playwright container only. All browser requests are fulfilled in memory;
// there is no network access, credential, or real broker in this test.
test('native Chromium renders one timed synthetic attempt and handles invalid JSON', {timeout:40000},async()=>{
 const browser=await chromium.launch({headless:true,args:['--disable-background-networking']});
 const now=Date.parse('2027-01-04T14:40:00Z'),id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  chain='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const env={ROBINHOOD_CONNECTION_ENABLED:'true',ROBINHOOD_REDIRECT_URI:SPY_SMOKE.callback,
  ROBINHOOD_CLIENT_ID:'synthetic',ROBINHOOD_COORDINATOR:{}};
 const fake=async(name,args)=>{
  if(name==='get_option_chains')return {chains:[{id:chain,symbol:'SPY',can_open_position:true,
   cash_component:null,trade_value_multiplier:'100',underlying_instruments:[{symbol:'SPY'}],expiration_dates:['2027-01-08']}]};
  if(name==='get_option_instruments')return {instruments:[{id,chain_id:chain,chain_symbol:'SPY',
   expiration_date:'2027-01-08',type:'call',strike_price:'720',underlying_type:'equity',
   trade_value_multiplier:'100',state:'active',tradability:'tradable',sellout_datetime:'2027-01-08T20:00:00Z'}],next:null};
  if(name==='get_option_quotes'&&args.instrument_ids.length===1&&args.instrument_ids[0]===id){
   await new Promise(resolve=>setTimeout(resolve,180));
   return {results:[{quote:{instrument_id:id,bid_price:'8.10',ask_price:'8.20',updated_at:'2027-01-04T14:39:59Z'}}]};
  }
  throw Error('Unexpected synthetic operation');
 };
 try{
  for(const invalid of [false,true]){
   let posts=0,claims=0;
   const context=await browser.newContext({serviceWorkers:'block'});
   try{
    await context.route('**/*',async route=>{
     const req=route.request(),url=new URL(req.url());
     if(url.origin!=='https://spy-smoke.invalid'||url.pathname!==SPY_SMOKE.path){await route.abort();return}
     const method=req.method();
     if(method==='POST'){
      posts++;
      if(invalid){await route.fulfill({status:200,contentType:'application/json',body:'invalid-json'});return}
     }
     const incoming=new Request(SPY_SMOKE.origin+SPY_SMOKE.path,{method,
      headers:{Origin:SPY_SMOKE.origin,'X-Requested-With':'SpyQuoteSmoke'}});
     const out=await handleSpyQuoteSmoke(incoming,env,{config:{...SPY_SMOKE,enabled:true},now:()=>now,
      verifyOwner:async()=>true,claimOnce:async()=>++claims===1,openBroker:async()=>fake});
     await route.fulfill({status:out.status,headers:Object.fromEntries(out.headers),body:await out.text()});
    });
    const page=await context.newPage();
    await page.goto('https://spy-smoke.invalid'+SPY_SMOKE.path);
    await page.evaluate(()=>{const b=document.getElementById('run');b.click();b.click();});
    await page.waitForFunction(()=>document.getElementById('elapsed')?.textContent.includes('ms'));
    assert.equal(await page.locator('#result').innerText(),invalid?'TEST_UNAVAILABLE_DO_NOT_RETRY':'FRESH_QUOTE_TRANSPORT_CONFIRMED');
    assert.equal(await page.getByRole('button',{name:'Run the one-time test'}).isDisabled(),true);
    const elapsed=await page.locator('#elapsed').innerText(),ms=Number(elapsed.match(/(\d+) ms/)[1]);
    assert(Number.isFinite(ms)&&ms>=0);if(!invalid){assert(ms>=150);assert.equal(claims,1);}
    assert.equal(posts,1);
   }finally{await context.close()}
  }
 }finally{await browser.close()}
});

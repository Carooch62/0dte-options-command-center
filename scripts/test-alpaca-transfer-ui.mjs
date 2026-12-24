// Run only with intercepted local assets and synthetic data, including the stock lookup.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {projectCandidates} from '../private-candidates.js';

export async function checkAlpacaTransfer(browser){
 const origin='https://0dte-options-command-center-test.h69htk56cq.workers.dev';
 const at=seconds=>new Date(Date.parse('2026-12-17T18:20:00Z')+seconds*1000).toISOString();
 const scan_id='test-42',generated_at=at(5),revision='sha256:'+'a'.repeat(64);
 const stock={scan_id,generated_at,market_session:'OPEN',option_route:'ALPACA_ON_DEMAND',
  candidates:[{ticker:'FIX',setup_qualified:true,direction:'UP',execution_state:'TRIGGERED',
   bar_end:at(0),bar_complete:true,price:100,chain_status:'NOT_SCANNED',chain_attempted:false,options:[],
   option_route:'ALPACA_ON_DEMAND',chain_stop_reason:'DEFERRED_TO_ALPACA_ON_DEMAND'}]};
 const batch=projectCandidates(stock,{environment:'isolated_test',includeStopReasons:true});
 const packet={format:'isolated-quote-packet-v1',revision,batch,health:{scan_id,generated_at,market_session:'OPEN',
  session_open_at:'2026-12-17T14:30:00Z',session_close_at:'2026-12-17T21:00:00Z'}};
 const source_commit='b'.repeat(40),expiry='2026-12-18',occ_symbol='FIX261218C00101000';
 const discovery={format:'alpaca-discovery-only-v1',source:'alpaca_indicative',research_only:true,
  quote_verification:'robinhood_on_demand_required',complete:true,
  contracts:[{occ_symbol,ticker:'FIX',expiry,side:'call',strike:101}],
  scan:{scan_id,generated_at,revision,source_commit,bar_end:at(0),ticker:'FIX',mode:'week',discovered_at:at(7)}};
 const id='22222222-2222-4222-8222-222222222101';
 const quote={format:'robinhood-research-v1',coverage_mode:'observations_only',accounts:[],bars:[],retrieved_at:at(13),
  observations:[{scan_id,received_at:at(12),instrument:{id,chain_symbol:'FIX',expiration_date:expiry,type:'call',
   strike_price:'101',state:'active',tradability:'tradable',trade_value_multiplier:100,sellout_datetime:'2026-12-18T20:45:00Z'},
   quote:{instrument_id:id,updated_at:at(11),bid_price:.24,ask_price:.26,bid_size:4,ask_size:6,delta:.4,theta:-.05,volume:25}}]};
 for(const width of [390,1280]){
  const page=await browser.newPage({viewport:{width,height:844},serviceWorkers:'block'});
  const errors=[],calls=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(req.method()==='GET'){
    if(req.url()===origin+'/data/isolated-quote-packet.json'){
     calls.push('packet');return route.fulfill({json:packet});
    }
    if(req.url()==='https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/'+source_commit+'/data/market-dashboard-today.json'){
     calls.push('stock');return route.fulfill({json:stock,headers:{'access-control-allow-origin':origin}});
    }
    if(url.origin===origin&&/^\/[\w-]+\.(js|html)$/.test(url.pathname))return route.fulfill({path:'.'+url.pathname});
    if(url.pathname==='/favicon.ico')return route.fulfill({status:204});
   }
   errors.push('Unexpected request');return route.abort();
  });
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date(at(10)));
  await page.goto(origin+'/alpaca-option-quote.html');
  const choose=async(locator,data)=>{
   const pending=page.waitForEvent('filechooser');
   await locator.click();
   await (await pending).setFiles({name:'sample.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  };
  const identities=page.locator('#alpaca-discovery-file'),quotes=page.locator('#manual-fallback-file');
  await page.locator('#load').click();
  const shortcut=page.getByRole('button',{name:'Use FIX'});
  await shortcut.waitFor();
  await page.locator('#manual-symbol').fill('OTHER');
  assert.ok(await identities.isDisabled()&&await quotes.isDisabled());
  await shortcut.click();
  await page.locator('#manual-expiry').selectOption('week');
  await choose(identities,discovery);
  await page.locator('#alpaca-discovery-result').filter({hasText:'1 discovery identities loaded'}).waitFor();
  assert.ok(await quotes.isDisabled());
  const pending=page.waitForEvent('download');
  await page.locator('#alpaca-download').click();
  const request=JSON.parse(await readFile(await (await pending).path(),'utf8'));
  assert.equal(request.candidates[0].options[0].contract_id,occ_symbol);
  await page.clock.setFixedTime(new Date(at(14)));
  await choose(quotes,quote);
  const result=page.locator('#manual-fallback-result');
  await result.filter({hasText:'1 matched the ask range'}).waitFor();
  await page.locator('#manual-symbol').fill('OTHER');
  assert.ok(await quotes.isDisabled());
  assert.doesNotMatch(await result.innerText(),/1 matched/);
  assert.deepEqual(calls,['packet','stock']);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('Isolated synthetic transfer passed at width '+width);
 }
}

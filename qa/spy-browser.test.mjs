import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {handleSpyQuoteSmoke} from '../spy-quote-smoke.js';
import {SPY_SMOKE} from '../spy-quote-smoke-config.js';

const run=promisify(execFile);
// CI uses the hosted Linux runner's Chrome. The only POST target is this loopback fixture.
test('Chrome renders SPY elapsed time exactly once on success and invalid JSON',{
 skip:process.env.GITHUB_ACTIONS!=='true'&&!process.env.CHROME_BIN,timeout:45000
},async t=>{
 const chrome=process.env.CHROME_BIN||'google-chrome';
 t.diagnostic((await run(chrome,['--version'])).stdout.trim());
 const page=await handleSpyQuoteSmoke(new Request(SPY_SMOKE.origin+SPY_SMOKE.path),{},{
  config:{...SPY_SMOKE,enabled:true},verifyOwner:async()=>true,now:()=>Date.parse('2027-01-04T14:40:00Z'),
  claimOnce:async()=>assert.fail('no claim'),openBroker:async()=>assert.fail('no broker')
 });
 const html=await page.text();
 const nonce=html.match(/<script nonce="([^"]+)">/)[1];
 // Preserve the response policy and the original script. Exercise two rapid clicks.
 const fixture=html+'<script nonce="'+nonce+'">const btn=document.getElementById("run");btn.click();btn.click();</script>';
 for(const invalid of [false,true]){
  let posts=0;
  const server=createServer((req,res)=>{
   if(req.url!=='/fixture')return res.writeHead(404).end();
   if(req.method==='GET')return res.writeHead(200,Object.fromEntries(page.headers)).end(fixture);
   posts++;
   if(req.method!=='POST'||req.headers['x-requested-with']!=='SpyQuoteSmoke')return res.writeHead(400).end();
   res.writeHead(200,{'Content-Type':'application/json'}).end(invalid?'invalid-json':
    JSON.stringify({status:'FRESH_QUOTE_TRANSPORT_CONFIRMED',ask_price:'DO_NOT_RENDER'}));
  });
  const dir=await mkdtemp(join(tmpdir(),'spy-chrome-'));
  try{
   await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
   const {stdout}=await run(chrome,['--headless','--disable-background-networking','--disable-gpu',
    '--no-first-run','--user-data-dir='+dir,'--virtual-time-budget=5000','--dump-dom',
    'http://127.0.0.1:'+server.address().port+'/fixture'],{timeout:18000});
   assert.equal(posts,1);
   assert.match(stdout,/<button [^>]*disabled/);
   assert.match(stdout,/<p id="elapsed">Browser elapsed time: \d+ ms/);
   const expected=invalid?'TEST_UNAVAILABLE_DO_NOT_RETRY':'FRESH_QUOTE_TRANSPORT_CONFIRMED';
   assert.ok(stdout.includes('<p id="result" role="status">'+expected+'</p>'));
   assert.doesNotMatch(stdout,/DO_NOT_RENDER/);
   t.diagnostic(expected+' rendered once with elapsed time');
  }finally{
   server.close();server.closeAllConnections();
   await rm(dir,{recursive:true,force:true,maxRetries:3});
  }
 }
});

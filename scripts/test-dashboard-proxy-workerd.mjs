// Exercise the real Worker Request constructor in a pre-redirect-error runtime.
// The pinned test binary supports through 2026-08-06; production uses 2026-09-28.
// Both precede the 2026-12-22 default. The upstream is a fixture; no network calls.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Miniflare} from 'miniflare';
const proxy=(await readFile(new URL('../dashboard-data-proxy.js',import.meta.url),'utf8'))
 .replace(/^export /gm,'');
const script=proxy+`
export default {
 async fetch(request) {
  const scenario=new URL(request.url).searchParams.get('scenario');
  return serveDashboardData(request,{
   now:()=>123,
   fetcher:async(url,options)=>{
    const outgoing=new Request(url,options);
    if(scenario==='redirect')return new Response(null,{status:302,headers:{Location:'https://example.invalid/'}});
    return new Response(JSON.stringify({redirect:outgoing.redirect,url:outgoing.url,method:outgoing.method}),{
     headers:{'Content-Type':'application/json'}
    });
   }
  });
 }
};`;
const mf=new Miniflare({modules:true,script,compatibilityDate:'2026-08-06',cf:false});
try{
 const ok=await mf.dispatchFetch('https://worker.test/data/market-dashboard-today.json');
 assert.equal(ok.status,200);
 assert.deepEqual(await ok.json(),{
  redirect:'manual',method:'GET',
  url:'https://raw.githubusercontent.com/Carooch62/0dte-options-command-center/main/data/market-dashboard-today.json?v=123'
 });
 const redirect=await mf.dispatchFetch('https://worker.test/data/market-dashboard.json?scenario=redirect');
 assert.equal(redirect.status,502);
 assert.equal(redirect.headers.get('Location'),null);
 assert.deepEqual(await redirect.json(),{error:'Dashboard data source redirected'});
 console.log('Worker proxy smoke passed in pre-redirect-error mode; redirects rejected.');
}finally{await mf.dispose();}

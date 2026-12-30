// Standalone synthetic-only preview. No production bindings or credentials.
import {runSyntheticScenario,scenarios} from './quote-bridge-preview-fixture.js';
const client="const scenarios=[\n ['fresh','Fresh matching quotes'],['missing_quote','Missing quote'],['stale_quote','Stale quote'],\n ['wrong_identity','Wrong contract identity'],['unqualified','Unqualified stock'],['route_disabled','Hosted route disabled']\n];\nconst buttons=document.getElementById('buttons'),result=document.getElementById('result');\nfor(const [id,label] of scenarios){\n const b=document.createElement('button');b.type='button';b.textContent=label;\n b.onclick=async()=>{result.textContent='Running synthetic check…';\n  try{const r=await fetch('/check?scenario='+encodeURIComponent(id),{method:'POST',headers:{'X-Requested-With':'SyntheticPreview'}});\n   const j=await r.json();result.textContent=JSON.stringify(j,null,2);\n  }catch{result.textContent='Preview check failed.';}\n };buttons.append(b);\n}\n";
const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
 '<title>Option bridge · synthetic preview</title><style>body{font:16px system-ui;background:#101826;color:#edf3ff;margin:0;padding:24px}main{max-width:720px;margin:auto}'+
 'h1{font-size:1.8rem}p{line-height:1.5}button{font:inherit;color:inherit;background:#24344a;border:1px solid #526780;border-radius:10px;padding:10px 14px;margin:4px;cursor:pointer}'+
 'section{background:#192538;border:1px solid #35475f;border-radius:14px;padding:16px;margin:16px 0}.tag{color:#9fe5bd;font-weight:700}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>'+
 '<script src="/client.js" defer></script></head><body><main><div class="tag">SYNTHETIC ONLY</div><h1>Option suggestion bridge preview</h1>'+
 '<p>This tests the draft Alpaca → Robinhood ranking flow with invented fixtures. There are no live prices, broker connections, orders, or production changes.</p>'+
 '<section><h2>Choose a scenario</h2><div id="buttons"></div></section><section><h2>Result</h2><pre id="result" role="status">Choose a scenario to run the local simulation.</pre></section></main></body></html>';
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
 'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"};
const respond=(body,status=200,type='application/json')=>new Response(body,{status,headers:{...headers,'Content-Type':type}});
export default {
 async fetch(request){
  const url=new URL(request.url);
  if(request.method==='GET'&&url.pathname==='/')return respond(html,200,'text/html; charset=utf-8');
  if(request.method==='GET'&&url.pathname==='/client.js')return respond(client,200,'text/javascript; charset=utf-8');
  if(request.method==='GET'&&url.pathname==='/health')return respond(JSON.stringify({synthetic:true,live_connection:false,provider_calls:0}));
  if(request.method==='POST'&&url.pathname==='/check'){
   const scenario=url.searchParams.get('scenario');
   if(request.headers.get('Origin')!==url.origin||request.headers.get('X-Requested-With')!=='SyntheticPreview'||!scenarios.includes(scenario))
    return respond(JSON.stringify({status:'INVALID_SCENARIO'}),400);
   const result=await runSyntheticScenario(scenario);
   return respond(JSON.stringify({synthetic:true,live_connection:false,provider_calls:0,scenario,...result},null,2));
  }
  return respond(JSON.stringify({status:'NOT_FOUND'}),404);
 }
};

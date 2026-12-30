// Fixed public-data allowlist. Never forward arbitrary URLs, query strings or credentials.
const repository='Carooch62/0dte-options-command-center';
const dataPath=/^\/data\/(market-dashboard|market-dashboard-today|market|scan-health|scan-history|scan-receipts|feedback|option-observations)\.json$/;
export function isDashboardDataPath(path){return typeof path==='string'&&dataPath.test(path);}
const headers={'Content-Type':'application/json','Cache-Control':'no-store, max-age=0','X-Content-Type-Options':'nosniff'};
export async function serveDashboardData(request,{fetcher=fetch,now=Date.now}={}){
 const path=new URL(request.url).pathname;
 const head=request.method==='HEAD';
 const fail=(status,body)=>new Response(head?null:JSON.stringify(body),{status,headers});
 if(!isDashboardDataPath(path))return fail(404,{error:'Unknown dashboard data file'});
 if(!['GET','HEAD'].includes(request.method))return fail(405,{error:'Read-only endpoint'});
 try{
  const upstream=await fetcher(`https://raw.githubusercontent.com/${repository}/main${path}?v=${now()}`,{
   method:request.method,redirect:'manual',cf:{cacheTtl:0},signal:AbortSignal.timeout(15000)
  });
  // Manual mode works on older Worker compatibility dates. Never relay a
  // redirect or its Location header to the browser.
  if(upstream.status>=300&&upstream.status<400){
   try{await upstream.body?.cancel();}catch{}
   return fail(502,{error:'Dashboard data source redirected'});
  }
  return new Response(head?null:upstream.body,{status:upstream.status,headers});
 }catch{return fail(502,{error:'Dashboard data source unavailable'});}
}

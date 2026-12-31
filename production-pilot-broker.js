// Private, one-shot pilot transport. Never refreshes or stores credentials or quotes.
const MCP='https://agent.robinhood.com/mcp/trading';
const names=['get_option_chains','get_option_instruments','get_option_quotes'];
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const validId=value=>typeof value==='string'&&uuid.test(value);
const num=v=>typeof v==='number'||typeof v==='string'&&v.trim()!==''?Number(v):NaN;
const check=(now,deadline)=>{if(!Number.isFinite(deadline)||now()>=deadline)throw Error('Pilot expired');};
async function boundedText(response,max){
 if(Number(response.headers.get('content-length'))>max||!response.body)throw Error('Invalid response');
 const reader=response.body.getReader(),decoder=new TextDecoder();let n=0,out='';
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>max)throw Error('Response too large');out+=decoder.decode(value,{stream:true});}return out+decoder.decode();}
 finally{await reader.cancel().catch(()=>{});}
}
function resultData(result){
 if(result?.structuredContent)return result.structuredContent.data??result.structuredContent;
 for(const item of result?.content||[])if(item.type==='text'){try{const d=JSON.parse(item.text);return d.data??d;}catch{}}
 throw Error('Unsupported provider response');
}
export async function openPilotBroker(env,deadline,now=Date.now,fetcher=fetch,tokenPath='/pilot-read-token'){
 if(!['/pilot-read-token','/spy-smoke-read-token'].includes(tokenPath))throw Error('Invalid token path');
 check(now,deadline);
 if(!env.ROBINHOOD_COORDINATOR)throw Error('Existing connection required');
 const owner=env.ROBINHOOD_COORDINATOR.get(env.ROBINHOOD_COORDINATOR.idFromName('private-robinhood-owner'));
 const tokenResponse=await owner.fetch('https://credentials'+tokenPath,{method:'POST'});
 check(now,deadline);
 if(!tokenResponse.ok)throw Error('Existing connection required');
 const saved=await tokenResponse.json();
 if(typeof saved.access_token!=='string'||!Number.isFinite(saved.expires_at)||saved.expires_at<=now()+120000)throw Error('Existing connection expired');
 const token=saved.access_token;let session=null,failed=false,calls=0,quoted=false;
 async function request(body,notification=false){
  check(now,deadline);
  if(failed||++calls>100)throw Error('Pilot request limit');
  try{
   const response=await fetcher(MCP,{method:'POST',redirect:'manual',headers:{
    Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json, text/event-stream',
    ...(body.method!=='initialize'?{'MCP-Protocol-Version':'2025-03-26'}:{}),...(session?{'Mcp-Session-Id':session}:{})
   },body:JSON.stringify(body),signal:AbortSignal.timeout(Math.max(1,Math.min(15000,deadline-now())))});
   check(now,deadline);
   if(response.status>=300&&response.status<400){try{await response.body?.cancel();}catch{}throw Error('Provider redirect blocked');}
   if(!response.ok)throw Error('Provider request failed');
   session=response.headers.get('Mcp-Session-Id')||session;
   if(notification)return null;
   const raw=await boundedText(response,2000000);check(now,deadline);
   let message;
   if(response.headers.get('Content-Type')?.includes('text/event-stream')){
    const events=raw.split(/\r?\n\r?\n/).map(e=>e.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n')).filter(Boolean).map(JSON.parse);
    message=events.find(x=>x.id===body.id&&('result' in x||'error' in x));
   }else message=JSON.parse(raw);
   if(!message||message.id!==body.id||message.error||message.result?.isError)throw Error('Provider request failed');
   return message.result;
  }catch(e){failed=true;throw e;}
 }
 const rpc=(method,params={})=>request({jsonrpc:'2.0',id:crypto.randomUUID(),method,params});
 const init=await rpc('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'0DTE One-shot Owner Pilot',version:'1'}});
 if(init?.protocolVersion!=='2025-03-26')throw Error('Unsupported provider protocol');
 await request({jsonrpc:'2.0',method:'notifications/initialized'},true);
 const found=new Set(),seen=new Set();let cursor;
 for(let n=0;n<5;n++){
  const result=await rpc('tools/list',cursor?{cursor}:{});
  if(!Array.isArray(result?.tools))throw Error('Incomplete tool list');
  for(const tool of result.tools)if(names.includes(tool.name))found.add(tool.name);
  if(names.every(x=>found.has(x)))break;
  cursor=result.nextCursor;if(!cursor)break;
  if(typeof cursor!=='string'||seen.has(cursor))throw Error('Invalid tool cursor');seen.add(cursor);
 }
 if(!names.every(x=>found.has(x)))throw Error('Required read-only tools unavailable');
 return async(name,args)=>{
  check(now,deadline);
  if(failed||!names.includes(name))throw Error('Unsupported pilot operation');
  if(name==='get_option_quotes'){
   const ids=args?.instrument_ids;
   if(quoted||!Array.isArray(ids)||ids.length<1||ids.length>20||new Set(ids).size!==ids.length||ids.some(x=>!validId(x)))throw Error('Invalid quote request');
   quoted=true;
  }
  try{return resultData(await rpc('tools/call',{name,arguments:args}));}
  catch(e){failed=true;throw e;}
 };
}

// Require an explicit terminal cursor and an exact, standard equity identity.
export async function resolvePilotContracts(contracts,call,now=Date.now){
 if(!Array.isArray(contracts)||!contracts.length||contracts.length>20)throw Error('Invalid cohort');
 const chains=new Map(),used=new Map(),out=[];
 for(const c of contracts){
  if(!chains.has(c.ticker)){
   const d=await call('get_option_chains',{underlying_symbol:c.ticker});
   // get_option_chains documents a full chain list (no pagination). Require
   // standard equity chain metadata, including no cash component, before use.
   if(!Array.isArray(d?.chains)||d.chains.length>8||d.next||d.chains.some(x=>
      !validId(x?.id)||x.symbol!==c.ticker||!Array.isArray(x.expiration_dates)||
      typeof x.can_open_position!=='boolean'||!Object.hasOwn(x,'cash_component')||
      !Array.isArray(x.underlying_instruments)||!Number.isFinite(num(x.trade_value_multiplier))))throw Error('Incomplete chains');
   const standard=d.chains.filter(x=>x.can_open_position&&x.cash_component===null&&
    num(x.trade_value_multiplier)===100&&x.underlying_instruments.length===1&&
    x.underlying_instruments[0]?.symbol===c.ticker);
   chains.set(c.ticker,standard);
  }
  const matches=new Map();
  for(const chain of chains.get(c.ticker).filter(x=>x.expiration_dates.includes(c.expiry))){
   let cursor=null;const seen=new Set();let pages=0;
   do{
    const d=await call('get_option_instruments',{chain_id:chain.id,expiration_dates:c.expiry,strike_price:String(c.strike),type:c.side,state:'active',...(cursor?{cursor}:{})});
    // The provider schema makes next optional and documents empty as the last
    // page. Reject non-string cursors; follow every nonempty cursor verbatim.
    if(!Array.isArray(d?.instruments)||d.instruments.length>100||
       !(d.next==null||typeof d.next==='string'))throw Error('Incomplete instrument page');
    for(const i of d.instruments){
     if(i?.chain_id!==chain.id||i.chain_symbol!==c.ticker||i.expiration_date!==c.expiry||
        i.type!==c.side||num(i.strike_price)!==num(c.strike)||!validId(i.id)||i.underlying_type!=='equity'||
        num(i.trade_value_multiplier)!==100||i.state!=='active'||i.tradability!=='tradable'||
        !(Date.parse(i.sellout_datetime)>now())||(Object.hasOwn(i,'adjusted')&&i.adjusted!==false)||
        (i.root_symbol!=null&&i.root_symbol!==c.ticker)||
        (i.occ_symbol!=null&&i.occ_symbol!==c.occ_symbol))throw Error('Nonstandard or mismatched instrument');
     const safe=Object.fromEntries(['id','chain_id','chain_symbol','expiration_date','type','strike_price','trade_value_multiplier','state','tradability','sellout_datetime','underlying_type'].map(k=>[k,i[k]]));
     if(matches.has(i.id)&&JSON.stringify(matches.get(i.id))!==JSON.stringify(safe))throw Error('Conflicting instrument');
     matches.set(i.id,safe);
    }
    cursor=d.next||null;if(cursor!==null&&(seen.has(cursor)||++pages>=5))throw Error('Incomplete instrument pagination');
    if(cursor)seen.add(cursor);
   }while(cursor!==null);
  }
  if(matches.size!==1)throw Error('Ambiguous or missing instrument');
  const instrument=[...matches.values()][0],key=JSON.stringify(c);
  if(used.has(instrument.id)&&used.get(instrument.id)!==key)throw Error('Reused instrument identity');
  used.set(instrument.id,key);out.push({contract:c,status:'EXACT_METADATA_MATCH',instrument});
 }
 return out;
}

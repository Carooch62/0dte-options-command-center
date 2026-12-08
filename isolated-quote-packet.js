// Public test packets only. Resolve one commit before reading either dependent
// file. This module never uses broker state, secrets or request-supplied paths.
import {validateBatch} from './private-candidates.js';
const root='Carooch62/0dte-options-command-center';
const ref=`https://api.github.com/repos/${root}/git/ref/heads/test/post-20261119`;
const validSha=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
const stamp=value=>typeof value==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/.test(value)?Date.parse(value):NaN;
const clockLimit=8*60000, positiveCacheMs=30_000, failureCacheMs=10_000;

async function json(fetcher,url,limit){
 const res=await fetcher(url,{headers:{Accept:'application/json','User-Agent':'0DTE-isolated-preview'},
  redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!res?.ok||!res.body||Number(res.headers.get('content-length'))>limit)throw Error('Public packet input unavailable');
 const reader=res.body.getReader(), decoder=new TextDecoder();
 let size=0,text='';
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   size+=value.byteLength;if(size>limit)throw Error('Public packet input too large');
   text+=decoder.decode(value,{stream:true});
  }
  return JSON.parse(text+decoder.decode());
 }finally{await reader.cancel().catch(()=>{});}
}
export function createIsolatedPacketReader(fetcher,now=Date.now){
 let ready=null, failedUntil=0, inFlight=null, latest=null;
 function accepts(packet,time){
  const generated=stamp(packet?.health?.generated_at),close=stamp(packet?.health?.session_close_at);
  return Number.isFinite(generated)&&Number.isFinite(close)&&generated<=time&&time-generated<=clockLimit&&time<close;
 }
 async function read(){
  const head=await json(fetcher,ref,8192);
  const sha=head?.object?.sha;
  if(!validSha(sha)||head?.ref!=='refs/heads/test/post-20261119'||head.object.type!=='commit')throw Error('Invalid isolated ref');
  const at=`https://raw.githubusercontent.com/${root}/${sha}/data/`;
  const [health,raw]=await Promise.all([json(fetcher,at+'scan-health.json',64*1024),json(fetcher,at+'candidate-quote-batch.json',128*1024)]);
  const b=validateBatch(raw);
  const generated=stamp(health?.generated_at), open=stamp(health?.session_open_at),close=stamp(health?.session_close_at);
  if(health?.market_session!=='OPEN'||b.market_session!=='OPEN'||b.environment!=='isolated_test'||
   !/^test-[A-Za-z0-9_-]+$/.test(health.scan_id||'')||b.scan_id!==health.scan_id||stamp(b.generated_at)!==generated||
   !Number.isFinite(open)||!Number.isFinite(close)||!(open<=generated&&generated<close))throw Error('Mismatched isolated publication');
  const packet={format:'isolated-quote-packet-v1',revision:sha,
   health:{scan_id:health.scan_id,market_session:'OPEN',generated_at:health.generated_at,session_open_at:health.session_open_at,session_close_at:health.session_close_at},
   batch:b};
  if(!accepts(packet,now())||(latest&&(generated<latest.at||generated===latest.at&&health.scan_id!==latest.id)))throw Error('Stale isolated publication');
  latest={at:generated,id:health.scan_id};
  return packet;
 }
 return async function current(){
  const time=now();
  if(ready&&time<ready.until&&accepts(ready.packet,time))return ready.packet;
  if(time<failedUntil)throw Error('Isolated packet temporarily unavailable');
  if(!inFlight)inFlight=read().then(packet=>{ready={packet,until:now()+positiveCacheMs};return packet;})
    .catch(error=>{failedUntil=now()+failureCacheMs;throw error;}).finally(()=>{inFlight=null;});
  return inFlight;
 };
}

// One atomically published public test file. No broker state, secrets, or
// request-supplied paths are used here. The public ref is a bounded fallback.
import {validateBatch} from './private-candidates.js';
const root='Carooch62/0dte-options-command-center';
const source=`https://raw.githubusercontent.com/${root}/test/post-20261119/data/isolated-quote-publication.json`;
const refSource=`https://api.github.com/repos/${root}/git/ref/heads/test/post-20261119`;
const immutableSource=sha=>`https://raw.githubusercontent.com/${root}/${sha}/data/isolated-quote-publication.json`;
const stamp=value=>typeof value==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/.test(value)?Date.parse(value):NaN;
const clockLimit=8*60000, positiveCacheMs=30_000, failureCacheMs=10_000, lagCheckMs=5*60_000, refRetryMs=60_000, fallbackTimeoutMs=1500;

class PacketUnavailable extends Error {
 constructor(code){super(code==='STALE'?'Stale isolated publication':'Isolated packet unavailable');this.code=code;}
}
export const isolatedPacketFailureCode=error=>error instanceof PacketUnavailable?error.code:'UNAVAILABLE';
async function json(fetcher,url,limit,label,timeout=8000){
 try{return await readJson(fetcher,url,limit,label,timeout);}catch(error){
  if(error instanceof PacketUnavailable)throw error;
  throw new PacketUnavailable(label+'_FETCH');
 }
}
async function readJson(fetcher,url,limit,label,timeout){
 // Older Workers compatibility dates reject redirect:'error' before fetch.
 // Manual mode plus the 2xx check below rejects redirects without following them.
 const res=await fetcher(url,{headers:{Accept:'application/json','User-Agent':'0DTE-isolated-preview'},
  redirect:'manual',signal:AbortSignal.timeout(timeout)});
 if(!res?.ok){
  const suffix=({301:'REDIRECT',302:'REDIRECT',303:'REDIRECT',307:'REDIRECT',308:'REDIRECT',403:'FORBIDDEN',404:'NOT_FOUND',429:'RATE_LIMIT'})[res?.status]??'HTTP';
  throw new PacketUnavailable(label+'_'+suffix);
 }
 if(!res.body||Number(res.headers.get('content-length'))>limit)throw new PacketUnavailable(label+'_BODY');
 const reader=res.body.getReader(), decoder=new TextDecoder();
 let size=0,text='';
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   size+=value.byteLength;if(size>limit)throw Error('Public packet input too large');
   text+=decoder.decode(value,{stream:true});
  }
  return JSON.parse(text+decoder.decode());
 }catch{throw new PacketUnavailable(label+'_BODY');}
 finally{try{reader.releaseLock();}catch{}}
}
export function createIsolatedPacketReader(fetcher,now=Date.now){
 let ready=null, failure=null, latest=null, nextRefCheck=-Infinity;
 function accepts(packet,time){
  const generated=stamp(packet?.health?.generated_at),close=stamp(packet?.health?.session_close_at);
  return Number.isFinite(generated)&&Number.isFinite(close)&&generated<=time&&time-generated<=clockLimit&&time<close;
 }
 async function read(url,timeout){
  const artifact=await json(fetcher,url,192*1024,'PUBLICATION_READ',timeout);
  if(artifact?.format!=='isolated-quote-publication-v1')throw new PacketUnavailable('PUBLICATION_INVALID');
  const {health,batch:raw}=artifact;
  let b;
  try{b=validateBatch(raw);}catch{throw new PacketUnavailable('BATCH_INVALID');}
  const generated=stamp(health?.generated_at), open=stamp(health?.session_open_at),close=stamp(health?.session_close_at);
  if(health?.market_session!=='OPEN'||b.market_session!=='OPEN'||b.environment!=='isolated_test'||
   !/^test-[A-Za-z0-9_-]+$/.test(health.scan_id||'')||b.scan_id!==health.scan_id||stamp(b.generated_at)!==generated||
   !Number.isFinite(open)||!Number.isFinite(close)||!(open<=generated&&generated<close))throw new PacketUnavailable('PAIR_INVALID');
  const content=new TextEncoder().encode(JSON.stringify(artifact));
  const digest=await crypto.subtle.digest('SHA-256',content);
  const revision='sha256:'+Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
  const packet={format:'isolated-quote-packet-v1',revision,
   health:{scan_id:health.scan_id,market_session:'OPEN',generated_at:health.generated_at,session_open_at:health.session_open_at,session_close_at:health.session_close_at},
   batch:b};
  if(!accepts(packet,now())||(latest&&generated===latest.at&&health.scan_id!==latest.id))throw new PacketUnavailable('STALE');
  if(latest&&generated<latest.at){
   const error=new PacketUnavailable('STALE');
   error.olderPublication=true;
   throw error;
  }
  return packet;
 }
 async function resolve(){
  let packet, primaryError;
  try{packet=await read(source);}catch(error){primaryError=error;}
  const time=now(),primaryPacket=packet;
  // A scan published late in the previous five-minute bar can still be
  // younger than five minutes when the next bar's scan is already available.
  // Allow one cache interval for publication, then use the same bounded ref
  // check as an aging packet. No timer, extra provider call or clock reset.
  const boundary=Math.floor(time/lagCheckMs)*lagCheckMs;
  const published=stamp(packet?.health.generated_at);
  const behind=packet
   ? time-published>=lagCheckMs || (published<boundary && time-boundary>=positiveCacheMs)
   : primaryError?.code==='STALE';
  if(behind&&time>=nextRefCheck){
   nextRefCheck=time+refRetryMs;
   try{
    const ref=await json(fetcher,refSource,8*1024,'TEST_REF',fallbackTimeoutMs);
    const sha=ref?.object?.sha;
    if(ref?.ref==='refs/heads/test/post-20261119'&&ref.object?.type==='commit'&&/^[a-f0-9]{40}$/.test(sha)){
     const newer=await read(immutableSource(sha),fallbackTimeoutMs);
     if(!packet||stamp(newer.health.generated_at)>stamp(packet.health.generated_at))packet=newer;
    }
   }catch{/* An unavailable public ref must not replace a usable atomic packet. */}
  }
  // The branch can still lag a pinned result after the 30 s cache expires.
  // During the ref cooldown keep only that already-validated, newer packet.
  // Never mask a transport, schema or identity error, or extend freshness.
  if(!packet&&primaryError?.olderPublication&&ready?.pinned&&time<nextRefCheck
     &&accepts(ready.packet,now()))packet=ready.packet;
  if(!packet)throw primaryError;
  const generated=stamp(packet.health.generated_at);
  if(!accepts(packet,now())||(latest&&(generated<latest.at||generated===latest.at&&packet.health.scan_id!==latest.id)))throw new PacketUnavailable('STALE');
  latest={at:generated,id:packet.health.scan_id};
  return {packet,pinned:packet!==primaryPacket};
 }
 return async function current(){
  const time=now();
  if(ready&&time<ready.until&&accepts(ready.packet,time))return ready.packet;
  if(failure&&time<failure.until)throw new PacketUnavailable(failure.code);
  // A Worker request owns its pending network I/O. Cache only settled values.
  try{
   const {packet,pinned}=await resolve();
   ready={packet,pinned,until:pinned?Math.min(now()+positiveCacheMs,nextRefCheck):now()+positiveCacheMs};
   failure=null;
   return packet;
  }catch(error){
   failure={code:isolatedPacketFailureCode(error),until:now()+failureCacheMs};
   throw error;
  }
 };
}

// Public scanner identities only. Never reads broker credentials or observations.
import {readFile,writeFile,rename,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {makeWatchQuoteSnapshot} from '../watch-quote-pilot.js';
import {projectCandidates} from '../private-candidates.js';
export async function writeIsolatedPublication(directory,batch){
 const target=resolve(directory,'isolated-quote-publication.json'),temporary=target+'.tmp';
 try{
  const h=JSON.parse(await readFile(resolve(directory,'scan-health.json'),'utf8'));
  if(h?.market_session!=='OPEN'||batch?.market_session!=='OPEN'||batch?.environment!=='isolated_test'||
    !/^test-[A-Za-z0-9_-]+$/.test(h.scan_id||'')||h.scan_id!==batch.scan_id||
    !Number.isFinite(Date.parse(h.generated_at))||Date.parse(h.generated_at)!==Date.parse(batch.generated_at))throw Error('Mismatched public scan inputs');
  const health={scan_id:h.scan_id,market_session:h.market_session,generated_at:h.generated_at,
   session_open_at:h.session_open_at,session_close_at:h.session_close_at};
  const payload=JSON.stringify({format:'isolated-quote-publication-v1',health,batch});
  if(Buffer.byteLength(payload)>192*1024)throw Error('Isolated publication exceeds bounded loader');
  await writeFile(temporary,payload);await rename(temporary,target);
  return true;
 }catch{await rm(temporary,{force:true});await rm(target,{force:true});return false;}
}
export async function writeCandidateBatch(directory='data'){
 const pilotTarget=resolve(directory,'watch-quote-batch.json'),pilotTemporary=pilotTarget+'.tmp';
 const target=resolve(directory,'candidate-quote-batch.json'),temporary=target+'.tmp';
 try{
  const snapshot=JSON.parse(await readFile(resolve(directory,'market-dashboard.json'),'utf8'));
  const {trigger_stops,...batch}=projectCandidates(snapshot,process.env.ISOLATED_TEST==='true'?{includeStopReasons:true,environment:'isolated_test',source:'test/post-20261119 / market-dashboard.json'}:{}),pilot=makeWatchQuoteSnapshot(snapshot);
  const pilotJson=JSON.stringify(pilot);if(Buffer.byteLength(pilotJson)>65536)throw Error('Pilot batch exceeds bounded loader');
  await writeFile(pilotTemporary,pilotJson);await rename(pilotTemporary,pilotTarget);
  await writeFile(temporary,JSON.stringify(batch));await rename(temporary,target);
  if(process.env.ISOLATED_TEST==='true')await writeIsolatedPublication(directory,{...batch,trigger_stops});
  return {status:'AVAILABLE',included_contracts:batch.included_contracts,generated_at:batch.generated_at};
 }catch{
  if(process.env.ISOLATED_TEST==='true'){
   const path=resolve(directory,'isolated-quote-publication.json');
   await rm(path+'.tmp',{force:true});await rm(path,{force:true});
  }
  await rm(pilotTemporary,{force:true});await rm(pilotTarget,{force:true});await rm(temporary,{force:true});await rm(target,{force:true});
  return {status:'UNAVAILABLE',reason:'Retained scanner snapshot is missing or invalid; no quote-check batch published.'};
 }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log(JSON.stringify(await writeCandidateBatch(process.argv[2])));


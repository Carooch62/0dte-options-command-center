// One in-memory session. Caller supplies trusted published snapshots and explicit
// observation requests. No timers, provider credentials or automatic polling.
import {entryTrigger,captureEntry} from './adaptive-entry.mjs';
import {openStudy} from './adaptive-checkpoints.mjs';

export function validationSession({start,entryStop,stop,read,clock=Date.now}){
 if(![start,entryStop,stop].every(Number.isSafeInteger)||start>=entryStop||
    entryStop-start>30*60000||stop-start>45*60000||stop-entryStop<15*60000||
    typeof read!=='function')throw Error('Invalid study limits');
 const seen=new Set(),observed=new Set();
 let busy=false,spent=false,study=null,latest=-Infinity;
 function allowed(until){
  const t=clock();
  if(!(t>=start&&t<until&&t>=latest))throw Error('Outside authorized window');
  latest=t;
  return t;
 }
 async function examine(snapshot){
  if(busy||spent)throw Error('Study busy or entry consumed');
  const now=allowed(entryStop),scan=structuredClone(snapshot),results=[];
  const generated=Date.parse(scan.generated_at);
  if(!(generated>=start&&generated<=now))return [{status:'OUTSIDE_SCAN_WINDOW'}];
  if(Date.parse(scan.session_close_at)<=now+15*60000)return [{status:'INSUFFICIENT_TIME'}];
  if(observed.has(scan.scan_id))return [];
  observed.add(scan.scan_id);
  busy=true;
  try{
   for(const {ticker} of scan.candidates){
    if(seen.size>=5||spent||clock()>=entryStop)break;
    let trigger;
    try{trigger=entryTrigger(scan,ticker,allowed(entryStop));}catch{continue;}
    const key=JSON.stringify([ticker,trigger.side,trigger.bar]);
    if(seen.has(key))continue;
    seen.add(key);
    const guarded=async(name,args)=>{
     const t=allowed(entryStop);
     if(spent||t+15*60000>=Date.parse(scan.session_close_at))throw Error('Window closed');
     if(name==='get_option_quotes')spent=true;
     return read(name,args);
    };
    try{
     const record=await captureEntry(scan,ticker,guarded,clock);
     allowed(entryStop);
     if(record.status==='OBSERVED_ONLY'){
      if(!spent||Date.parse(record.received_at)+15*60000>=Date.parse(record.deadline))
       throw Error('Incomplete follow-up window');
      study=openStudy(record,clock);
     }
     results.push({ticker,record});
    }catch{results.push({ticker,status:spent?'ENTRY_FAILED':'METADATA_FAILED'});}
   }
   return results;
  }finally{busy=false;}
 }
 async function checkpoint(minutes){
  if(!study||busy)throw Error('No available entry');
  allowed(stop);
  busy=true;
  try{
   const report=await study.capture(minutes,(name,args)=>{allowed(stop);return read(name,args);});
   allowed(stop);
   return report;
  }finally{busy=false;}
 }
 return {examine,checkpoint,plan:()=>study?.report().observations.map(({key,from,to})=>
  ({key,from,to:new Date(Math.min(Date.parse(to),stop-1)).toISOString()}))??[]};
}

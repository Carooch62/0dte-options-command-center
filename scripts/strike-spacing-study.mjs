// Offline, single underlying, one side, 1–7 DTE. No candidate or quote output.
// Input must contain the full standard strike grids BEFORE near-ATM filtering.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

function units(value){
 const s=String(value);
 if(!['string','number'].includes(typeof value)||!/^\d{1,6}(\.\d{1,6})?$/.test(s)||Number(value)<=0)
  throw Error('Expected a positive price with at most six decimal places');
 return Math.round(Number(value)*1e6);
}

export function study({price,side,complete,grids}){
 if(complete!==true||!['put','call'].includes(side)||!Array.isArray(grids)||!grids.length||grids.length>7)
  throw Error('Expected complete weekly grids for one side');
 const spot=units(price),days=new Set();
 const rows=grids.map(({dte,strikes})=>{
  if(!Number.isInteger(dte)||dte<1||dte>7||days.has(dte)||!Array.isArray(strikes)||!strikes.length)
   throw Error('Missing or ambiguous expiry');
  days.add(dte);
  const sorted=Array.from(strikes,units).sort((a,b)=>a-b);
  if(new Set(sorted).size!==sorted.length||sorted.some(k=>k%1000))throw Error('Invalid strike grid');
  return sorted;
 });
 const baseline=rows.reduce((n,row)=>n+row.filter(k=>100*Math.abs(k-spot)<=3*spot).length,0);
 const result=(reason,added=0)=>({study:'spacing-v1',reason,baseline,added,
  eligibility_effect:'NONE',ranking_effect:'NONE',quote_verified:false});
 // Never expand if another expiration already supplies a strict identity.
 if(baseline)return result('STRICT_AVAILABLE');
 if(spot>=10e6)return result('OUT_OF_SCOPE');
 let best=null,tied=false;
 for(const row of rows){
  const hi=row.findIndex(k=>k>spot);
  if(hi<1)return result('UNBRACKETED');
  const gap=row[hi]-row[hi-1];
  // Require both adjacent steps to confirm the gap is not a missing strike.
  if(hi<2||hi+1>=row.length||row[hi-1]-row[hi-2]!==gap||row[hi+1]-row[hi]!==gap)
   return result('UNCERTAIN_SPACING');
  const distance=side==='put'?spot-row[hi-1]:row[hi]-spot;
  if(distance*2>gap||100*distance>5*spot)continue;
  if(best===null||distance<best){best=distance;tied=false;}
  else if(distance===best)tied=true;
 }
 if(tied)return result('AMBIGUOUS_EXPIRY');
 return best===null?result('OUTSIDE_LIMIT'):result('SHADOW_ONLY',1);
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const input=JSON.parse(readFileSync(0,'utf8'));
 console.log(JSON.stringify(study(input)));
}

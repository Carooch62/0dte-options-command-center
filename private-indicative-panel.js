// Separate private, explicitly estimated research lane. No fetch on render or refresh.
import {dataStatus} from './dashboard-logic.js';
export function mountIndicativeEstimatePanel(board,context){
 if(!board||location.origin!=='https://0dte-options-command-center.h69htk56cq.workers.dev')return {update(){}};
 const panel=document.createElement('details');panel.className='panel';panel.style.margin='0.75rem 0';
 const summary=document.createElement('summary');summary.textContent='Temporary private option estimates · not verified';
 const note=document.createElement('p');note.className='smallnote';note.textContent='Alpaca indicative prices are modified estimates, not broker quotes. The main Matching contracts only filter remains unchanged. This optional review uses your current estimated ask range and expiration, and never creates a trade signal or alert.';
 const access=document.createElement('a');access.href='/private/plaid/indicative-estimates';access.textContent='Sign in to private estimates';access.className='smallnote';access.style.display='block';access.style.marginBottom='0.5rem';
 const label=document.createElement('label');label.textContent='Triggered or setup-qualified stock: ';
 const select=document.createElement('select');select.setAttribute('aria-label','Stock for indicative research');label.append(select);
 const button=document.createElement('button');button.type='button';button.textContent='Check estimates for selected stock';
 const status=document.createElement('p');status.className='smallnote';status.setAttribute('role','status');
 panel.append(summary,note,access,label,button,status);board.before(panel);
 let current=null,pending=false,result=null,priorTicker='';
 const key=(d,t)=>JSON.stringify([d?.data?.scan_id,d?.data?.generated_at,t,d?.mode,d?.min,d?.max,d?.theta]);
 function wipe(text=''){result=null;status.textContent=text;}
 function available(d){return (d?.data?.candidates||[]).filter(x=>x.bar_complete===true&&(x.trigger_crossed===true||x.setup_qualified===true)&&['UP','DOWN'].includes(x.direction)&&!dataStatus(x,d.data));}
 function fresh(d){return d&&!d.failed&&['today','week'].includes(d.mode)&&['off','prefer'].includes(d.theta)&&Number.isFinite(d.min)&&Number.isFinite(d.max)&&d.min>=0&&d.max>=d.min;}
 function update(){
  const d=context(),rows=fresh(d)?available(d):[],ticker=select.value||priorTicker;
  if(JSON.stringify(rows.map(x=>x.ticker))!==JSON.stringify([...select.options].map(o=>o.value))){
   select.replaceChildren(...rows.map(x=>{const o=document.createElement('option');o.value=x.ticker;o.textContent=x.ticker+' '+x.direction+(x.setup_qualified?' · setup qualified':' · unqualified level crossing');return o;}));
   if(rows.some(r=>r.ticker===ticker))select.value=ticker;
  }
  priorTicker=select.value;const next=key(d,select.value);
  if(next!==current){current=next;wipe();}
  if(result&&Date.now()>result.validUntil)wipe('Estimate expired. Request a new one if needed.');
  button.disabled=pending||!rows.length||!fresh(d);
  if(!pending&&!result&&!status.textContent){
   if(!fresh(d))status.textContent='Requires a fresh scan, 0 or 1–7 DTE, valid range, and no hard theta cap (theta is unverified).';
   else if(!rows.length)status.textContent='No fresh trigger/setup candidate for estimate review.';
  }
 }
 select.addEventListener('change',()=>{wipe();update();});
 button.addEventListener('click',async()=>{
  update();if(button.disabled)return;
  const d=context(),ticker=select.value,requestKey=current;pending=true;wipe('Checking estimated prices…');update();
  const controller=new AbortController(),deadline=setTimeout(()=>controller.abort(),35000);
  try{
   const response=await fetch('/private/plaid/indicative-estimates',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'manual',signal:controller.signal,headers:{'Content-Type':'application/json','X-Requested-With':'PrivateIndicativeResearch'},body:JSON.stringify({ticker,mode:d.mode,scan_id:d.data.scan_id,generated_at:d.data.generated_at,ask_min:d.min,ask_max:d.max})});
   if(requestKey!==key(context(),select.value))return;
   if(response.type==='opaqueredirect'||response.redirected||response.status===401||response.status===403||(response.status>=300&&response.status<400)){wipe('Private sign-in required. Tap Sign in to private estimates, return here, then try again.');return;}
   if(response.headers.get('Content-Type')?.toLowerCase().includes('text/html')){wipe('Private sign-in or browser access page returned. Tap Sign in to private estimates and retry.');return;}
   if(response.status===404){wipe('Temporary estimate lane is not enabled.');return;}
   const p=await response.json();
   if(requestKey!==key(context(),select.value))return;
   if(p.source==='ALPACA_INDICATIVE_ESTIMATES'&&p.verified_match===false&&p.research_only===true&&p.scan_id===d.data.scan_id&&p.generated_at===d.data.generated_at&&p.ticker===ticker&&p.mode===d.mode&&p.top){
    const o=p.top,now=Date.now(),at=Date.parse(o.estimated_at),row=d.data.candidates.find(x=>x.ticker===ticker);
    if(!Number.isFinite(at)||at>now||now-at>60000||dataStatus(row,d.data,now)||o.estimated_ask<d.min||o.estimated_ask>d.max){wipe('Estimate expired or filters changed.');return;}
    const validUntil=Math.min(at+60000,Date.parse(d.data.generated_at)+480000,Date.parse(row.bar_end)+480000,Date.parse(d.data.session_close_at)-1);
    if(!(validUntil>=now)){wipe('Estimate expired.');return;}
    result={validUntil};
    status.textContent='Top observed indicative estimate · '+o.ticker+' '+o.expiry+' $'+o.strike+' '+o.side.toUpperCase()+' · estimated ask $'+o.estimated_ask.toFixed(2)+' · '+p.observed+'/'+p.identified+' estimates available. Not an actual market ask, verified match, or purchase instruction. Check the contract in Robinhood.';
   }else if(p.status==='NO_ESTIMATED_MATCH')wipe('No observed estimate matched this range. Actual broker pricing is not checked.');
   else if(p.status==='CURRENT_STOCK_SETUP_REQUIRED')wipe('Stock snapshot changed or expired. Check data before trying another fresh stock.');
   else if(p.status==='CONFIGURATION_REQUIRED')wipe('The private estimate credentials are not configured.');
   else if(p.status==='NO_CONTRACT_IDENTITIES')wipe('No standard contracts were found in this expiration and strike range.');
   else if(p.status==='DISCOVERY_INCOMPLETE'){
    const why={AUTHORIZATION_REQUIRED:'provider refused authorization',RATE_LIMITED:'provider rate limited the request',TIMEOUT:'provider request timed out',UNAVAILABLE:'provider request was unavailable',COMPLETE_POOL_EXCEEDS_BOUND:'complete pool exceeded the 20-contract safety limit',METADATA_OR_CLOCK_UNVERIFIED:'contract metadata or source clock could not be validated',PAGINATION_LIMIT:'pagination did not complete'};
    wipe('Contract discovery incomplete: '+(why[p.reason]||'contract list not verified')+'. No estimate shown.');
   }else if(p.status==='ESTIMATE_COVERAGE_INCOMPLETE')wipe('No current estimate passed the quality checks; price coverage is incomplete.');
   else if(p.status==='ESTIMATE_SOURCE_UNAVAILABLE'){
    const stages={STOCK_PUBLICATION:'stock publication',CONTRACT_DISCOVERY:'contract discovery',INDICATIVE_PRICE:'indicative price source'};
    const why={AUTHORIZATION_REQUIRED:'authorization required',RATE_LIMITED:'rate limited',TIMEOUT:'request timed out',UNAVAILABLE:'unavailable'};
    wipe((stages[p.stage]||'Estimate source')+': '+(why[p.reason]||'unavailable')+'. No estimate shown.');
   }else wipe('Estimate unavailable or incomplete. No suggestion was manufactured.');
  }catch(e){if(requestKey===key(context(),select.value))wipe(e?.name==='AbortError'||e?.name==='TimeoutError'?'Estimate request timed out. Check data and retry a fresh stock.':'Browser could not reach the private estimate endpoint. Tap Sign in to private estimates, return here and retry.');}
  finally{clearTimeout(deadline);pending=false;update();}
 });
 // Local expiry only; never triggers a provider request.
 setInterval(update,1000);
 return {update};
}

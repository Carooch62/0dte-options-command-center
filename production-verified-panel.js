// Explicit-click-only verified review. Never fetches on render or refresh.
import {dataStatus} from './dashboard-logic.js';
export function mountProductionVerifiedPanel(board,context){
 if(!board||location.origin!=='https://0dte-options-command-center.h69htk56cq.workers.dev')return {update(){}};
 const panel=document.createElement('details');panel.className='panel';
 const heading=document.createElement('summary');heading.textContent='Verified option review · on demand';
 const note=document.createElement('p');note.className='smallnote';
 note.textContent='Review one qualified stock using Alpaca contract identities and fresh Robinhood quotes. Requires authorized hosted access. This is not an order or a profit guarantee.';
 const label=document.createElement('label');label.textContent='Qualified stock: ';
 const select=document.createElement('select');select.setAttribute('aria-label','Qualified stock');label.append(select);
 const button=document.createElement('button');button.type='button';button.textContent='Review verified suggestion';
 const status=document.createElement('p');status.className='smallnote';status.setAttribute('role','status');
 panel.append(heading,note,label,button,status);board.before(panel);
 let pending=false,shown=null,lastKey='';
 function choices(d){
  if(!d||d.failed||!['today','week'].includes(d.mode)||!['prefer','off','5','10','20'].includes(String(d.theta))||
     !Number.isFinite(d.min)||!Number.isFinite(d.max)||d.min<0||d.max<d.min)return [];
  return (d.data?.candidates||[]).filter(r=>r.bar_complete===true&&r.trigger_crossed===true&&
   r.setup_qualified===true&&['TRIGGERED','CONFIRMED'].includes(r.execution_state)&&
   ['UP','DOWN'].includes(r.direction)&&!dataStatus(r,d.data));
 }
 const key=(d,t)=>JSON.stringify([d?.data?.scan_id,d?.data?.generated_at,t,d?.mode,d?.min,d?.max,d?.theta]);
 function update(){
  const d=context(),rows=choices(d),old=select.value;
  if(JSON.stringify(rows.map(r=>r.ticker))!==JSON.stringify([...select.options].map(o=>o.value))){
   select.replaceChildren(...rows.map(r=>{const o=document.createElement('option');o.value=r.ticker;o.textContent=r.ticker+' '+r.direction;return o;}));
   if(rows.some(r=>r.ticker===old))select.value=old;
  }
  const k=key(d,select.value);
  if(k!==lastKey){lastKey=k;shown=null;status.textContent='';}
  if(shown&&Date.now()>=shown.valid_until){shown=null;status.textContent='Quote expired. Review again only if the stock is still qualified.';}
  button.disabled=pending||!rows.length;
  if(!pending&&!shown&&!status.textContent&&!rows.length)status.textContent='No fresh, fully qualified trigger with these filters.';
 }
 select.addEventListener('change',()=>{shown=null;status.textContent='';update();});
 button.addEventListener('click',async()=>{
  update();if(button.disabled)return;
  const d=context(),ticker=select.value,requestKey=key(d,ticker);
  const theta=d.theta==='prefer'||d.theta==='off'?{mode:d.theta}:{mode:'cap',max_pct:Number(d.theta)};
  const input={scan_id:d.data.scan_id,generated_at:d.data.generated_at,ticker,mode:d.mode,
   range:{ask_min:d.min,ask_max:d.max},theta};
  pending=true;shown=null;status.textContent='Checking contract identities and quotes…';update();
  try{
   const response=await fetch('/private/production-suggestion',{method:'POST',credentials:'same-origin',cache:'no-store',
    redirect:'manual',signal:AbortSignal.timeout(110000),headers:{'Content-Type':'application/json','X-Requested-With':'ProductionSuggestionReview'},
    body:JSON.stringify(input)});
   if(requestKey!==key(context(),select.value))return;
   if(response.status===401||response.status===403||response.type==='opaqueredirect'){status.textContent='Private sign-in required. No suggestion shown.';return;}
   const p=await response.json();
   if(p.status==='SUGGESTION_FOR_REVIEW'&&p.scan_id===input.scan_id&&p.generated_at===input.generated_at&&
      p.suggestion?.ticker===ticker&&Number.isFinite(p.valid_until)&&Date.now()<p.valid_until){
    const o=p.suggestion;shown=p;
    status.textContent=ticker+' '+o.expiry+' $'+o.strike+' '+o.side.toUpperCase()+
     ' · bid $'+o.bid.toFixed(2)+' / ask $'+o.ask.toFixed(2)+' · delta '+o.delta+
     ' · Robinhood quote '+o.observed_at+' · review only; profit not guaranteed.';
   }else{
    const reasons={ROUTE_DISABLED:'Hosted quote access is not enabled or approved.',
     STOCK_NOT_QUALIFIED_OR_CURRENT:'Stock is no longer a fresh qualified trigger.',
     SCAN_CHANGED_OR_EXPIRED:'Scan changed or expired. Check data first.',
     DISCOVERY_INCOMPLETE:'Complete Alpaca contract discovery was unavailable.',
     NO_DISCOVERED_CONTRACT:'No standard contracts in the requested window.',
     BROKER_AUTHORIZATION_REQUIRED:'Robinhood authorization needs attention.',
     BROKER_IDENTITY_INCOMPLETE:'Exact Robinhood contract identities were incomplete.',
     QUOTE_COVERAGE_INCOMPLETE:'Fresh, complete Robinhood quotes could not be verified.',
     NO_CONTRACT_PASSED:'No contract passed all filters.'};
    status.textContent=(reasons[p.status]||'Verified suggestion unavailable.')+' No trade suggestion shown.';
   }
  }catch{if(requestKey===key(context(),select.value))status.textContent='Private review unavailable. No suggestion shown.';}
  finally{pending=false;update();}
 });
 // Local expiry only. It never initiates provider requests.
 setInterval(update,1000);return {update};
}

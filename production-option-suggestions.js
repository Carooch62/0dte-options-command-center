import {dataStatus,finite,passesTheta,thetaDecayPct} from './dashboard-logic.js?v=20261113-shadow-provenance';

const expiryWindows={today:[0,0],week:[1,7],two_weeks:[8,14],month:[15,31]};
const dayMillis=86400000;
function calendarDay(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return NaN;
 const parsed=Date.parse(value+'T00:00:00Z');
 return Number.isFinite(parsed)&&new Date(parsed).toISOString().slice(0,10)===value?parsed:NaN;
}

// Display-only fallback. Never write these rows to scanner eligibility, alerts,
// the verified shortlist, or the trade journal.
export function publicOptionSuggestions(row,data,min,max,now=Date.now(),{allowHistorical=false}={}){
 const generated=Date.parse(data?.generated_at),age=now-generated;
 const reason=dataStatus(row,data,now);
 // Only retain same-session research that was eligible when the packet arrived.
 // A failed download clears generated_at and cannot reuse the old packet.
 const historical=Boolean(reason&&allowHistorical&&['STALE PRICE DATA','STALE SCAN'].includes(reason.state)&&
   age>=0&&age<=60*60000&&now<Date.parse(data.session_close_at)&&
   !dataStatus(row,data,generated));
 const side=row?.direction==='UP'?'call':row?.direction==='DOWN'?'put':null;
 if(!side||!Number.isFinite(min)||!Number.isFinite(max)||min<0||max<min||
    (reason&&!historical)||row.bar_complete!==true||row.market_date!==data.market_date||
    !['SUCCESS','EMPTY_UNVERIFIED'].includes(row.chain_status))return [];
 const [floor,ceiling]=expiryWindows[row.expiration_window||'today']||[-2,-1];
 const day=calendarDay(data.market_date),spot=finite(row.price);
 if(!Number.isFinite(day)||spot===null||spot<=0)return [];
 const seen=new Map(),conflicts=new Set();
 for(const o of row.options||[]){
   if(o?.side!=='call'&&o?.side!=='put')continue;
   const strike=finite(o.strike),dte=(calendarDay(o.expiry)-day)/dayMillis;
   if(o.side!==side||strike===null||strike<=0||!Number.isInteger(dte)||o.dte!==dte||dte<floor||dte>ceiling)continue;
   const key=[o.expiry,o.side,strike].join('|');
   const signature=JSON.stringify([o.source,o.bid,o.ask,o.volume,o.delta,o.delta_verified,o.greeks_verified,o.delta_ok,o.theta,o.theta_available,o.quote_valid,o.tight_spread,o.option_timestamp]);
   if(seen.has(key)){if(seen.get(key).signature!==signature)conflicts.add(key);continue;}
   seen.set(key,{o,signature});
 }
 const ranked=[];
 for(const [key,{o}] of seen){
   if(conflicts.has(key)||o.source!=='Nasdaq public chain'||o.greeks_verified!==false||
      o.delta_verified===true||o.delta_ok!==false||o.delta!==0||
      o.quote_valid!==true||o.tight_spread!==true||!passesTheta(o,row.theta_limit_pct))continue;
   const bid=finite(o.bid),ask=finite(o.ask),volume=finite(o.volume),strike=finite(o.strike);
   if(bid===null||ask===null||bid<=0||ask<bid||ask<min||ask>max||volume===null||volume<20)continue;
   const spread=ask-bid,relative=100*spread/((bid+ask)/2),distance=100*Math.abs(strike-spot)/spot;
   if(spread>.05+1e-9||relative>20+1e-9||distance>3+1e-9)continue;
   ranked.push({option:o,key,relative,distance,bid,ask,volume,spread,historical});
 }
 return ranked.sort((a,b)=>a.relative-b.relative||a.distance-b.distance||b.volume-a.volume||
   (row.prefer_low_theta?(thetaDecayPct(a.option)??Infinity)-(thetaDecayPct(b.option)??Infinity):0)||
   a.ask-b.ask||a.key.localeCompare(b.key)).slice(0,3);
}

// This is a quote-friction ranking, not a profit-probability model.
// Both inputs are already filtered; historical display never feeds this pick.
export function topContractReview(row,data,strictPicks,publicPicks,now=Date.now()){
 if(!row||dataStatus(row,data,now))return null;
 const side=row.direction==='UP'?'call':row.direction==='DOWN'?'put':null;
 const spot=finite(row.price);
 if(!side||spot===null||spot<=0)return null;
 const rows=(picks,publicOnly)=>picks.flatMap(p=>{
   const o=p?.option;
   const bid=finite(o?.bid),ask=finite(o?.ask),strike=finite(o?.strike);
   if(!o||o.side!==side||p.historical||/HISTOR|EXPIRED/.test(p.label||'')||
     bid===null||ask===null||bid<=0||ask<bid||strike===null||strike<=0)return [];
   return [{option:o,publicOnly,bid,ask,spread:ask-bid,
    relative:200*(ask-bid)/(ask+bid),distance:Math.abs(strike-spot)/spot,
    volume:finite(o.volume)??0,key:[o.expiry,o.side,strike].join('|')}];
 });
 const usable=rows(strictPicks,false);
 // Preserve the exact same first delta-screened contract used by purchase-recording UI.
 const winner=usable[0]??rows(publicPicks,true).sort((x,y)=>x.relative-y.relative||x.spread-y.spread||
   x.distance-y.distance||y.volume-x.volume||x.ask-y.ask||x.key.localeCompare(y.key))[0];
 if(!winner)return null;
 return {...winner,triggered:row.setup_qualified===true&&
   ['TRIGGERED','CONFIRMED','SECOND-WAVE'].includes(row.execution_state)};
}

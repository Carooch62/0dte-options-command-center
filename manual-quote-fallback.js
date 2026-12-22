// Isolated local review. Imported evidence is not an automatic broker feed.
import {scanIsFresh,stockBarDeadline,acceptOnDemandQuotePack,reviewOnDemandQuote} from './on-demand-option-quote.js';
import {millis} from './robinhood-review.js';
import {normalizeAskRange,askInRange} from './contract-ask-range.js';
const dateOnly=s=>/^\d{4}-\d{2}-\d{2}$/.test(s||'')?Date.parse(s+'T00:00:00Z'):NaN;
const etDay=now=>new Date(now).toLocaleDateString('en-CA',{timeZone:'America/New_York'});
export function needsOnDemandDiscovery(batch,snapshot,stock){
 return stock?.chain_status==='SOURCE_FAILURE' ||
  (batch?.environment==='isolated_test' && /^test-[0-9]+$/.test(batch.scan_id||'') &&
    snapshot?.scan_id===batch.scan_id && snapshot.option_route==='ALPACA_ON_DEMAND' &&
    stock?.option_route==='ALPACA_ON_DEMAND' && stock.chain_status==='NOT_SCANNED' &&
    stock.chain_attempted===false && stock.chain_stop_reason==='DEFERRED_TO_ALPACA_ON_DEMAND' &&
    Array.isArray(stock.options) && !stock.options.length);
}
export function reviewManualFallback(batch,snapshot,file,ticker,mode,range,now=Date.now()){
 const askRange=normalizeAskRange(range);
 if(!askRange)return {status:'INVALID_RANGE',checked:0};
 if(!scanIsFresh(batch,now)||snapshot?.scan_id!==batch.scan_id||snapshot.generated_at!==batch.generated_at||snapshot.market_session!=='OPEN')
  return {status:'SCAN_NOT_CURRENT',checked:0};
 const rows=snapshot.candidates?.filter(x=>x.ticker===ticker);
 const stock=rows?.length===1?rows[0]:null;
 const stop=batch.trigger_stops?.rows?.filter(x=>x.ticker===ticker);
 const bar=stockBarDeadline(batch,stock?.bar_end);
 if(stop?.length!==1||stop[0].passed!==true||stop[0].published!==0||stop[0].screened!==0||
    !stock||!['TRIGGERED','CONFIRMED'].includes(stock.execution_state)||stock.setup_qualified!==true||stock.bar_complete!==true||
    !['UP','DOWN'].includes(stock.direction)||!needsOnDemandDiscovery(batch,snapshot,stock)||bar===null||now>bar)
  return {status:'STOCK_NOT_READY',checked:0};
 let p;
 try{p=acceptOnDemandQuotePack(file);}catch{return {status:'INVALID_FILE',checked:0};}
 if(!p.observations.length||p.observations.length>20)return {status:'INVALID_FILE',checked:0};
 const side=stock.direction==='UP'?'call':'put',today=dateOnly(etDay(now));
 const seen=new Set(),byStrike=new Set(),checked=[];
 for(const obs of p.observations){
  const i=obs.instrument,q=obs.quote, strike=Number(i.strike_price),dte=(dateOnly(i.expiration_date)-today)/86400000;
  const exact=[ticker,i.expiration_date,side,strike].join(':');
  if(obs.scan_id!==batch.scan_id||i.chain_symbol!==ticker||i.type!==side||
     !Number.isFinite(strike)||strike<=0||seen.has(i.id)||byStrike.has(exact))return {status:'MISMATCH',checked:0};
  seen.add(i.id);byStrike.add(exact);
  if((mode==='today'?dte!==0:mode==='week'?!(dte>=1&&dte<=7):true)||i.state!=='active'||i.tradability!=='tradable'||
     Number(i.trade_value_multiplier)!==100||!(millis(i.sellout_datetime)>now)||Math.abs(strike-Number(stock.price))/Number(stock.price)>.03||
     !(Number(stock.price)>0)||!(Number(q.volume)>=20))continue;
  const synthetic={...batch,candidates:[{ticker,options:[{expiry:i.expiration_date,side,strike,setup_context:{bar_end:stock.bar_end}}]}]};
  const r=reviewOnDemandQuote(synthetic,exact,{observations:[obs]},now);
  if(r.status!=='FRESH_QUOTE_MATCHED')continue;
  checked.push({expiry:i.expiration_date,side,strike,...r.quote,inRange:askInRange(r.quote.ask,askRange)});
 }
 return {status:'REVIEWED',checked:checked.length,priceMatches:checked.filter(x=>x.inRange).length,imported:p.observations.length};
}

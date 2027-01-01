// Production-oriented, pure evaluator. Not an HTTP route or permission to fetch quotes.
// The caller must authenticate the owner, verify provider authorization, read the
// current production publication and bind the complete discovery to that publication.
// Never accept these inputs directly from an untrusted browser or label a result a fill.
import {dataStatus} from './dashboard-logic.js';
import {candidateQuotes} from './candidate-quotes.js';
import {millis,validateRobinhoodPack} from './robinhood-review.js';

function nySessionDay(now){const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now)).map(p=>[p.type,p.value]));return parts.year+'-'+parts.month+'-'+parts.day;}
const num=x=>typeof x==='number'||typeof x==='string'&&x.trim()!==''?Number(x):NaN;
const positive=x=>Number.isFinite(num(x))&&num(x)>0;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const decimal=x=>(typeof x==='number'&&Number.isFinite(x))||
 (typeof x==='string'&&/^-?\d+(?:\.\d+)?$/.test(x)&&Number.isFinite(Number(x)));
const count=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
// Validate the provider's original shape before any coercion or field projection.
// A malformed row makes the entire book incomplete, not a no-match.
export function isProductionQuoteShape(q){
 return !!q&&typeof q==='object'&&!Array.isArray(q)&&typeof q.instrument_id==='string'&&uuid.test(q.instrument_id)&&
  typeof q.updated_at==='string'&&['bid_price','ask_price','delta','theta'].every(k=>decimal(q[k]))&&
  ['bid_size','ask_size','volume'].every(k=>count(q[k]))&&
  (!Object.hasOwn(q,'gamma')||q.gamma===null||decimal(q.gamma))&&
  (!Object.hasOwn(q,'open_interest')||count(q.open_interest));
}
const day=x=>{if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return NaN;const t=Date.parse(x+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===x?t:NaN;};
const occ=(t,e,s,k)=>t+e.slice(2).replaceAll('-','')+(s==='call'?'C':'P')+String(Math.round(k*1000)).padStart(8,'0');
const key=(t,e,s,k)=>[t,e,s,Number(k)].join('|');
const no=(status,details={})=>({status,suggestion:null,...details});

// A result is a research suggestion, never an order or a probability estimate.
// Fail closed on incomplete or ambiguous coverage instead of ranking a subset.
export function evaluateProductionSuggestion({snapshot,ticker,mode,range,theta,discovery,pack}={},now=Date.now()){
 if(!Number.isFinite(now)||!['today','week'].includes(mode)||!/^\w[\w.-]{0,9}$/.test(ticker||'')||
    !/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker)||!Number.isFinite(num(range?.ask_min))||
    !Number.isFinite(num(range?.ask_max))||num(range.ask_min)<0||num(range.ask_max)<num(range.ask_min)||
    !['prefer','off','cap'].includes(theta?.mode)||theta.mode==='cap'&&(!Number.isFinite(num(theta.max_pct))||num(theta.max_pct)<0))
  return no('INVALID_FILTERS');
 const rows=snapshot?.candidates?.filter(r=>r.ticker===ticker);
 if(!Array.isArray(rows)||rows.length!==1||typeof snapshot.scan_id!=='string'||!snapshot.scan_id||
    /^test[-_]/i.test(snapshot.scan_id))return no('SCAN_NOT_CURRENT');
 const row=rows[0],checks=row.qualification_checks,generated=millis(snapshot.generated_at),
       bar=millis(row.bar_end),open=millis(snapshot.session_open_at),close=millis(snapshot.session_close_at);
 if(dataStatus(row,snapshot,now)||![generated,bar,open,close].every(Number.isFinite)||
    open>bar||bar>generated||generated>now||now>=close||row.bar_complete!==true||!positive(row.price))
  return no('SCAN_NOT_CURRENT');
 if(row.trigger_crossed!==true||row.setup_qualified!==true||!['TRIGGERED','CONFIRMED'].includes(row.execution_state)||
    !['UP','DOWN'].includes(row.direction)||checks?.current_session_data!==true||checks.direction_confirmed!==true||
    checks.catalyst_confirmed!==true||!(checks.momentum_confirmed===true||checks.acceleration_confirmed===true)||
    !Array.isArray(row.qualification_reasons)||row.qualification_reasons.length)
  return no('STOCK_NOT_QUALIFIED');
 const discovered=millis(discovery?.discovered_at);
 if(discovery?.source!=='alpaca_contracts'||discovery.complete!==true||
    discovery.scan_id!==snapshot.scan_id||discovery.generated_at!==snapshot.generated_at||
    discovery.ticker!==ticker||discovery.direction!==row.direction||discovery.mode!==mode||
    !Number.isFinite(discovered)||discovered<generated||discovered>now||
    !Array.isArray(discovery.contracts)||discovery.contracts.length>20)
  return no('DISCOVERY_INCOMPLETE');
 if(!discovery.contracts.length)return no('NO_DISCOVERED_CONTRACT');
 const expected=new Map(),side=row.direction==='UP'?'call':'put',spot=num(row.price),sessionDay=day(snapshot.market_date);
 const nyDay=nySessionDay(now);
 if(!Number.isFinite(sessionDay)||snapshot.market_date!==nyDay)return no('SCAN_NOT_CURRENT');
 for(const c of discovery.contracts){
  const strike=num(c?.strike),expiry=day(c?.expiry),dte=(expiry-sessionDay)/86400000;
  if(c?.ticker!==ticker||c.side!==side||!positive(strike)||!Number.isSafeInteger(Math.round(strike*1000))||
     Math.abs(strike*1000-Math.round(strike*1000))>1e-6||Math.round(strike*1000)>99999999||!Number.isInteger(dte)||
     (mode==='today'?dte!==0:dte<1||dte>7)||Math.abs(strike-spot)/spot>.03+1e-9||
     c.occ_symbol!==occ(ticker,c.expiry,side,strike))
   return no('IDENTITY_MISMATCH');
  const k=key(ticker,c.expiry,side,strike);
  if(expected.has(k))return no('IDENTITY_MISMATCH');
  expected.set(k,c);
 }
 let verified;
 try {verified=validateRobinhoodPack(pack);} catch {return no('QUOTE_COVERAGE_INCOMPLETE');}
 const retrieved=millis(verified.retrieved_at);
 if(!Number.isFinite(retrieved)||retrieved<discovered||retrieved>now||
    verified.coverage_mode!=='observations_only'||verified.accounts.length||verified.bars.length||
    verified.observations.length!==expected.size)return no('QUOTE_COVERAGE_INCOMPLETE');
 const seen=new Set(),ids=new Set(),bookRows=[],eligible=[],quoteDeadlines=[];
 const deadline=Math.min(bar+480000,generated+480000,close);
 for(const observation of verified.observations){
  const i=observation.instrument,q=observation.quote;
  if(!isProductionQuoteShape(q)||typeof i?.id!=='string')return no('QUOTE_COVERAGE_INCOMPLETE');
  const strike=num(i.strike_price),k=key(i.chain_symbol,i.expiration_date,i.type,strike),c=expected.get(k),id=i.id.toLowerCase();
  const observed=millis(q?.updated_at),received=millis(observation.received_at),
        end=millis(i?.sellout_datetime),delta=num(q?.delta),thetaValue=num(q?.theta),
        bid=num(q?.bid_price),ask=num(q?.ask_price),bs=num(q?.bid_size),as=num(q?.ask_size),volume=num(q?.volume);
  if(!c||seen.has(k)||ids.has(id)||!uuid.test(id)||q.instrument_id!==i.id||
     i.state!=='active'||i.tradability!=='tradable'||num(i.trade_value_multiplier)!==100||
     observation.scan_id!==snapshot.scan_id||observation.session_status!=='open'||
     ![observed,received,end,delta,thetaValue,bid,ask,bs,as,volume].every(Number.isFinite)||
     observed<generated||observed>received||received<discovered||received>retrieved||received>now||now-observed>60000||end<=now||
     bid<=0||ask<bid||!Number.isSafeInteger(bs)||bs<=0||!Number.isSafeInteger(as)||as<=0||
     Math.abs(delta)>1||(side==='call'?delta<=0:delta>=0)||!Number.isSafeInteger(volume)||volume<0)
   return no('QUOTE_COVERAGE_INCOMPLETE');
  seen.add(k);ids.add(id);quoteDeadlines.push(observed+60000,end);
  const spread=ask-bid,spreadPct=200*spread/(ask+bid),distance=100*Math.abs(strike-spot)/spot,
        decay=100*Math.max(0,-thetaValue)/ask;
  const option={contract_id:c.occ_symbol,expiry:c.expiry,side,strike};
  bookRows.push(option);
  if(ask<num(range.ask_min)||ask>num(range.ask_max)||Math.abs(delta)<.30||Math.abs(delta)>.50||
     spread>.10+1e-9||spreadPct>30+1e-9||volume<20||thetaValue>0||
     theta.mode==='cap'&&decay>num(theta.max_pct))continue;
  eligible.push({contract_id:c.occ_symbol,ticker,expiry:c.expiry,side,strike,bid,ask,delta,theta:thetaValue,
   volume,spread,spread_pct:spreadPct,distance_pct:distance,theta_decay_pct:decay,
   observed_at:q.updated_at,received_at:observation.received_at,
   valid_until:Math.min(deadline,observed+60000,end)});
 }
 // Reuse the existing identity/book validator as an additional independent check.
 const books=candidateQuotes({candidates:[{ticker,options:bookRows}]},verified.observations,now);
 if(books.length!==expected.size||books.some(b=>b.status!=='QUOTE_CHECK_PASSED'))return no('QUOTE_COVERAGE_INCOMPLETE');
 if(!eligible.length)return no('NO_CONTRACT_PASSED',{checked:seen.size});
 eligible.sort((a,b)=>a.spread_pct-b.spread_pct||a.distance_pct-b.distance_pct||b.volume-a.volume||
    (theta.mode==='prefer'?a.theta_decay_pct-b.theta_decay_pct:0)||a.ask-b.ask||a.contract_id.localeCompare(b.contract_id));
 return {status:'SUGGESTION_FOR_REVIEW',suggestion:eligible[0],checked:seen.size,matching:eligible.length,
  scan_id:snapshot.scan_id,generated_at:snapshot.generated_at,quote_source:'Robinhood',
  valid_until:Math.min(...quoteDeadlines,deadline),profit_probability:null};
}

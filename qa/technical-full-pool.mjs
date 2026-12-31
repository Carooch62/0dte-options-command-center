// Isolated, read-only technical QA. Never imported by the Worker or scanner.
// Accepts already supplied evidence only. Does not fetch, persist or return a pick.
import {dataStatus} from '../dashboard-logic.js';
import {candidateQuotes} from '../candidate-quotes.js';
import {millis,validateRobinhoodPack} from '../robinhood-review.js';
import {evaluateProductionSuggestion} from '../production-suggestion-evaluator.js';

const num=x=>typeof x==='number'||typeof x==='string'&&x.trim()!==''?Number(x):NaN;
const positive=x=>Number.isFinite(num(x))&&num(x)>0;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const key=(t,e,s,k)=>[t,e,s,num(k)].join('|');
const day=x=>{
 if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return NaN;
 const n=Date.parse(x+'T00:00:00Z');
 return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===x?n:NaN;
};
const occ=(t,e,s,k)=>t+e.slice(2).replaceAll('-','')+(s==='call'?'C':'P')+String(Math.round(k*1000)).padStart(8,'0');
const fail=status=>({status,checked:0,matching:0,ranking_parity:'NOT_APPLICABLE'});

// The technical lane accepts a real, fresh crossed stock even if the strict
// catalyst/momentum strategy did not pass. It never modifies that stock.
// The strict evaluator is called only when the original stock independently
// meets its actual gates. No contract identities or recommendations are returned.
export function checkTechnicalFullPool(input,now=Date.now()){
 const {purpose,snapshot,ticker,mode,range,theta,discovery,pack}=input||{};
 if(purpose!=='technical-full-pool-v1'||!Number.isFinite(now)||!Number.isFinite(new Date(now).getTime())||
    !/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker||'')||!['today','week'].includes(mode)||
    !Number.isFinite(num(range?.ask_min))||!Number.isFinite(num(range?.ask_max))||
    num(range.ask_min)<0||num(range.ask_max)<num(range.ask_min)||
    !['prefer','off','cap'].includes(theta?.mode)||
    theta.mode==='cap'&&(!Number.isFinite(num(theta.max_pct))||num(theta.max_pct)<0))
  return fail('INVALID_TECHNICAL_INPUT');
 const rows=Array.isArray(snapshot?.candidates)?snapshot.candidates.filter(r=>r?.ticker===ticker):null;
 if(!Array.isArray(rows)||rows.length!==1||typeof snapshot.scan_id!=='string'||
    !snapshot.scan_id||/^test[-_]/i.test(snapshot.scan_id))return fail('SCAN_NOT_CURRENT');
 const row=rows[0],c=row.qualification_checks,generated=millis(snapshot.generated_at),
       bar=millis(row.bar_end),open=millis(snapshot.session_open_at),close=millis(snapshot.session_close_at);
 const localDay=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now));
 const parts=Object.fromEntries(localDay.map(p=>[p.type,p.value])),today=parts.year+'-'+parts.month+'-'+parts.day;
 if(dataStatus(row,snapshot,now)||![generated,bar,open,close].every(Number.isFinite)||
    snapshot.market_date!==today||snapshot.market_session!=='OPEN'||open>bar||bar>generated||
    generated>now||now>=close||row.bar_complete!==true||row.trigger_crossed!==true||
    !['TRIGGERED','CONFIRMED'].includes(row.execution_state)||!['UP','DOWN'].includes(row.direction)||
    c?.current_session_data!==true||!positive(row.price))return fail('STOCK_NOT_TECHNICALLY_CURRENT');
 const discovered=millis(discovery?.discovered_at);
 if(discovery?.source!=='alpaca_contracts'||discovery.complete!==true||
    discovery.scan_id!==snapshot.scan_id||discovery.generated_at!==snapshot.generated_at||
    discovery.ticker!==ticker||discovery.direction!==row.direction||discovery.mode!==mode||
    !Number.isFinite(discovered)||discovered<generated||discovered>now||
    !Array.isArray(discovery.contracts)||discovery.contracts.length>20)return fail('DISCOVERY_INCOMPLETE');
 if(!discovery.contracts.length)return fail('NO_DISCOVERED_CONTRACT');
 const expected=new Map(),side=row.direction==='UP'?'call':'put',spot=num(row.price),sessionDay=day(today);
 for(const x of discovery.contracts){
  const strike=num(x?.strike),dte=(day(x?.expiry)-sessionDay)/86400000;
  if(x?.ticker!==ticker||x.side!==side||!positive(strike)||
     !Number.isSafeInteger(Math.round(strike*1000))||Math.abs(strike*1000-Math.round(strike*1000))>1e-6||
     Math.round(strike*1000)>99999999||!Number.isInteger(dte)||
     (mode==='today'?dte!==0:dte<1||dte>7)||Math.abs(strike-spot)/spot>.03+1e-9||
     x.occ_symbol!==occ(ticker,x.expiry,side,strike))return fail('IDENTITY_MISMATCH');
  const k=key(ticker,x.expiry,side,strike);
  if(expected.has(k))return fail('IDENTITY_MISMATCH');
  expected.set(k,x);
 }
 let book;
 try{book=validateRobinhoodPack(pack);}catch{return fail('QUOTE_COVERAGE_INCOMPLETE');}
 const retrieved=millis(book.retrieved_at);
 if(!Number.isFinite(retrieved)||retrieved<discovered||retrieved>now||
    book.coverage_mode!=='observations_only'||book.accounts.length||book.bars.length||
    book.observations.length!==expected.size)return fail('QUOTE_COVERAGE_INCOMPLETE');
 const seen=new Set(),ids=new Set(),eligible=[],bookRows=[];
 for(const o of book.observations){
  const i=o.instrument,q=o.quote,k=key(i?.chain_symbol,i?.expiration_date,i?.type,i?.strike_price);
  const contract=expected.get(k),id=String(i?.id||'').toLowerCase(),updated=millis(q?.updated_at),
        received=millis(o.received_at),end=millis(i?.sellout_datetime),delta=num(q?.delta),
        thetaValue=num(q?.theta),bid=num(q?.bid_price),ask=num(q?.ask_price),
        bs=num(q?.bid_size),as=num(q?.ask_size),volume=num(q?.volume);
  if(!contract||seen.has(k)||ids.has(id)||!uuid.test(id)||q?.instrument_id!==i.id||
     i.state!=='active'||i.tradability!=='tradable'||i.underlying_type!=='equity'||i.adjusted===true||
     (i.root_symbol!=null&&i.root_symbol!==ticker)||num(i.trade_value_multiplier)!==100||
     o.scan_id!==snapshot.scan_id||o.session_status!=='open'||
     ![updated,received,end,delta,thetaValue,bid,ask,bs,as,volume].every(Number.isFinite)||
     updated<generated||updated>received||received<discovered||received>retrieved||received>now||
     now-updated>60000||end<=now||bid<=0||ask<bid||!Number.isSafeInteger(bs)||bs<=0||
     !Number.isSafeInteger(as)||as<=0||Math.abs(delta)>1||(side==='call'?delta<=0:delta>=0)||
     !Number.isSafeInteger(volume)||volume<0)return fail('QUOTE_COVERAGE_INCOMPLETE');
  seen.add(k);ids.add(id);
  const spread=ask-bid,spreadPct=200*spread/(ask+bid),distance=100*Math.abs(num(contract.strike)-spot)/spot,
        decay=100*Math.max(0,-thetaValue)/ask;
  bookRows.push({contract_id:contract.occ_symbol,expiry:contract.expiry,side,strike:num(contract.strike)});
  if(ask<num(range.ask_min)||ask>num(range.ask_max)||Math.abs(delta)<.30||Math.abs(delta)>.50||
     spread>.10+1e-9||spreadPct>30+1e-9||volume<20||thetaValue>0||
     theta.mode==='cap'&&decay>num(theta.max_pct))continue;
  eligible.push({id:contract.occ_symbol,spreadPct,distance,volume,decay,ask});
 }
 let validated;
 try{validated=candidateQuotes({candidates:[{ticker,options:bookRows}]},book.observations,now);}
 catch{return fail('QUOTE_COVERAGE_INCOMPLETE');}
 if(validated.length!==expected.size||validated.some(b=>b.status!=='QUOTE_CHECK_PASSED'))
  return fail('QUOTE_COVERAGE_INCOMPLETE');
 eligible.sort((a,b)=>a.spreadPct-b.spreadPct||a.distance-b.distance||b.volume-a.volume||
  (theta.mode==='prefer'?a.decay-b.decay:0)||a.ask-b.ask||a.id.localeCompare(b.id));
 let parity='NOT_APPLICABLE';
 const strict=row.setup_qualified===true&&c.direction_confirmed===true&&c.catalyst_confirmed===true&&
  (c.momentum_confirmed===true||c.acceleration_confirmed===true)&&Array.isArray(row.qualification_reasons)&&!row.qualification_reasons.length;
 if(strict){
  const r=evaluateProductionSuggestion({snapshot,ticker,mode,range,theta,discovery,pack},now);
  const matches=eligible.length?r.status==='SUGGESTION_FOR_REVIEW'&&r.suggestion?.contract_id===eligible[0].id&&r.matching===eligible.length:
   r.status==='NO_CONTRACT_PASSED'&&r.checked===expected.size;
  parity=matches?'MATCH':'MISMATCH';
  if(!matches)return {status:'TECHNICAL_PARITY_MISMATCH',checked:seen.size,matching:eligible.length,ranking_parity:parity};
 }
 return {status:'TECHNICAL_POOL_COMPLETE',checked:seen.size,matching:eligible.length,ranking_parity:parity};
}


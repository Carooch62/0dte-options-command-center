// Private, operator-invoked, one-shot study. No scheduler or dashboard imports.
// read(tool, args) returns just the connector's data object. Never pass credentials.
import {study} from './strike-spacing-study.mjs';
import {matchBrokerContracts} from './robinhood-pool-import.mjs';
import {millis} from '../robinhood-review.js';
import {writeFileSync} from 'node:fs';

const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const nyDay=t=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',
 year:'numeric',month:'2-digit',day:'2-digit'}).format(t);
const stamp=t=>new Date(t).toISOString();
const decimal=v=>typeof v==='number'&&Number.isFinite(v)||typeof v==='string'&&
 /^-?\d+(?:\.\d+)?$/.test(v)&&Number.isFinite(Number(v));
const neutral={eligibility_effect:'NONE',ranking_effect:'NONE',strategy_credit:false};

export function entryTrigger(scan,ticker,now){
 const open=millis(scan.session_open_at),close=millis(scan.session_close_at),at=millis(scan.generated_at);
 const rows=scan.candidates.filter(x=>x.ticker===ticker),r=rows[0],q=r?.qualification_checks;
 const bar=millis(r?.bar_end),deadline=Math.min(bar+480000,close);
 check(typeof scan.scan_id==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(scan.scan_id)&&scan.market_session==='OPEN'&&
  open<=bar&&bar<=at&&at<=now&&now<deadline&&nyDay(at)===nyDay(now),'Expired or inconsistent scan');
 check(rows.length===1&&/^[A-Z]{1,6}$/.test(ticker)&&r.setup_qualified===true&&r.trigger_crossed===true&&
  ['CONFIRMED','TRIGGERED'].includes(r.execution_state)&&r.bar_complete===true&&
  ['UP','DOWN'].includes(r.direction)&&decimal(r.price)&&r.price>0&&r.price<10&&
  q?.current_session_data===true&&q.direction_confirmed===true&&q.catalyst_confirmed===true&&
  (q.momentum_confirmed===true||q.acceleration_confirmed===true)&&
  Array.isArray(r.qualification_reasons)&&!r.qualification_reasons.length,'No qualified low-price trigger');
 return {side:r.direction==='UP'?'call':'put',price:Number(r.price),deadline,bar,at};
}

export async function captureEntry(snapshot,ticker,read,clock=Date.now){
 const scan=structuredClone(snapshot),start=clock();
 const {side,price,deadline,bar,at}=entryTrigger(scan,ticker,start);
 const current=()=>{const t=clock();check(t>=start&&t<deadline,'Stock window closed');return t;};
 const data=await read('get_option_chains',{underlying_symbol:ticker});
 check(data?.chains?.length===1,'Ambiguous chain');
 const c=data.chains[0],today=Date.parse(nyDay(start));
 check(c?.symbol===ticker&&Array.isArray(c.expiration_dates)&&c.expiration_dates.length&&
  c.expiration_dates.every(d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&stamp(Date.parse(d)).slice(0,10)===d),
  'Invalid chain');
 const dates=c.expiration_dates.filter(d=>Date.parse(d)>today&&Date.parse(d)<=today+7*86400000);
 check(dates.length>0&&new Set(dates).size===dates.length,'No unique weekly expirations');
 const grids=[],ids=new Set(),options=[];
 for(const expiry of dates){
  current();
  const page=await read('get_option_instruments',{chain_id:c.id,expiration_dates:expiry,type:side,state:'active'});
  check([undefined,null,''].includes(page?.next)&&Array.isArray(page?.instruments)&&page.instruments.length,
   'Incomplete grid');
  const strikes=[];
  for(const i of page.instruments){
   const strike=Number(i.strike_price);
   check(decimal(i.strike_price)&&!ids.has(i.id.toLowerCase()),'Invalid or repeated instrument');
   ids.add(i.id.toLowerCase());
   const option={expiry,side,strike};
   const [instrument]=matchBrokerContracts(ticker,[option],data,[{instruments:[i]}],current());
   strikes.push(i.strike_price);
   options.push({option,instrument});
  }
  grids.push({dte:(Date.parse(expiry)-today)/86400000,strikes});
 }
 const input={price,side,complete:true,grids},decision=study(input);
 if(decision.reason!=='SHADOW_ONLY')return {...neutral,status:decision.reason};
 // Only dates independently allowed by the shared rule can supply the nearest strike.
 const eligible=new Set(grids.filter(g=>study({...input,grids:[g]}).added).map(g=>g.dte));
 const distance=x=>Math.abs(Math.round(x.option.strike*1e6)-Math.round(price*1e6));
 const [best]=options.filter(({option:o})=>eligible.has((Date.parse(o.expiry)-today)/86400000)&&
  (side==='call'?o.strike>price:o.strike<price)).sort((a,b)=>distance(a)-distance(b));
 const {option,instrument:i}=best;
 const requested=current(),cutoff=millis(i.sellout_datetime);
 check(requested<cutoff,'Contract expired');
 if(requested+15*60000>=Math.min(cutoff,millis(scan.session_close_at)))
  return {...neutral,status:'INSUFFICIENT_TIME'};
 const batch=await read('get_option_quotes',{instrument_ids:[i.id]});
 const received=current(),q=batch?.results?.[0]?.quote,updated=millis(q?.updated_at);
 check(batch?.results?.length===1&&q?.instrument_id===i.id,'Quote mismatch');
 check(requested<=received&&received<cutoff&&updated>=at&&updated<=received&&received-updated<=60000,
  'Stale or inconsistent quote');
 check(['bid_price','ask_price','delta','theta'].every(k=>decimal(q[k]))&&
  +q.bid_price>0&&+q.ask_price>=+q.bid_price&&Math.abs(+q.delta)<=1&&
  (side==='call'?q.delta>0:q.delta<0)&&q.theta<=0&&
  ['bid_size','ask_size','volume','open_interest'].every(k=>Number.isSafeInteger(q[k])&&q[k]>=0)&&
  q.bid_size>0&&q.ask_size>0,'Invalid book, Greeks or liquidity');
 const bid=Number(q.bid_price),ask=Number(q.ask_price),delta=Number(q.delta);
 const spread=ask-bid,spreadPct=200*spread/(ask+bid);
 return {...neutral,format:'private-spacing-entry-v1',status:'OBSERVED_ONLY',scan_id:scan.scan_id,
  ticker,price,...option,instrument_id:i.id,bar_end:stamp(bar),generated_at:stamp(at),started_at:stamp(start),
  requested_at:stamp(requested),received_at:stamp(received),updated_at:q.updated_at,
  deadline:stamp(Math.min(cutoff,millis(scan.session_close_at))),bid,ask,spread,spread_pct:spreadPct,
  bid_size:q.bid_size,ask_size:q.ask_size,delta,theta:Number(q.theta),volume:q.volume,open_interest:q.open_interest,
  checks:{preferred_delta:Math.abs(delta)>=.30&&Math.abs(delta)<=.50,volume:q.volume>=20,
   spread:spread<=.05+1e-9&&spreadPct<=20+1e-9,low_cost:ask>=.10&&ask<=.30}};
}

export function saveEntry(path,record){
 check(record?.format==='private-spacing-entry-v1'&&record.status==='OBSERVED_ONLY','No entry');
 writeFileSync(path,JSON.stringify(record)+'\n',{flag:'wx',mode:0o600});
}

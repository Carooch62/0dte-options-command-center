import {candidateQuotes} from './candidate-quotes.js';
import {requestJSON} from './private-request.js';

const INTERVAL = 30_000;
const MAX_AGE = 60_000;
const MAX_SYMBOLS = 12;
const MATCHES_PER_POLL = 2;
const MAX_MATCHES = 96;
const symbolPattern = /^[A-Z][A-Z0-9.-]{0,9}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const brokerOrigin = 'https://0dte-options-command-center.h69htk56cq.workers.dev';
const testOrigin = 'https://0dte-options-command-center-test.h69htk56cq.workers.dev';
const number = value => typeof value === 'number' || typeof value === 'string' && value.trim() ? Number(value) : NaN;
const money = value => '$' + value.toFixed(2);
const clock = new Intl.DateTimeFormat('en-US', {timeZone:'America/New_York', hour:'numeric', minute:'2-digit', second:'2-digit'});

export function liveQuoteMode(url) {
 const mode = url.searchParams.get('live-quotes');
 if (mode === 'broker' && [brokerOrigin,testOrigin].includes(url.origin)) return mode;
 return mode === 'demo' && url.origin !== brokerOrigin ? mode : null;
}

export function displayContract(ticker, option) {
 const expiry = option?.expiry;
 const strike = number(option?.strike);
 const side = option?.side;
 const day = Date.parse(expiry + 'T00:00:00Z');
 if (!symbolPattern.test(ticker) || !['call','put'].includes(side) || !(strike > 0 && strike <= 1_000_000)
     || !Number.isFinite(day) || new Date(day).toISOString().slice(0,10) !== expiry) return null;
 return {ticker, expiry, side, strike};
}

const contractKey = c => JSON.stringify([c.ticker,c.expiry,c.side,c.strike]);

export function quoteTargets(cards) {
 return [...cards.filter(c => c.visible), ...cards.filter(c => c.starred && !c.visible)]
  .filter(c => symbolPattern.test(c.ticker)).slice(0, MAX_SYMBOLS);
}

export function quoteSession(snapshot, now) {
 const open = Date.parse(snapshot?.session_open_at);
 const close = Date.parse(snapshot?.session_close_at);
 return snapshot?.market_session === 'OPEN' && now >= open && now < close ? open : null;
}

function validClock(updated, received, now, open) {
 return Number.isFinite(updated) && Number.isFinite(received) && updated >= open && updated <= received && received <= now;
}

export function equityObservation(quote, receivedAt, now, open) {
 const price = number(quote?.last_trade_price);
 const at = Date.parse(quote?.venue_last_trade_time);
 const received = Date.parse(receivedAt);
 return Number.isFinite(price) && price > 0 && validClock(at,received,now,open) ? {price,at} : null;
}

export function optionObservation(contract, instrument, quote, receivedAt, now, open) {
 const [row] = candidateQuotes({candidates:[{ticker:contract.ticker,options:[contract]}]},
  [{instrument,quote,received_at:receivedAt}], now);
 const at = Date.parse(row.observed_at);
 const received = Date.parse(receivedAt);
 // A wide book can still be displayed. The scanner and quote checker own eligibility.
 if (!validClock(at,received,now,open) || row.reasons.some(reason => !['STALE_QUOTE','WIDE_SPREAD'].includes(reason))) return null;
 return {bid:row.bid,ask:row.ask,at};
}

export function quoteCaption(observation, now, active) {
 if (!observation) return null;
 const age = Math.max(0,Math.floor((now - observation.at)/1000));
 const price = 'price' in observation ? money(observation.price) : money(observation.bid) + ' bid / ' + money(observation.ask) + ' ask';
 const status = active && now - observation.at <= MAX_AGE ? 'Live' : 'Last known';
 const elapsed = age < 60 ? age + 's' : Math.floor(age/60) + 'm';
 return status + ' ' + price + ' · ' + clock.format(observation.at) + ' ET · ' + elapsed + ' old';
}

function privateQuoteRequest(path, body) {
 return requestJSON('/private/plaid/robinhood/' + path, {
  method:'POST', headers:{'Content-Type':'application/json','X-Requested-With':'RobinhoodQuotes'},
  body:JSON.stringify({...body,purpose:'scanner-display'})
 }, path === 'resolve' ? 45_000 : 20_000);
}

export function demoQuoteRequest(scenario) {
 let step = 0;
 const contracts = new Map();
 return async (path, body) => {
  const mode = scenario();
  if (mode === 'throttle') throw Object.assign(new Error('Simulated provider throttle'),{status:429,retryAfterMs:60_000});
  if (path === 'resolve') return {results:body.contracts.map(contract => {
   const key = contractKey(contract);
   if (!contracts.has(key)) contracts.set(key, '00000000-0000-4000-8000-' + (contracts.size + 1).toString().padStart(12,'0'));
   return {contract, status:'EXACT_METADATA_MATCH', instrument:{id:contracts.get(key),chain_symbol:contract.ticker,
    expiration_date:contract.expiry,type:contract.side,strike_price:contract.strike,state:'active',tradability:'tradable',
    trade_value_multiplier:100,sellout_datetime:new Date(Date.now()+43_200_000).toISOString()}};
  })};
  const now = Date.now();
  const at = new Date(now - (mode === 'stale' ? 95_000 : 2_000)).toISOString();
  const move = (++step % 8) / 100;
  const quotes = body.kind === 'equity' ?
   body.symbols.map(symbol => ({symbol,last_trade_price:6.90 + move,venue_last_trade_time:at})) :
   body.instrument_ids.map(instrument_id => ({instrument_id,bid_price:.20 + move,ask_price:.24 + move,updated_at:at}));
  return {received_at:new Date(now).toISOString(),observations:mode === 'missing' ? [] : quotes.map(quote => ({quote}))};
 };
}

function exactMatch(contract, result) {
 const identity = displayContract(result?.contract?.ticker,result?.contract);
 if (!identity || contractKey(identity) !== contractKey(contract)) throw Error('Unexpected option resolution');
 const instrument = result.instrument;
 if (result.status !== 'EXACT_METADATA_MATCH') return null;
 const match = displayContract(instrument?.chain_symbol,{expiry:instrument?.expiration_date,side:instrument?.type,strike:instrument?.strike_price});
 if (!match || !uuid.test(instrument.id) || contractKey(match) !== contractKey(contract)) throw Error('Exact option identity mismatch');
 return instrument;
}

function makeLane() {
 return {running:false,due:0,errors:0,paused:false,message:'',observations:new Map(),available:new Set()};
}

function storeObservations(lane, ids, payload, project) {
 if (!Array.isArray(payload.observations)) throw Error('Missing quote observations');
 const expected = new Set(ids);
 const seen = new Set();
 const next = [];
 for (const row of payload.observations) {
  const [id, observation] = project(row.quote,payload.received_at);
  if (!expected.has(id) || seen.has(id)) throw Error('Unexpected quote identity');
  seen.add(id);
  if (observation) next.push([id,observation]);
 }
 lane.available = new Set();
 for (const [id, observation] of next) {
  const prior = lane.observations.get(id);
  if (prior && prior.at > observation.at) continue;
  lane.available.add(id);
  lane.observations.delete(id);
  lane.observations.set(id,observation);
 }
 while (lane.observations.size > MAX_MATCHES) lane.observations.delete(lane.observations.keys().next().value);
}

export function createScannerQuotePoller({request,targets,session,visible,update=()=>{},now=Date.now}) {
 const equity = makeLane(), options = makeLane();
 const matches = new Map();
 let sessionOpen = null;
 let generation = 0;
 let blockedUntil = 0;
 const lanes = [equity,options];

 async function run(lane, refresh) {
  lane.running = true;
  const started = now();
  const current = generation;
  try {
   const firstMatch = await refresh(() => current === generation && sessionOpen !== null);
   if (current !== generation) return;
   lane.errors = 0;
   lane.message = '';
   lane.due = firstMatch ? now() : Math.max(started + INTERVAL, now());
  } catch (error) {
   if (current !== generation) return;
   lane.available.clear();
   lane.errors++;
   lane.paused = [401,403,409].includes(error.status) || ['SIGN_IN','AUTHORIZATION','SETUP','ACCESS_DENIED'].includes(error.code);
   lane.message = lane.paused ? 'Private connection needs attention' : error.status === 429 ? 'Provider throttled · retry scheduled' : 'Quote service interrupted · retry scheduled';
   const retry = Math.max(60_000, Math.min(300_000, INTERVAL * 2 ** Math.min(4,lane.errors)), error.retryAfterMs || 0);
   lane.due = now() + retry;
   if (error.status === 429) blockedUntil = Math.max(blockedUntil,lane.due);
  } finally {
   lane.running = false;
   update();
  }
 }

 async function tick() {
  if (!visible()) return;
  const open = session(now());
  if (open !== sessionOpen) {
   sessionOpen = open;
   generation++;
   if (open !== null) for (const lane of lanes) {
    lane.due = 0;
    lane.observations.clear();
    lane.available.clear();
   }
  }
  if (open === null || now() < blockedUntil || lanes.every(lane => lane.running || lane.paused || now() < lane.due)) return;
  const rows = targets();
  const symbols = [...new Set(rows.map(row => row.ticker))];
  const contracts = rows.map(row => row.contract).filter(Boolean);
  const work = [];
  if (symbols.length && !equity.running && !equity.paused && now() >= equity.due) work.push(run(equity,async current => {
   const payload = await request('quotes',{kind:'equity',symbols});
   if (current()) storeObservations(equity,symbols,payload,(quote,received) => [quote?.symbol,equityObservation(quote,received,now(),open)]);
  }));
  if (contracts.length && !options.running && !options.paused && now() >= options.due) work.push(run(options,async current => {
   const byId = new Map();
   for (const contract of contracts) {
    const match = matches.get(contractKey(contract))?.instrument;
    if (match && Date.parse(match.sellout_datetime)>now()) byId.set(match.id,{contract,instrument:match});
   }
   const ids = [...byId.keys()];
   if (ids.length) {
    const payload = await request('quotes',{kind:'option',instrument_ids:ids});
    if (!current()) return;
    storeObservations(options,ids,payload,(quote,received) => {
     const id = quote?.instrument_id;
     const pair = byId.get(id);
     return [id,pair && optionObservation(pair.contract,pair.instrument,quote,received,now(),open)];
    });
   }
   if (!visible() || session(now()) !== open || now() < blockedUntil) return;
   const unresolved = contracts.filter(c => {
    const match = matches.get(contractKey(c));
    return !match || !match.instrument && now() >= match.retryAt;
   }).slice(0,MATCHES_PER_POLL);
   if (!unresolved.length) return;
   const result = await request('resolve',{contracts:unresolved});
   if (!current()) return;
   if (result.results?.length !== unresolved.length) throw Error('Incomplete option resolution');
   const instruments = unresolved.map((c,i) => exactMatch(c,result.results[i]));
   const claimed = new Map([...matches].filter(([,entry]) => entry.instrument).map(([key,entry]) => [entry.instrument.id,key]));
   for (const [i,instrument] of instruments.entries()) {
    if (!instrument) continue;
    const key = contractKey(unresolved[i]);
    if (claimed.has(instrument.id) && claimed.get(instrument.id) !== key) throw Error('Option identity reused');
    claimed.set(instrument.id,key);
   }
   unresolved.forEach((contract,i) => {
    const key = contractKey(contract);
    matches.delete(key);
    matches.set(key,{instrument:instruments[i],retryAt:now()+300_000});
   });
   while (matches.size > MAX_MATCHES) matches.delete(matches.keys().next().value);
   return !ids.length && instruments.some(Boolean);
  }));
  await Promise.all(work);
 }

 function display(ticker, contract) {
  const currentTime = now();
  const active = session(currentTime) !== null;
  const match = contract && matches.get(contractKey(contract));
  const id = match?.instrument?.id;
  return {
   stock:quoteCaption(equity.observations.get(ticker),currentTime,active && equity.available.has(ticker)),
   option:id ? quoteCaption(options.observations.get(id),currentTime,active && currentTime < Date.parse(match.instrument.sellout_datetime) && options.available.has(id)) : null,
   matched:!!id,
   checked:!!match,
   status:!active ? 'Outside verified session' : [...new Set(lanes.map(lane => lane.message).filter(Boolean))].join('. ')
  };
 }

 function retryDemo() {
  blockedUntil = 0;
  for (const lane of lanes) Object.assign(lane,{due:0,errors:0,paused:false,message:''});
 }

 return {tick,display,retryDemo};
}

export function mountScannerQuotes({board,mode,getSnapshot,isStarred}) {
 const demo = mode === 'demo';
 const toolbar = document.createElement('p');
 toolbar.className = 'smallnote';
 toolbar.textContent = demo ? 'Simulated quote test · prices are synthetic. ' : 'Robinhood quotes update about every 30 seconds while this tab is visible. ';
 const status = document.createElement('span');
 status.setAttribute('role','status');
 let scenario;
 if (demo) {
  scenario = document.createElement('select');
  scenario.setAttribute('aria-label','Simulated quote behavior');
  for (const [value,label] of [['fresh','Fresh quotes'],['stale','Old source timestamp'],['missing','Missing quotes'],['throttle','Provider throttles']]) {
   const option = document.createElement('option');
   option.value = value;
   option.textContent = label;
   scenario.append(option);
  }
  toolbar.append(scenario,' ');
 }
 toolbar.append(status);
 board.before(toolbar);
 const cards = () => [...board.querySelectorAll('[data-quote-ticker]')].map(card => {
  const ticker = card.dataset.quoteTicker;
  const contract = card.dataset.quoteContract ? JSON.parse(card.dataset.quoteContract) : null;
  return {card,ticker,contract};
 });
 const poller = createScannerQuotePoller({
  request:demo ? demoQuoteRequest(() => scenario.value) : privateQuoteRequest,
  targets:() => quoteTargets(cards().map(row => {
   const bounds = row.card.getBoundingClientRect();
   return {...row,starred:isStarred(row.ticker),visible:bounds.bottom > 0 && bounds.top < window.innerHeight};
  })),
  session:now => demo ? 0 : quoteSession(getSnapshot(),now),
  visible:() => !document.hidden,
  update:paint
 });

 function setText(node,value){if(node.textContent!==value)node.textContent=value;}

 function paint() {
  if (document.hidden) return;
  const message = poller.display(null,null).status;
  for (const {card,ticker,contract} of cards()) {
   const prices = poller.display(ticker,contract);
   const stock = card.querySelector('[data-live-stock]');
   const option = card.querySelector('[data-live-option]');
   const prefix = demo ? 'Simulated' : 'Robinhood';
   if (stock) setText(stock,prices.stock ? prefix + ' stock · ' + prices.stock : prefix + ' stock quote unavailable');
   if (option && contract) {
    const label = prefix + ' ' + money(contract.strike) + ' ' + contract.side.toUpperCase() + ' · ' + contract.expiry;
    setText(option,label + ' · ' + (prices.option || (prices.matched ? 'quote unavailable' : prices.checked ? 'exact match unavailable' : 'awaiting exact quote match')));
   }
  }
  setText(status,message);
 }

 function update() {
  paint();
  void poller.tick();
 }
 if (demo) scenario.addEventListener('change',() => {poller.retryDemo();update();});
 document.addEventListener('visibilitychange',update);
 window.addEventListener('pageshow',update);
 setInterval(update,1_000);
 return update;
}

export function quoteDemoSnapshot(now = Date.now()) {
 const iso = ms => new Date(ms).toISOString();
 const day = new Date(now).toLocaleDateString('en-CA',{timeZone:'America/New_York'});
 const week = iso(Date.parse(day+'T00:00:00Z') + 7*86_400_000).slice(0,10);
 const option = {side:'put',strike:7,expiry:day,dte:0,bid:.23,ask:.25,volume:72,
  source:'Nasdaq public chain',greeks_verified:false,delta:0,delta_ok:false,quote_valid:true,tight_spread:true};
 return {
  scan_id:'simulated-live-quote-pilot',market_date:day,market_session:'OPEN',
  generated_at:iso(now - 120_000),session_open_at:iso(now - 3600_000),session_close_at:iso(now + 3600_000),
  candidates:[{ticker:'CIFR',market_date:day,bar_complete:true,bar_end:iso(now - 552_000),
   price:6.93,direction:'DOWN',day_move:-6.09,open_move:-10.34,move_5m:-.86,recent_move:-1.19,volume_ratio:.41,
   catalyst_level:'NONE',execution_state:'TRIGGERED',setup_qualified:false,score:60,
   trigger_price:6.99,invalidation_price:7.13,chain_status:'SUCCESS',options:[option],
   expiry_groups:{week:{chain_status:'SUCCESS',options:[{...option,expiry:week,dte:7}]}}}]
 };
}

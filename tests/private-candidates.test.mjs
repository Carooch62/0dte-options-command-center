import test from 'node:test';
import assert from 'node:assert/strict';
import {projectCandidates,contractRequest,resolveContracts,readSnapshot} from '../private-candidates.js';
const c={ticker:'SPY',expiry:'2026-10-16',strike:772,side:'put'},chain='11111111-1111-1111-1111-111111111111',id='22222222-2222-2222-2222-222222222222';
const research={quote_valid:true,near_atm:true,delta_ok:true,usable_spread:true,volume:20,dte:2};
const instrument=()=>({id,chain_id:chain,chain_symbol:c.ticker,expiration_date:c.expiry,strike_price:'772.0000',type:'put',state:'active',tradability:'tradable',trade_value_multiplier:'100',sellout_datetime:'2026-10-16T19:45:00Z',account_number:'never-return'});
const provider=(items=[instrument()],next)=>async(name,args)=>name==='get_option_chains'?{chains:[{id:chain,expiration_dates:[c.expiry]}]}:{instruments:items,next};
test('private projection deduplicates, filters research asks, bounds globally, preserves scan time and scores',()=>{
 const snapshot={generated_at:'2026-10-14T14:02:44Z',candidates:[{ticker:'SPY',score:99,options:Array.from({length:25},(_,n)=>({...c,strike:700+n,ask:.30,...research})),expiry_groups:{x:{options:[{...c,strike:700,ask:.30,...research},{...c,strike:800,ask:.31},{...c,strike:900,ask:null}]}}}]};
 const before=JSON.stringify(snapshot),p=projectCandidates(snapshot);
 assert.equal(p.included_contracts,2);assert.equal(p.total_contracts,25);assert.equal(p.omitted_contracts,23);assert.equal(p.scanned_contracts,27);assert.equal(p.generated_at,snapshot.generated_at);assert.equal(JSON.stringify(snapshot),before);assert.equal(p.candidates[0].score,undefined);
});
test('invalid/zero/nonfinite asks and malformed identities are excluded; invalid snapshot is rejected',()=>{
 const p=projectCandidates({generated_at:'2026-10-14T14:00:00Z',candidates:[{ticker:'SPY',options:[...[-1,0,null,'Infinity',''].map(ask=>({...c,ask})),{...c,ask:.20,expiry:'2026-02-30'}]}]});assert.equal(p.included_contracts,0);assert.throws(()=>projectCandidates({candidates:[]}));
});
test('bounded snapshot reader rejects both announced and streamed oversize',async()=>{
 await assert.rejects(readSnapshot(new Response('abc',{headers:{'Content-Length':'30'}}),2),/limit/);
 await assert.rejects(readSnapshot(new Response('abc'),2),/limit/);
});
test('contract requests reject excessive, duplicate, invalid dates and arbitrary operations',()=>{
 assert.deepEqual(contractRequest({contracts:[c]}),[c]);
 for(const body of [{contracts:[]},{contracts:Array(21).fill(c)},{contracts:[c,c]},{contracts:[{...c,expiry:'2026-02-30'}]},{contracts:[{...c,side:'order'}]}])assert.throws(()=>contractRequest(body));
});
test('exact metadata is sanitized and all chains for an expiration are queried',async()=>{
 const calls=[];const call=async(name,args)=>{calls.push({name,args});return provider()(name,args);};
 const r=await resolveContracts([c],call);assert.equal(r[0].status,'EXACT_METADATA_MATCH');assert.equal(r[0].instrument.account_number,undefined);assert.equal(calls[1].args.chain_id,chain);assert.equal(calls[1].args.strike_price,'772');
 const second='33333333-3333-3333-3333-333333333333';
 const ambiguous=await resolveContracts([c],async(name,args)=>name==='get_option_chains'?{chains:[chain,second].map(id=>({id,expiration_dates:[c.expiry]}))}:{instruments:[{...instrument(),id:args.chain_id,chain_id:args.chain_id}]});
 assert.equal(ambiguous[0].status,'AMBIGUOUS_CONTRACT');assert.equal(ambiguous[0].instrument,null);
});
test('missing, malformed, mismatched and incomplete metadata never produce a mapping',async()=>{
 assert.equal((await resolveContracts([c],provider([])))[0].status,'NO_CONTRACT_MATCH');
 for(const key of ['chain_symbol','chain_id','expiration_date','type','strike_price','id']){const i=instrument();i[key]='wrong';await assert.rejects(resolveContracts([c],provider([i])),/identity/);}
 assert.equal((await resolveContracts([c],provider([instrument()],'repeat')))[0].status,'INCOMPLETE_METADATA');
});
test('compact round trip preserves timestamps and refuses malformed coverage and large batches',async()=>{
 const source={generated_at:'2026-10-14T14:00:00Z',candidates:[{ticker:'SPY',options:[{...c,ask:.20,...research}]}]},p=projectCandidates(source);
 assert.deepEqual(await readSnapshot(Response.json(p)),p);
 await assert.rejects(readSnapshot(Response.json({...p,included_contracts:3})),/coverage/);
 await assert.rejects(readSnapshot(Response.json({...p,candidates:Array(21).fill(p.candidates[0])})),/batch/);
});
test('generation removes obsolete batches when retained snapshot is unreadable without failing the scan',async()=>{
 const {mkdtemp,writeFile,readFile,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');const {writeCandidateBatch}=await import('../scripts/write-candidate-batch.mjs');
 const dir=await mkdtemp(join(tmpdir(),'candidate-batch-'));
 try{await writeFile(join(dir,'market-dashboard.json'),JSON.stringify({generated_at:'2026-10-14T14:00:00Z',candidates:[{ticker:'SPY',options:[{...c,ask:.2,...research}]}]}));assert.equal((await writeCandidateBatch(dir)).status,'AVAILABLE');assert.equal(JSON.parse(await readFile(join(dir,'candidate-quote-batch.json'),'utf8')).generated_at,'2026-10-14T14:00:00Z');await writeFile(join(dir,'market-dashboard.json'),'bad');assert.equal((await writeCandidateBatch(dir)).status,'UNAVAILABLE');await assert.rejects(readFile(join(dir,'candidate-quote-batch.json')));}finally{await rm(dir,{recursive:true,force:true});}
});

test('nullable empty provider lists and terminal cursor are treated as missing or complete, never ambiguous success',async()=>{
 assert.equal((await resolveContracts([c],async()=>({chains:null})))[0].status,'NO_CONTRACT_MATCH');
 assert.equal((await resolveContracts([c],provider(null,null)))[0].status,'NO_CONTRACT_MATCH');
 assert.equal((await resolveContracts([c],provider([instrument()],null)))[0].status,'EXACT_METADATA_MATCH');
});

test('price alone cannot pass; each missing or failed non-delta research screen excludes the contract',()=>{
 const make=o=>projectCandidates({generated_at:'2026-10-14T14:00:00Z',candidates:[{ticker:'SPY',options:[{...c,ask:.20,...o}]}]});
 assert.equal(make({}).included_contracts,0);
 for(const field of ['quote_valid','near_atm','usable_spread','volume','dte']){const o={...research};delete o[field];assert.equal(make(o).included_contracts,0,field);}
 for(const field of ['quote_valid','near_atm','usable_spread'])assert.equal(make({...research,[field]:false}).included_contracts,0,field);
 assert.equal(make({...research,volume:19}).included_contracts,0);assert.equal(make({...research,dte:15}).included_contracts,0);
});
test('batch respects published contract scores, two per ticker, global 20 and discloses research rejects',()=>{
 const tickers=Array.from({length:12},(_,n)=>'T'+n);
 const s={generated_at:'2026-10-14T14:00:00Z',candidates:tickers.map(ticker=>({ticker,score:20,options:Array.from({length:4},(_,n)=>({...c,ticker,strike:100+n,ask:.20,...research,contract_score:n}))}))};
 const before=JSON.stringify(s),p=projectCandidates(s);assert.equal(p.included_contracts,20);assert.equal(p.qualifying_contracts,48);assert.equal(p.omitted_contracts,28);assert.equal(JSON.stringify(s),before);
 assert.deepEqual(p.candidates.slice(0,2).map(x=>x.options[0].strike),[103,102]);for(const ticker of tickers)assert.ok(p.candidates.filter(x=>x.ticker===ticker).length<=2);
 const rejected=projectCandidates({generated_at:s.generated_at,candidates:[{ticker:'SPY',options:[{...c,ask:.20}]}]});assert.equal(rejected.price_qualifying_contracts,1);assert.equal(rejected.research_rejected_contracts,1);assert.equal(rejected.included_contracts,0);
});

test('unverified public delta can reach private quote check without passing final eligibility',()=>{
 const p=projectCandidates({generated_at:'2026-10-14T14:00:00Z',candidates:[{ticker:'SPY',options:[{...c,ask:.20,...research,delta_ok:false,greeks_verified:false,delta:0}]}]});
 assert.equal(p.included_contracts,1);assert.equal(p.candidates[0].options[0].delta_ok,undefined);
 const failed=projectCandidates({generated_at:'2026-10-14T14:00:00Z',candidates:[{ticker:'SPY',options:[{...c,ask:.20,...research,delta_ok:false,greeks_verified:true,delta:.2}]}]});assert.equal(failed.included_contracts,0);
});
test('old price-only batches are rejected until a screened batch is regenerated',async()=>{
 const p=projectCandidates({generated_at:'2026-10-14T14:00:00Z',candidates:[]});delete p.selection_policy;await assert.rejects(readSnapshot(Response.json(p)),/batch/);
});

test('private handoff carries bounded same-scan setup context',()=>{
 const p=projectCandidates({scan_id:'scan-1',generated_at:'2026-10-14T14:00:00Z',candidates:[{ticker:'SPY',direction:'DOWN',execution_state:'TRIGGERED',setup_qualified:true,qualification_checks:{catalyst_confirmed:true},qualification_reasons:[],bar_end:'2026-10-14T13:55:00Z',options:[{...c,ask:.2,...research}]}]});
 assert.deepEqual(p.candidates[0].options[0].setup_context,{scan_id:'scan-1',bar_end:'2026-10-14T13:55:00Z',execution_state:'TRIGGERED',setup_qualified:true,qualification_checks:{current_session_data:false,direction_confirmed:false,momentum_confirmed:false,acceleration_confirmed:false,catalyst_confirmed:true},qualification_reasons:[],direction:'DOWN',side:'put',dte:2,near_atm:true,volume:20});
});
test('isolated batch provenance is explicit while production remains the default',()=>{
 const snapshot={generated_at:'2026-10-14T14:00:00Z',candidates:[]};
 assert.equal(projectCandidates(snapshot).environment,'production');
 const isolated=projectCandidates(snapshot,{environment:'isolated_test',source:'test/post-20261119 / market-dashboard.json'});
 assert.equal(isolated.environment,'isolated_test');
 const withCoverage={...snapshot,coverage:{chain_status_counts:{SUCCESS:4,EMPTY_UNVERIFIED:70}}};
 assert.deepEqual(projectCandidates(withCoverage,{environment:'isolated_test'}).same_day_chain_coverage,{SUCCESS:4,EMPTY_UNVERIFIED:70,SOURCE_FAILURE:0});
 assert.equal(projectCandidates(withCoverage).same_day_chain_coverage,undefined);
 assert.match(isolated.source,/test\/post-20261119/);
});

test('confirmed setups receive bounded private slots ahead of unconfirmed rows',()=>{
 const rows=Array.from({length:21},(_,n)=>({ticker:'T'+n,setup_qualified:n===20,execution_state:n===20?'TRIGGERED':'PASS',options:[{ticker:'T'+n,expiry:'2026-10-16',strike:10,side:'call',ask:.2,quote_valid:true,near_atm:true,delta_ok:true,usable_spread:true,volume:20,dte:2}]}));
 const p=projectCandidates({generated_at:'2026-10-14T14:00:00Z',scan_id:'s',candidates:rows});assert.equal(p.included_contracts,20);assert.equal(p.candidates[0].ticker,'T20');
});

test('batch counts setup reasons across eligible groups and preserves explicit checks',()=>{
 const p=projectCandidates({generated_at:'2026-10-14T14:00:00Z',candidates:[{ticker:'SPY',setup_qualified:false,qualification_reasons:['Company-specific catalyst not confirmed'],qualification_checks:{catalyst_confirmed:false,momentum_confirmed:true},options:[{...c,ask:.20,...research}]}]});
 assert.equal(p.setup_rejection_counts['Company-specific catalyst not confirmed'],1);
 assert.equal(p.candidates[0].options[0].setup_context.qualification_checks.momentum_confirmed,true);
});

test('known stock direction excludes the opposite option side from private slots',()=>{
 const p=projectCandidates({generated_at:'2026-10-14T14:00:00Z',candidates:[{ticker:'SPY',direction:'DOWN',options:[{...c,side:'call',ask:.2,...research},{...c,side:'put',ask:.2,...research}]}]});
 assert.equal(p.included_contracts,1);assert.equal(p.candidates[0].options[0].side,'put');
});

test('only the isolated QA publisher allows positive asks without a price band',async()=>{
 const candidates=[.05,.10,.30,.86,1,1.01].map((ask,i)=>({ticker:['A','B','C','D','E','F'][i],options:[{...c,...research,ask}]}));
 const snapshot={generated_at:'2026-10-14T14:00:00Z',candidates};
 const asks=batch=>batch.candidates.map(x=>x.options[0].scanner_ask);
 const production=projectCandidates(snapshot);
 assert.deepEqual(asks(production),[.05,.10,.30]);
 assert.equal(production.qa_ask_range,undefined);
 const isolated=projectCandidates(snapshot,{environment:'isolated_test'});
 assert.deepEqual(isolated.qa_ask_range,{ask_min:0,ask_max:null});
 assert.deepEqual(asks(isolated),[.05,.10,.30,.86,1,1.01]);
 const older={...isolated,qa_ask_range:{ask_min:.10,ask_max:1},candidates:isolated.candidates.slice(1,-1),included_contracts:4,total_contracts:4,qualifying_contracts:4};
 assert.deepEqual(await readSnapshot(Response.json(older)),older);
 assert.deepEqual(await readSnapshot(Response.json(isolated)),isolated);
 await assert.rejects(readSnapshot(Response.json({...isolated,environment:'production'})),/range/);
 await assert.rejects(readSnapshot(Response.json({...isolated,qa_ask_range:{ask_min:.1,ask_max:100}})),/range/);
});

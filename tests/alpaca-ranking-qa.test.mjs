import assert from 'node:assert/strict';
import test from 'node:test';
import {evaluateRankingFixture,mountRankingQa} from '../alpaca-ranking-qa.js';
const evaluate=(overrides={})=>evaluateRankingFixture({askRange:{ask_min:.1,ask_max:1},...overrides});
test('independent synthetic stock leaders follow the selected ask and low-theta preferences',()=>{
 let r=evaluate();assert.equal(r.status,'SYNTHETIC_ONLY');assert.deepEqual(r.rows.map(x=>x.leader.ask),[.86,.40]);
 assert.ok(r.rows.every(x=>x.strict_capture_ready===false&&x.eligibility_effect==='NONE'));
 assert.equal(evaluate({askRange:{ask_min:.1,ask_max:.30}}).rows[0].leader.ask,.26);
 assert.equal(evaluate({askRange:{ask_min:.1,ask_max:.30}}).rows[1].leader,null);
 assert.equal(evaluate({askRange:{ask_min:.86,ask_max:.86}}).rows[0].leader.ask,.86);
 assert.equal(evaluate({preferLowTheta:true}).rows[1].leader.expiry,'2026-12-21');
 assert.equal(evaluate({askRange:{ask_min:1,ask_max:.1}}).status,'INVALID_INPUT');
});
test('each incomplete evidence case abstains for A while B remains independent',()=>{
 for(const scenario of ['missing-quote','partial-discovery','stale-quote','duplicate-quote']){
  const r=evaluate({scenario});assert.equal(r.rows[0].leader,null,scenario);assert.ok(r.rows[1].leader,scenario);
 }
});
test('isolated synthetic UI is gated by hostname and reacts to filters without file inputs or provider calls',()=>{
 const nodes=new Map();
 const get=k=>{if(!nodes.has(k))nodes.set(k,{hidden:true,value:'',checked:false,textContent:'',children:[],handlers:{},addEventListener(event,fn){this.handlers[event]=fn},replaceChildren(){this.children=[]},appendChild(x){this.children.push(x)}});return nodes.get(k)};
 const doc={getElementById:get,createElement:()=>({textContent:''})};
 get('ranking-min').value='.10';get('ranking-max').value='1.00';get('ranking-scenario').value='complete';
 assert.equal(mountRankingQa(doc,'example.com'),false);assert.equal(get('ranking-qa').hidden,true);
 assert.equal(mountRankingQa(doc,'0dte-options-command-center-test.h69htk56cq.workers.dev'),true);
 assert.equal(get('ranking-qa').hidden,false);assert.match(get('ranking-results').children[0].textContent,/\$0\.86 ask/);
 get('ranking-max').value='.30';get('ranking-max').handlers.change();assert.match(get('ranking-results').children[0].textContent,/\$0\.26 ask/);
 get('ranking-scenario').value='missing-quote';get('ranking-scenario').handlers.change();assert.match(get('ranking-results').children[0].textContent,/no leader/);
});

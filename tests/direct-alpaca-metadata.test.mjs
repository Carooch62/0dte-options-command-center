import test from 'node:test';
import assert from 'node:assert/strict';
import {collectAlpacaIdentities} from '../direct-alpaca-metadata.js';
test('private metadata discovery projects exact identities and fails closed on incomplete pages',async()=>{
 const selection={ticker:'FIX',direction:'UP',price:100,marketDate:'2026-12-29',mode:'week'};
 const contract={id:'synthetic-1',symbol:'FIX261231C00101000',root_symbol:'FIX',underlying_symbol:'FIX',underlying_asset_id:'asset-1',
  status:'active',tradable:true,style:'american',type:'call',strike_price:'101',expiration_date:'2026-12-31',size:'100',multiplier:'100',
  deliverables:[{type:'equity',symbol:'FIX',asset_id:'asset-1',amount:'100',allocation_percentage:'100',delayed_settlement:false}],close_price:'0.99'};
 let calls=0;
 const env={enabled:false,current:s=>s===selection,readPage:async q=>{
   calls++;assert.equal(q.type,'call');assert.equal(q.expiration_date_gte,'2026-12-30');assert.equal(q.expiration_date_lte,'2027-01-05');
   return {option_contracts:[contract],next_page_token:null};
 }};
 assert.equal((await collectAlpacaIdentities(selection,env)).status,'DIRECT_DISCOVERY_DISABLED');assert.equal(calls,0);
 const p=await collectAlpacaIdentities(selection,{...env,enabled:true});
 assert.equal(p.source,'alpaca_contracts');assert.deepEqual(p.contracts,[{occ_symbol:contract.symbol,ticker:'FIX',expiry:contract.expiration_date,side:'call',strike:101}]);
 const missing=await collectAlpacaIdentities(selection,{...env,enabled:true,readPage:async()=>({option_contracts:[contract]})});
 assert.equal(missing.status,'DISCOVERY_INCOMPLETE');assert.equal(missing.contracts,undefined);
});

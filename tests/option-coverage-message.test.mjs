import test from 'node:test';
import assert from 'node:assert/strict';
import {coverageReport,emptyBoardMessage} from '../coverage-report.js';

test('deadline counts distinguish interrupted attempts and unstarted chains',()=>{
  const r=coverageReport({chains_attempted:16,chains_not_attempted:181,chain_status_counts:{SOURCE_FAILURE:16},chains_interrupted:4,chains_deadline_not_started:59});
  assert.equal(r.incomplete,true);
  assert.match(r.summary,/16 unavailable \(4 interrupted at the time limit\).*59 not started/);
});
test('attempted provider failures are not complete coverage',()=>{
  assert.equal(coverageReport({chains_attempted:1,chains_not_attempted:0,chain_status_counts:{SOURCE_FAILURE:1}}).incomplete,true);
  assert.equal(coverageReport({chains_attempted:1,chains_not_attempted:0,chain_status_counts:{SUCCESS:1}}).incomplete,false);
});
test('only scoped unknown coverage replaces the ordinary empty filter message',()=>{
  for(const row of [{chain_status:'SOURCE_FAILURE'},{chain_attempted:false},{chain_status:'EMPTY_UNVERIFIED'}])
    assert.match(emptyBoardMessage('contracts',[row]),/Some option chains were unavailable or unverified/);
  for(const [mode,scope] of [['contracts',[]],['contracts',[{chain_status:'SUCCESS'}]],['all',[{chain_status:'SOURCE_FAILURE'}]]])
    assert.match(emptyBoardMessage(mode,scope),/Clear the search or adjust/);
});

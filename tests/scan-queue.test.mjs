import test from 'node:test';
import assert from 'node:assert/strict';
import {blockingScanRun} from '../scan-queue.js';

const now=Date.parse('2026-12-08T16:20:00Z');
const old={id:47899488796, status:'queued', workflow_id:123, head_branch:'main',
  path:'.github/workflows/market-scan.yml', created_at:'2026-12-07T19:11:50Z'};
const newRun={...old,id:48104328510,status:'completed',conclusion:'success',
  run_started_at:'2026-12-08T16:19:00Z'};
const empty=async()=>({total_count:0,jobs:[]});

test('only an old jobless queue record superseded by a healthy production run stops blocking',async()=>{
  assert.equal(await blockingScanRun([newRun,old],async id=>{
    assert.equal(id,old.id);
    return empty();
  },now),undefined);
});

test('does not ignore live runs, recent queues, or a second outstanding run',async()=>{
  const noProbe=async()=>assert.fail('should not query jobs');
  for(const run of [{...old,status:'in_progress'},{...old,created_at:newRun.run_started_at}])
    assert.equal(await blockingScanRun([newRun,run],noProbe,now),run);
  assert.equal(await blockingScanRun([newRun,old,{...old,id:10}],noProbe,now),old);
});

test('does not ignore a mismatch, failed successor, unconfirmed job list, or API error',async()=>{
  for(const run of [{...newRun,head_branch:'test'},{...newRun,workflow_id:124},{...newRun,conclusion:'failure'}])
    assert.equal(await blockingScanRun([run,old],empty,now),old);
  for(const report of [{jobs:[]},{total_count:1,jobs:[]},{total_count:0,jobs:[{}]}])
    assert.equal(await blockingScanRun([newRun,old],async()=>report,now),old);
  assert.equal(await blockingScanRun([newRun,old],async()=>{throw Error('timeout');},now),old);
});

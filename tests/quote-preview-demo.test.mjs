import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../quote-preview-worker.js';
import {runQuotePreview, SCENARIOS} from '../quote-preview-demo.js';

test('complete synthetic cohort stays research-only', async () => {
  const r = await runQuotePreview('complete');
  assert.equal(r.status, 'POOL_READY_FOR_CLIENT_REVIEW');
  assert.equal(r.accepted_observations, 2);
  assert.deepEqual(r.simulated_calls, ['identity-fixture','metadata-fixture','quote-fixture']);
  assert.equal(r.synthetic, true);
  assert.equal(r.live_connection, false);
  assert.equal(r.ranking_effect, 'NONE');
  assert.equal(r.eligibility_effect, 'NONE');
});
for (const scenario of ['partial','stale','wrong-id','strict-blocked']) {
  test('reject synthetic ' + scenario, async () => {
    const r = await runQuotePreview(scenario);
    assert.equal(r.status, 'DIRECT_POOL_UNAVAILABLE');
    assert.equal(r.accepted_observations, 0);
    if (scenario === 'strict-blocked') assert.deepEqual(r.simulated_calls, []);
  });
}
for (const [scenario, status] of [['owner-denied','OWNER_REQUIRED'], ['permission-off','DIRECT_ROUTE_DISABLED']]) {
  test('closed gate: ' + scenario, async () => {
    const r = await runQuotePreview(scenario);
    assert.equal(r.status, status);
    assert.deepEqual(r.simulated_calls, []);
  });
}
test('HTTP surface serves synthetic cases only', async () => {
  for (const scenario of SCENARIOS) {
    const response = await worker.fetch(new Request('https://preview.invalid/?case=' + scenario));
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.match(body, /fictional fixtures only/);
    assert.match(body, /&quot;live_connection&quot;: false/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.equal((await worker.fetch(new Request('https://preview.invalid/?case=https://example.com'))).status, 400);
  assert.equal((await worker.fetch(new Request('https://preview.invalid/', {method:'POST',body:'{}'}))).status, 404);
  assert.equal((await worker.fetch(new Request('https://preview.invalid/private/quotes'))).status, 404);
});

test('synthetic scenarios never call a network provider', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = () => { throw Error('Outbound network forbidden'); };
  try {
    for (const scenario of SCENARIOS) await runQuotePreview(scenario);
  } finally { globalThis.fetch = original; }
});

test('existing Durable Object exports are inert in the preview', async () => {
  const classes = await import('../quote-preview-worker.js');
  for (const name of ['ScanCoordinator','RobinhoodCoordinator','PositionExitMonitor']) {
    const response = await new classes[name]().fetch();
    assert.equal(response.status, 503);
  }
});

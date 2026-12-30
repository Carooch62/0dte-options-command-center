// Synthetic-only fixture for the isolated Cloudflare preview. No network,
// environment secrets, broker credentials, persistence, or order operations.
import {projectCandidates} from './private-candidates.js';
import {prepareDirectOwnerPool} from './direct-owner-pool.js';

export const SCENARIOS = Object.freeze([
  'complete', 'partial', 'stale', 'wrong-id', 'owner-denied', 'permission-off', 'strict-blocked'
]);
const START = Date.parse('2026-12-17T18:20:00Z');
const at = ms => new Date(START + ms).toISOString();
const TICKER = 'FIX', EXPIRY = '2026-12-18';
const REVISION = 'sha256:' + 'a'.repeat(64);
const uuid = n => '22222222-2222-4222-8222-222222222' + n;

export async function runQuotePreview(scenario = 'complete') {
  if (!SCENARIOS.includes(scenario)) throw Error('Unknown synthetic scenario');
  const row = {
    ticker: TICKER, setup_qualified: scenario !== 'strict-blocked', trigger_crossed: true,
    direction: 'UP', execution_state: 'TRIGGERED', bar_end: at(0), bar_complete: true,
    price: 100, chain_status: 'NOT_SCANNED', chain_attempted: false,
    chain_stop_reason: 'DEFERRED_TO_ALPACA_ON_DEMAND', option_route: 'ALPACA_ON_DEMAND',
    options: [], qualification_reasons: [],
    qualification_checks: {current_session_data: true, direction_confirmed: true,
      catalyst_confirmed: true, momentum_confirmed: true}
  };
  const stock = {scan_id: 'test-42', generated_at: at(5000), market_session: 'OPEN',
    option_route: 'ALPACA_ON_DEMAND', candidates: [row]};
  const batch = {...projectCandidates(stock, {environment: 'isolated_test', includeStopReasons: true}),
    scan_revision: REVISION, session_open_at: '2026-12-17T14:30:00Z',
    session_close_at: '2026-12-17T21:00:00Z'};
  const publications = {batch, stock, sourceCommit: 'b'.repeat(40), build: 'c'.repeat(40)};
  const input = {format: 'isolated-direct-owner-pool-v1', scan_id: stock.scan_id,
    scan_revision: REVISION, generated_at: stock.generated_at, ticker: TICKER,
    mode: 'week', range: {ask_min: 0.10, ask_max: 0.30}};
  const strikes = [101, 102];
  const metadata = strikes.map(n => ({
    id: 'fixture-' + n, symbol: 'FIX261218C00' + n + '000',
    root_symbol: TICKER, underlying_symbol: TICKER, underlying_asset_id: 'synthetic-asset',
    status: 'active', tradable: true, style: 'american', type: 'call',
    strike_price: String(n), expiration_date: EXPIRY, size: '100', multiplier: '100',
    deliverables: [{type: 'equity', symbol: TICKER, asset_id: 'synthetic-asset',
      amount: '100', allocation_percentage: '100', delayed_settlement: false}]
  }));
  const instruments = strikes.map(n => ({id: uuid(n), chain_symbol: TICKER,
    expiration_date: EXPIRY, type: 'call', strike_price: String(n),
    trade_value_multiplier: 100, state: 'active', tradability: 'tradable',
    sellout_datetime: '2026-12-18T20:45:00Z'}));
  let clock = START + 7000;
  const simulatedCalls = [];
  // These callbacks return fabricated fixtures only. The booleans below are
  // test inputs to the offline gate, not real authorization or credentials.
  const env = {
    isolatedTest: true, enabled: true, providerPermission: scenario !== 'permission-off',
    now: () => clock, verifyOwner: async () => scenario !== 'owner-denied',
    readCurrent: async () => publications,
    readPage: async () => {
      simulatedCalls.push('identity-fixture'); clock = START + 10000;
      return {option_contracts: metadata, next_page_token: null};
    },
    resolve: async request => {
      simulatedCalls.push('metadata-fixture'); clock = START + 11000;
      return {ok: true, source: 'Robinhood MCP metadata', resolved_at: at(11000),
        results: request.contracts.map((contract, i) =>
          ({contract, status: 'EXACT_METADATA_MATCH', instrument: instruments[i]}))};
    },
    quote: async request => {
      simulatedCalls.push('quote-fixture'); clock = START + 14000;
      const observations = request.instrument_ids.map((id, i) => ({quote: {
        instrument_id: id, updated_at: at(11500), bid_price: 0.24, ask_price: 0.26,
        bid_size: 4, ask_size: 6, delta: i ? 0.4 : 0.33, theta: -0.05, volume: 25
      }}));
      if (scenario === 'partial') observations.pop();
      if (scenario === 'stale') observations[0].quote.updated_at = at(-70000);
      if (scenario === 'wrong-id') observations[0].quote.instrument_id = '33333333-3333-4333-8333-333333333333';
      return {ok: true, source: 'Robinhood MCP', received_at: at(12000),
        missing: [], observations, accounts: [{synthetic: true}]};
    }
  };
  const result = await prepareDirectOwnerPool(input, env);
  return {synthetic: true, live_connection: false, scenario, status: result.status,
    simulated_calls: simulatedCalls, accepted_observations: result.pack?.observations?.length ?? 0,
    ranking_effect: 'NONE', eligibility_effect: 'NONE', orders: 0};
}

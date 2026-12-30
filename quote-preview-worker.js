import {runQuotePreview, SCENARIOS} from './quote-preview-demo.js';

const headers = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff'
};
const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.pathname !== '/') return new Response('Not found', {status: 404});
    const scenario = url.searchParams.get('case') || 'complete';
    if (!SCENARIOS.includes(scenario)) return new Response('Unknown synthetic scenario', {status: 400});
    const result = await runQuotePreview(scenario);
    const options = SCENARIOS.map(s => '<option value="' + s + '"' +
      (s === scenario ? ' selected' : '') + '>' + s + '</option>').join('');
    const html = '<!doctype html><html lang="en"><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>Synthetic quote bridge preview</title><style>body{font:16px system-ui;max-width:42rem;margin:2rem auto;padding:0 1rem;color:#182332}pre{background:#eef2f6;padding:1rem;overflow:auto}button,select{font:inherit;padding:.5rem}</style>' +
      '<h1>Synthetic quote bridge preview</h1><p>This isolated test uses fictional fixtures only. No Robinhood or Alpaca connection, account data, live quotes, or orders.</p>' +
      '<form method="get"><label>Scenario <select name="case">' + options +
      '</select></label> <button>Run synthetic check</button></form><h2>Result</h2><pre>' +
      escape(JSON.stringify(result, null, 2)) + '</pre></html>';
    return new Response(html, {headers});
  }
};

// Cloudflare requires the existing test Worker's Durable Object class names
// in every uploaded version. This preview has no bindings and cannot use them.
class DisabledPreviewObject {
  async fetch() { return new Response('Disabled in synthetic preview', {status: 503}); }
}
export class ScanCoordinator extends DisabledPreviewObject {}
export class RobinhoodCoordinator extends DisabledPreviewObject {}
export class PositionExitMonitor extends DisabledPreviewObject {}

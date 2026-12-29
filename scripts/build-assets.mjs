import { copyFileSync, writeFileSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, normalize } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
// Explicit allowlist: never publish server code, credentials, or brokerage data.
const assets = [
  "index.html",
  "dashboard.html",
  "dashboard_v2.html",
  "dashboard_glass.html",
  "dashboard_clean.html",
  "dashboard_liquid.html",
  "dashboard-clean-app.js",
  "dashboard-option-quotes.js",
  "contract-ask-range.js",
  "dashboard-quote-validation.js",
  "quote-poller.js",
  "dashboard-position-plans.js",
  "trade-exit-assistant.js",
  "exit-benchmarks.js",
  "coverage-report.js",
  "contract-watch.js",
  "dashboard_glass_previous.html",
  "dashboard_mobile_preview.html",
  "dashboard-mobile.css",
  "dashboard-workspace.css",
  "connection-ui.css",
  "dashboard-app-previous.js",
  "dashboard-app.js",
  "dashboard-logic.js",
  "dashboard-delivery.js",
  "signal-checklist.js",
  "refresh-progress.js",
  "trade-review.js",
  "brokerage.html",
  "dashboard-broker.js",
  "dashboard-broker-logic.js",
  "brokerage-history.js",
  "execution-evidence.js",
  "robinhood-review.js",
  "robinhood-panel.js",
  "robinhood-connect.js",
  "server-evidence-link.js",
  "candidate-quotes.html",
  "candidate-quotes.js",
  "private-candidates.js",
  "candidate-quotes-panel.js",
  "private-setup-check.js",
  "private-contract-rank.js",
  "isolated-suggestion-handoff.js",
  "quote-review-bridge.js",
  "quote-evidence.js",
  "quote-session.js",
  "quote-timing.js",
  "private-request.js",
  "shadow-review.html",
  "shadow-review.js",
  "shadow-review-panel.js"
];
if (process.env.INCLUDE_ISOLATED_QUOTE_REVIEW === 'true') {
  assets.push("on-demand-option-quote.html", "on-demand-option-quote.js", "on-demand-option-quote-panel.js", "manual-quote-fallback.js");
  assets.push("alpaca-option-quote.html", "alpaca-quote-panel.js", "alpaca-pool-display.js", "alpaca-discovery-handoff.js", "direct-alpaca-metadata.js", "direct-pool-bridge.js", "direct-pool-transport.js");
  assets.push("alpaca-ranking-qa.html", "alpaca-ranking-qa.js", "alpaca-research-rank.js");
}
for (const file of assets) {
  if (!statSync(join(root, file)).isFile()) throw new Error('Missing browser asset: ' + file);
}
// A missing imported module prevents the whole page from initializing.
for (const file of assets.filter(file => file.endsWith('.js'))) {
  const source = readFileSync(join(root, file), 'utf8');
  for (const match of source.matchAll(/(?:from\s*|import\s*)['"](\.[^'"]+)['"]/g)) {
    const dependency = normalize(join(dirname(file), match[1].split(/[?#]/)[0]));
    if (!assets.includes(dependency)) throw new Error(`Unpublished browser dependency: ${file} -> ${dependency}`);
  }
}
const output = join(root, 'public');
rmSync(output, { recursive: true, force: true });
mkdirSync(output);
for (const file of assets) copyFileSync(join(root, file), join(output, file));
console.log('Prepared ' + assets.length + ' browser assets in public/');

// Only the isolated build can stamp a prospective per-stock display.
if (assets.includes('alpaca-option-quote.html') && process.env.GITHUB_SHA) {
  const sha=process.env.GITHUB_SHA;
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('Invalid test build');
  const page=join(output,'alpaca-option-quote.html');
  const html=readFileSync(page,'utf8');
  if (html.split('__POOL_BUILD_SHA__').length!==2) throw Error('Missing isolated pool build stamp');
  writeFileSync(page,html.replace('__POOL_BUILD_SHA__',sha));
}

# Production suggestion evaluator (not enabled)
 
`evaluateProductionSuggestion` is a pure, per-stock review function. It does not fetch data, expose an HTTP endpoint, store quotes, send alerts, or submit orders. It is not connected to the production dashboard by this change.
 
## Trust boundary
A future owner-only, on-demand server route must independently authenticate the owner and establish provider authorization for the hosted use. It must read the current production publication itself, discover the complete standard contract cohort, bind discovery to the exact scan/stock/expiration filter, and obtain an actual fresh quote-only broker response for every identity. Do not accept browser-provided snapshots, metadata, source labels, or quote packs as proof. This evaluator checks consistency, not the authenticity of a provider response.
 
## Behavior
- Requires a fresh, open-session completed stock bar, a crossed trigger and the existing strict stock qualification checks.
- Keeps 0DTE and 1–7 DTE separate; applies the selected ask range and theta preference/cap. Requires exact OCC identity, standard tradable contract, fresh two-sided quote and size, signed 0.30–0.50 delta, volume of at least 20, and spread no wider than $0.10 / 30%.
- Rejects incomplete, duplicate, stale, future, mismatched, account-bearing or ambiguous evidence. The earliest quote expiry limits the whole cohort's validity. If no contract qualifies, returns no suggestion.
- Ranks within each stock by spread, strike distance, volume, optional theta, then ask. This is not a calibrated probability of profit. Verify any fill and costs separately.
 
Before enabling a route, separately prove provider permission, real authenticated end-to-end delivery, complete coverage, the actual UI/filters, and strict provenance. A technical check is not a five-session strategy-performance result. The fixtures in the accompanying test are synthetic, not live verification.
 
Run `node --test tests/production-suggestion-evaluator.test.mjs`.

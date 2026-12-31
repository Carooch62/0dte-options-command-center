# Owner-initiated Alpaca → Robinhood suggestion bridge

This draft adds a separate private review path. It does not repair or call Nasdaq, alter scanner eligibility, place orders, send alerts, or run background broker requests. The route is **disabled by default** and is not a production release.

## Flow

1. An authenticated owner explicitly chooses one fresh, crossed, fully qualified stock and the dashboard's 0DTE or 1–7 DTE, ask and theta filters.
2. The server reads the current production publication, independently checks the selection and deadlines, and discovers standard contract identities using the existing Alpaca paper API. It does not use indicative prices as quotes.
3. Only after complete discovery does the separately authorized Robinhood client resolve each exact identity and request one complete quote cohort. The current bound is 20 identities. A larger, partial, stale, mismatched or ambiguous cohort produces no recommendation.
4. The server checks the publication again, applies the per-stock evaluator, and returns only the best passing review candidate and its original quote time. Results expire at the earliest quote/stock deadline. It never returns a full quote file or account data.

## Release and permission gates

- No configuration is enabled by this change. The route requires both `PRODUCTION_SUGGESTION_ROUTE_ENABLED=true` and `ROBINHOOD_HOSTED_QUOTES_APPROVED=true`, existing private owner authentication, the configured Alpaca keys and an existing authorized Robinhood session. The flags do **not** establish provider permission.
- Do not set the hosted-approval flag until Robinhood has confirmed this specific Cloudflare/OAuth use, owner-only read-only access, request limits and data handling in writing. The ChatGPT connector's authorization is separate.
- Independently review the code, verify the hosted owner's sign-in, and run one explicitly initiated, fresh, complete end-to-end test before any production activation. Use only the existing $0 entitlements; no subscription or new trading permissions. Keep the earlier production release/rollback procedure.
- The result is a heuristic review candidate, not a calibrated profit probability or a promise. Strategy performance remains a separate 5/10/15 study. Do not count synthetic tests as live passes.

Run `node --test tests/production-quote-bridge.test.mjs`. Tests use synthetic fixtures and make no provider calls.

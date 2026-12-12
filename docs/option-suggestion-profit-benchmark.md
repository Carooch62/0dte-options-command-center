# Option ranking: 15-minute shadow evaluation

Goal: rank exact calls or puts for the same stock trigger by evidence of a positive **fee-adjusted sell-to-close outcome**, not by the stock score, option delta, or the first match under the premium cap. This does not change the published scanner or submit orders.

## First benchmark
Use the first independently timed executable-looking quote with a bid and ask and size for one standard contract. Use the entry ask, and compare it to the first exact-identity exit bid at 5, 10, and 15 minutes. Keep these horizons separate; never select the best exit after the fact. For the first intraday benchmark, 15 minutes is the primary horizon. The observation must have a quote timestamp and a receipt timestamp, arrive no later than 60 seconds after its target, and not extend beyond the valid contract and market session. Before interpreting results, compare against explicit broker round-trip fees. A broker fill is not implied by a displayed quote and spread.

At the trigger record every eligible alternative and its frozen baseline rank, even those not selected or with missing exits. Compare the top pick to the previous first qualifying contract and a simple cost/liquidity baseline on the *same* trigger and horizon. Report comparison coverage, fraction positive net of fees, mean net result, and downside. Measure by stock trigger and hold out entire later sessions; no random split of rows from the same event. Do not publish estimated probabilities until an out-of-sample evaluation supports them. Losses and missing market data have separate counts.

## Diagnostics
`node scripts/audit-option-profit-readiness.mjs data/option-observations.json` reports what can be measured and what is missing. The legacy archive has 240 observations across 32 sessions and no timed entry/exit pair a ranker can use. Do not export private broker files to GitHub; run the audit locally on authorized normalized samples. Review capture session/expiry validity and disjoint candidate groups before aggregating any returned counts. The script does not promote any result to a live recommendation.

## Full candidate-set intake and paired holdout (offline, v1)

The new CLI is separate from the winner-only isolated suggestion handoff. It does not arm a browser button, issue quote requests, or change any eligibility or ranking policy. Do not use a winner-only export or replay as a candidate set. Until a prospective upstream exporter supplies the independent full universe and matching books, the benchmark is evidence-pending.

Run only on authorized, normalized local inputs outside the repository:

```sh
umask 077
node scripts/audit-candidate-set-profit.mjs freeze /private/candidate-set.json > /private/frozen-set.json
node scripts/audit-candidate-set-profit.mjs compare /private/holdout-input.json > /private/holdout-report.json
```

Freeze within 60 seconds of the shared decision. The input is a single stock trigger:
- cohort ISOLATED_CANDIDATE_SET; trigger_id, scan_id, scan_revision (immutable SHA or sha256 digest), build_sha, rank_version; ticker, side (call/put), stock_state TRIGGERED or CONFIRMED, setup_qualified true.
- market_date, session_open_at, session_close_at, decision_at with timezone offsets, from trusted exchange session data; policy is the exact frozen eligibility policy.
- expected_contract_ids: independent full eligible universe enumerated by the source BEFORE selecting the winner; IDs use TICKER:YYYY-MM-DD:call|put:strike (canonical numeric strike). Do not derive this list from the winners or the successfully quoted subset.
- candidates: exactly one row per declared ID, with contract_id, expiry, strike, authoritative exact-contract trade_by, frozen features object, proposed_rank and baseline_rank (each a complete permutation from 1 through N), entry_quote (or null for missing), standard_contract, contract_multiplier, round_trip_fees_per_contract (null if unknown).
- entry_quote: contract_id, bid, ask, ask_size, quote_at, received_at and timing_verified; must be a valid sized exact book observed no earlier than 60 seconds before the shared decision, received before or at decision, and inside the session. Only use original provider/receipt timestamps and verified standard contracts. No copying public indicative prices into broker book fields.

The frozen JSON includes a capture_id digest. Comparison accepts an object with captures (array of unmodified frozen sets), outcomes (array of {capture_id, contract_id, markouts}), development_sessions and holdout_sessions (explicit ISO market dates; holdout strictly later than all development). Each markout key is 5, 10 or 15 and contains the first independently captured eligible exact bid/ask book, bid_size, quote_at, received_at and timing_verified. Keep missing candidate rows and markouts missing. The existing winner-only capture tool does not supply full-set markouts; the caller must retain all alternatives and use a prospective first-eligible receipt process, not choose the most favorable mark. No mark can precede freeze or reach the contract deadline. The comparator does not authenticate the upstream source or independently reconstruct first receipt from a quote history.

The cost/liquidity baseline is exploratory and fixed here as lowest frozen entry ask, then narrower absolute spread, greater displayed ask size, then baseline rank. If any entry book is missing, that baseline is unscoreable. All three methods are evaluated on identical paired triggers, per horizon; report complete-candidate trigger counts, candidate missing reasons, comparison coverage, positive fraction, mean net, loss count, worst net and paired differences. All supplied holdout dates with no capture are listed separately; unknown triggers never become zero-loss observations. The report is SHADOW_ONLY even if all test fixtures pass.

Limitations: declared membership equality does not prove the upstream scanner enumerated every eligible contract or captured every trigger. Trusted exchange holidays/early closures, broker deadlines, first eligible receipt, rank/feature provenance and private quote authorization still need upstream verification; the digest is not a signature. The proposed rank and policy must be frozen before the holdout and not tuned from it. No minimum sample size or production promotion threshold has been selected. Preserve development and holdout sessions separately; do not treat synthetic tests as market evidence.

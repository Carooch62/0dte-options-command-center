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
- candidates: exactly one row per declared ID, with contract_id, expiry, strike, authoritative exact-contract trade_by (null if unavailable and no admitted entry), frozen features object, proposed_rank and baseline_rank (each a complete permutation from 1 through N), entry_quote (or null for missing), standard_contract, contract_multiplier, round_trip_fees_per_contract (null if unknown).
- entry_quote: contract_id, bid, ask, ask_size, quote_at, received_at and timing_verified; must be a valid sized exact book observed no earlier than 60 seconds before the shared decision, received before or at decision, and inside the session. Only use original provider/receipt timestamps and verified standard contracts. No copying public indicative prices into broker book fields.

The frozen JSON includes a capture_id digest. Comparison accepts an object with captures (array of unmodified frozen sets), outcomes (array of {capture_id, contract_id, markouts}), development_sessions and holdout_sessions (explicit ISO market dates; holdout strictly later than all development). Each markout key is 5, 10 or 15 and contains the first independently captured eligible exact bid/ask book, bid_size, quote_at, received_at and timing_verified. Keep missing candidate rows and markouts missing. The existing winner-only capture tool does not supply full-set markouts; the caller must retain all alternatives and use a prospective first-eligible receipt process, not choose the most favorable mark. No mark can precede freeze or reach the contract deadline. The comparator does not authenticate the upstream source or independently reconstruct first receipt from a quote history.

The cost/liquidity baseline is exploratory and fixed here as lowest frozen entry ask, then narrower absolute spread, greater displayed ask size, then baseline rank. If any entry book is missing, that baseline is unscoreable. All three methods are evaluated on identical paired triggers, per horizon; report complete-candidate trigger counts, candidate missing reasons, comparison coverage, positive fraction, mean net, loss count, worst net and paired differences. All supplied holdout dates with no capture are listed separately; unknown triggers never become zero-loss observations. The report is SHADOW_ONLY even if all test fixtures pass.

Limitations: declared membership equality does not prove the upstream scanner enumerated every eligible contract or captured every trigger. Trusted exchange holidays/early closures, broker deadlines, first eligible receipt, rank/feature provenance and private quote authorization still need upstream verification; the digest is not a signature. The proposed rank and policy must be frozen before the holdout and not tuned from it. No minimum sample size or production promotion threshold has been selected. Preserve development and holdout sessions separately; do not treat synthetic tests as market evidence.

## Local published-pool adapter and first-receipt capture

The existing private panel is deliberately limited to two contracts per ticker and 20 in total. That batch (including the winning row) must not be passed off as the full universe. The new local adapter enumerates the published snapshot's options and expiry groups before those quote caps; identical repeated identities are deduplicated and conflicting copies rejected. It uses the isolated uncapped QA ask policy, published research screens, and retains pending private delta as unverified. It does not redefine production eligibility or prove completeness of upstream exchange-chain coverage.

Use only in the approved isolated workflow on local private inputs:

```sh
umask 077
node scripts/audit-candidate-set-profit.mjs enumerate /private/source.json > /private/pool.json
node scripts/audit-candidate-set-profit.mjs freeze-pool /private/decision.json > /private/frozen-wrapper.json
node scripts/audit-candidate-set-profit.mjs markouts /private/markout-input.json > /private/markout-wrapper.json
```

Source input: {snapshot, health, scan_revision, ticker}. Supply full published scanner snapshot and matching health from the same immutable isolated source revision; scan IDs, generated timestamps, OPEN state and session clocks must agree. Source digest fingerprints the provided objects but cannot authenticate the revision or prove all chains were published. The adapter requires an actual qualified TRIGGERED/CONFIRMED stock row, completed bar and valid session clocks.

Decision input adds build_sha, rank_version, trigger_id, decision_at, ranked and history. Each ranked row must cover exactly one enumerated identity, include proposed_rank and baseline_rank, independently verified private_delta_verified boolean, authoritative trade_by (null if missing), and known round_trip_fees_per_contract (null if unknown). The adapter does not invent ranks, deadlines, fees or delta verification; missing deadline/private delta yields no admitted entry, but the candidate stays in the pool. History is the authorized local quote-only observations array (existing export's observations field), not positions/orders; only explicit passing Robinhood Quotes standard multiplier books with original clocks and required displayed size can be selected. Freeze within 60 seconds of decision. The wrapper contains frozen and diagnostics; preserve both privately.

Markout input is {frozen, history}; pass the frozen object from the wrapper and the accumulated private quote observations. Every candidate produces an outcome row even when no marks are usable. For each window, first eligible receipt wins regardless of price; conflicting first receipts remain missing, and later receipts cannot substitute for a conflict. The result's outcomes array can be used directly in compare input. The adapter does not fetch or schedule any quotes and cannot establish whether an earlier receipt was omitted from supplied history. Capture diagnostics distinguish missing, upcoming, open, deadline and conflicts.

No hosted exporter/packet route has been changed. A genuine prospective test still requires an immutable full snapshot handoff, independent rank and delta evidence, verified deadlines/fees, and an approved capture process covering all alternatives. The published-screen pool includes pending private-delta candidates and is not a fully verified tradable set; no promotion or probabilities follow from this exploratory comparison. Do not use historical packets as prospective observations or upload private inputs to GitHub.

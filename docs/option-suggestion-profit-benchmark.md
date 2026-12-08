# Option ranking: 15-minute shadow evaluation

Goal: rank exact calls or puts for the same stock trigger by evidence of a positive **fee-adjusted sell-to-close outcome**, not by the stock score, option delta, or the first match under the premium cap. This does not change the published scanner or submit orders.

## First benchmark
Use the first independently timed executable-looking quote with a bid and ask and size for one standard contract. Use the entry ask, and compare it to the first exact-identity exit bid at 5, 10, and 15 minutes. Keep these horizons separate; never select the best exit after the fact. For the first intraday benchmark, 15 minutes is the primary horizon. The observation must have a quote timestamp and a receipt timestamp, arrive no later than 60 seconds after its target, and not extend beyond the valid contract and market session. Before interpreting results, compare against explicit broker round-trip fees. A broker fill is not implied by a displayed quote and spread.

At the trigger record every eligible alternative and its frozen baseline rank, even those not selected or with missing exits. Compare the top pick to the previous first qualifying contract and a simple cost/liquidity baseline on the *same* trigger and horizon. Report comparison coverage, fraction positive net of fees, mean net result, and downside. Measure by stock trigger and hold out entire later sessions; no random split of rows from the same event. Do not publish estimated probabilities until an out-of-sample evaluation supports them. Losses and missing market data have separate counts.

## Diagnostics
`node scripts/audit-option-profit-readiness.mjs data/option-observations.json` reports what can be measured and what is missing. The legacy archive has 240 observations across 32 sessions and no timed entry/exit pair a ranker can use. Do not export private broker files to GitHub; run the audit locally on authorized normalized samples. Review capture session/expiry validity and disjoint candidate groups before aggregating any returned counts. The script does not promote any result to a live recommendation.

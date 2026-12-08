# Isolated suggestion outcome capture

Tools for the **test** workstream only. Do not use outputs as orders, fills, a suggestion leaderboard, or proof of five qualifying sessions. No network calls, automatic polling or writes to the dashboard. Quote files and outputs stay private, outside the repository. This change does not add a dashboard handoff; actual displayed evidence needs a separate test-only hook at the place where the top row is rendered. Do not hand-label a historical replay as a display observation.

## Record the inputs before the outcome

The test dashboard handoff should supply the rendered winner—not a contract reconstructed from a later screenshot or current dashboard filters:

- `display.cohort`: `ISOLATED_DISPLAY` only for a prospective isolated render; otherwise `PINNED_REPLAY`. Replays never enter the benchmark.
- `display.scan_id`, `build_sha` (40-character deployed or pinned revision), `rank_version`, `generated_at`, `bar_end`, `rendered_at`, and `session: {date,open_at,close_at}` (exchange session and original clocks). The scan and completed bar must be no older than eight minutes at the render. The real test freeze must be performed within 60 seconds of render; this is not a backfill tool.
- `display.bar_complete`, `setup_qualified`, `stock_state`, and `direction` from the matched scanner row. Only qualified `TRIGGERED` or `CONFIRMED` pass this research route. A production top card can exist for other states; do not count those here.
- `display.rank` (1), `display_label` (`DELTA_SCREENED` or `UNVERIFIED_SUGGESTION`), `displayed_ask`, and `contract: {ticker,expiry,side,strike}`. Rank is for that stock/card under that display policy, not global.
- `display.filters: {ask_min,ask_max,expiry_window,theta_limit_pct,prefer_low_theta}`. Preserve the actual ask bounds (for example $0.10–$1.00); this is not a change to the separate $0.10–$0.30 verified QA cohort.
- Top-level `quote`: if available, the exact single passing entry observation from the existing isolated `quote-evidence.js` export. It needs original provider and receipt clocks, a passing read-only Robinhood book, verified standard multiplier and displayed ask depth. The original public display ask remains separate. No entry evidence is still a useful record, but no benchmark is emitted.
- Top-level `trade_by`: manually supplied authoritative broker decision/exit deadline for **that exact contract**; missing fails closed. `future_sessions` (optional) are the next up to five consecutive trading sessions from a trusted exchange calendar, in order. The utility validates shape and order, not that the caller has not skipped a day. Early closures must use the actual contract/session bounds. `round_trip_fees_per_contract` is optional; if unknown, omit or use null. Do not guess fees, sizes, timestamps, or contract settlement.

## Run privately

```sh
umask 077
node scripts/capture-suggestion-evidence.mjs freeze /private/handoff.json > /private/frozen.json
node scripts/capture-suggestion-evidence.mjs checkpoints /private/frozen.json /private/quote-export.json > /private/outcomes.json
```

Use local private paths and avoid public CI or action logs for real inputs. Only the benchmark-shaped object is intended as an input row for the separate offline profit comparison in draft PR #200. An export digest detects accidental edits to the frozen record; it is not a signature or proof that a display occurred.

5/10/15-minute windows require both original provider time and receipt in the minute beginning at the checkpoint. Close references use the final minute before each known close, never after expiry, the broker deadline or the declared evaluation time. The fifth trading-session close is replaced by earlier expiry where an eligible observation window exists. For 0DTE, no later session is added. A missed, conflicting, out-of-window or undersized quote stays missing. The first eligible receipt is selected without regard to its price. No midpoint, official close, assumed fill, or after-the-fact reconstruction is used for an executable bid.

This draft is a manual, fixture-tested first slice. Before live use, wire one explicit render handoff with the exact ranking version; confirm the broker deadline and close-calendar input; run an isolated market-hours smoke test with a genuine qualifying trigger; and keep public research versus private evidence and untouched production ranking separate.

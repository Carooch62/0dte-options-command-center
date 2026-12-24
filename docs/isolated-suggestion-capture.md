# Isolated suggestion outcome capture

Tools for the **test** workstream only. Do not use outputs as orders, fills, a suggestion leaderboard, or proof of five qualifying sessions. No network calls, automatic polling or writes to the dashboard. Quote files and outputs stay private, outside the repository. The isolated private quote panel can export the exact research row it displayed after loading a matching isolated scan and importing a current quote-only file. This is the top row of the bounded private test batch, not the production dashboard fallback or its $0.10–$1.00 display range. Do not hand-label a historical replay as a display observation.

## Record the inputs before the outcome

Use **Export displayed test suggestion** on the isolated private quote panel when enabled. The button requires the exact deployment SHA embedded by the test workflow, a matching OPEN scan from a single immutable packet, original completed stock bar evidence, a qualifying current trigger, and a fresh sized exact quote with a known broker deadline. It writes a private local JSON file; there is no automatic upload or broker request. Imported scanner files and restored sessions alone cannot arm the button; reload the matching hosted batch. The test handoff contains the displayed winner, not a reconstruction from a later screenshot:

- `display.cohort`: `ISOLATED_DISPLAY` only for a prospective isolated render; otherwise `PINNED_REPLAY`. Replays never enter the benchmark.
- `display.scan_id`, `scan_revision` (SHA-256 digest of the exact combined public test packet; historical captures used an immutable Git commit), `build_sha` (40-character deployed or pinned revision), `rank_version`, `generated_at`, `bar_end`, `rendered_at`, and `session: {date,open_at,close_at}` (exchange session and original clocks). The scan and completed bar must be no older than eight minutes at the render. The real test freeze must be performed within 60 seconds of render; this is not a backfill tool.
- `display.bar_complete`, `setup_qualified`, `stock_state`, and `direction` from the matched scanner row. Only qualified `TRIGGERED` or `CONFIRMED` pass this research route. A production top card can exist for other states; do not count those here.
- `display.rank` (1), `display_label` (`DELTA_SCREENED` or `UNVERIFIED_SUGGESTION`), `displayed_ask`, and `contract: {ticker,expiry,side,strike}`. Rank for this handoff is first in the bounded isolated private batch. It is not the production card rank.
- `display.filters: {ask_min,ask_max,expiry_window,theta_limit_pct,prefer_low_theta}`. The isolated private ranker uses the published QA ask policy (no floor or cap beyond a valid positive ask for current packets) and the full 0–14 DTE research window; record that exact policy. Do not relabel it as the production interactive range.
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

This draft has a browser-to-CLI fixture test. Before live acceptance, check one genuine in-session test trigger with an imported qualifying quote, freeze it within one minute of export, and manually capture the exact subsequent bids without backfill. The exporter does not guess fees or future exchange sessions; add authoritative values privately before the freeze if available. Actual production display evidence and a prospective holdout remain separate work.

The isolated scan publisher writes matching public health and contract identities into a single file. The preview-only route requires a fresh, matching OPEN publication and identifies it by the SHA-256 of its compact JSON content; it never splices separate live files. Prior observations remain in the test tab, but cannot arm an export unless a current pinned packet has been loaded there.

### Suggestion capture clock
Use the absolute UTC windows displayed after exporting the isolated suggestion, or read `checkpoints` in its frozen artifact. They start five, ten and fifteen minutes after the later of the displayed time and entry receipt, and stop at the session close or instrument deadline. Both timestamps must fall within the window. The first-passing-book countdown is not a suggestion capture clock. The page schedules no requests and does not certify capture; the offline checker decides.

### Isolated QA ask band
New isolated scan packets record `{ask_min:0, ask_max:null}` to allow any finite positive ask for the 5/10/15 research cohort. Exact quote, setup, spread and all remaining checks still apply. The evidence retains the original policy; legacy packets keep their original $0.10–$1.00 band or narrow default. This is a test protocol, not a dashboard cost default or a production eligibility change. Any future dashboard integration must use the current editable minimum and maximum, with regressions across multiple ranges.

### Complete per-stock discovery on the isolated quote page

On `/alpaca-option-quote`, use strict mode and a current qualifying trigger. Import its complete Alpaca identities in section 3. For the low-cost comparison select 1–7 days and $0.10–$0.30 before pinning. Go straight to section 4. Download the complete list for that stock before collecting any quote. The single-contract picker and technical transfer stay separate. A list of one is eligible only when discovery itself found exactly one. Larger lists require separate authorization before collecting the quotes. No background lookup is performed.

Import a single private quote-only pack matching the original scan with one observation per identity. The page uses the isolated per-stock ordering and stock, liquidity, price and delta checks. It abstains on partial coverage. Save the displayed rank immediately and freeze it within 60 seconds of the initial render using the original unmodified entry pack as the second input. Keep all files private. The handoff includes the exact build, packet revision, discovery source commit, selected price and expiry filters, contract count, first display time and entry book. The version is `isolated-alpaca-pool-v1`. Selection changes and quote expiry invalidate the export. The research result provides no automatic session credit.

```sh
umask 077
node scripts/capture-suggestion-evidence.mjs freeze /private/isolated-pool-display.json /private/entry-pack.json > /private/frozen.json
node scripts/capture-suggestion-evidence.mjs checkpoints /private/frozen.json /private/exit-pack.json > /private/outcomes.json
```

The offline tool checks the original pack against the displayed contract, prices, sizes, clocks and scan. It stores a scan-specific digest of the winner’s broker instrument ID. This checks consistency with the supplied original file and cannot authenticate a substituted file. Keep the actual original. Older pool records without that binding are unverified. Never reconstruct them from later observations.

For this display the checkpoint input must be a raw `robinhood-research-v1` observations-only pack. Every accepted exit must have the original winner’s broker ID. A different ID for the same contract invalidates the comparison, even if all later quotes agree with each other. Preserve original scan IDs, provider and receipt times and the exact instrument metadata. Include no accounts or bars. The offline adapter checks the books at receipt before the existing matcher checks both clocks against the frozen windows. Keep unavailable bids missing. A quote cannot establish a fill or costs. No new collection schedule, production ranking, or permission is created.

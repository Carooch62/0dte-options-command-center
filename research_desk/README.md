# Options research desk

This isolated module reads public scanner files offline. It checks coverage, reconciles historical snapshots, compares stock movement across time windows and simulates paper outcomes when evidence permits. It cannot connect to a brokerage, submit orders, change scanner scores or send notifications.

## Expanded generator and morning briefing

[November results and reproduction steps](november-results.md) cover sixteen rule combinations and an independent date range. Run `python -m research_desk.briefing data --date YYYY-MM-DD` with the matching completed session date for a concise coverage and stock summary. The original generator remains the default for the December plan.

## Strategy generator and backtest

[Read the December strategy study](strategy-study.md) for the rules, results and limits. Run the following command from the repository root after installing the isolated requirements below.

```sh
python -m research_desk.strategies data/archive --options-data data --paper-costs 3500 10 100
```

The command generates the rules, tests them, locks one challenger before reading later outcomes, evaluates both periods and prints the full JSON record. Options use a separate evidence check. Omit both optional arguments for stock-only analysis. No orders, deployments or scheduled jobs are created.

## Daily report

After the setup below, run `python -m research_desk.daily data --date 2026-12-21` for the [December 21 snapshot](https://github.com/Carooch62/0dte-options-command-center/tree/c1ff4e13218610b4d0cd5f8920541a6e965511b1/data). For another session, use its matching data directory and New York date. A date mismatch stops the report. This command prints JSON locally on demand. The scanner's current session, the historical option sample and the stock-only comparisons are separate.

### December 21 afternoon study

The 1–2 p.m. window was quieter than the average of the two neighboring hours in this sample. The primary five-minute measure exceeded that baseline for 71 of 175 symbols. A single session cannot establish a repeatable pattern.

| Interval | Noon–1 p.m. | 1–2 p.m. | 2–3 p.m. | Difference from adjacent average |
|---|---:|---:|---:|---:|
| 5 minutes, primary | 13.7195 | 11.7044 | 11.0634 | −0.6870 |
| 15 minutes, exploratory | 24.3750 | 19.1105 | 18.9246 | −2.5392 |
| 30 minutes, exploratory | 30.8283 | 25.3871 | 25.4994 | −2.7767 |

Numbers are mean absolute stock price changes in basis points. One basis point is 0.01 percentage points. Each symbol has equal weight. The controls use the same symbols. Prices come from 38 archived production scans generated from 12:02 to 3:07 p.m. ET. The calculation required all 37 completed five-minute endpoints from noon through 3 p.m., excluding 48 of 223 observed symbols. This complete-case requirement can introduce selection bias. No direction, execution price or option profitability is inferred.

Run `python -m research_desk.experiment data/archive/2026-12-21` to regenerate the three fixed comparisons. Each return uses consecutive nonoverlapping intervals within the hour. For example, the first afternoon interval starts at 1 p.m. and ends at 1:05. This differs from labeling a signal by its ending timestamp. Never interpolate a missing endpoint. Treat these hypotheses as exploratory until independently tested on additional sessions.

### Collect historical observations

Run `python -m research_desk.history data --db research_desk/history.duckdb` with a new database name, or omit the database argument for in-memory use. Archive files under `archive/YYYY-MM-DD/option-observations.json.gz` are validated before merging with the rolling JSON snapshot. Input hashes appear in the output. The database stores the hash of the consolidated rows. A changed signal or conflicting sample stops the import. Running best and worst fields are excluded because they can change as later samples arrive.

The 32 daily archives matching the dates in the initial audit and the rolling snapshot contained 480 rows and 1,022 follow-ups before reconciliation. Exactly 240 signals and 511 follow-ups remained. This did not extend coverage past November 18.

### Offline paper replay

```sh
python -m research_desk.paper data --max-debit 3500 --round-trip-fees 10 --slippage-per-side 100
```

The values are illustrative test inputs in cents per contract. They represent a $35 maximum debit including the modeled entry slippage and round-trip fees, $0.10 round-trip fees and $1 slippage per side. They have no effect on a brokerage or production limits.

This prototype selects the first eligible same-day trigger per session, using the observed timestamp followed by scan and contract IDs for ties. It models one standard contract at the ask and a 15-minute exit at the bid. It checks a $0.10–$0.30 ask, depth, timestamps, source and instrument match. An unobserved exit withholds the aggregate. Empty results have no P/L. It does not model a queue, market impact, halts, early close or actual executions.

The prototype requires explicit evidence beyond the current scanner schema. Entry must include a verified quote clock, RECENT status, zero minimum delay, multiplier and ask size. Signal inputs require a qualified setup, bar end, decision time, source and the explicit PAPER_VERIFIED marker. Exit requires the same contract and source, bid depth, both sides of the book and verified timing. Both quote ages must be at most five seconds. The exit must be within one minute of the target on both clocks. The current feed cannot provide this evidence. Never add verification flags retrospectively.

All 240 archived observations lacked a verified entry clock. No P/L was calculated. Synthetic tests exercise gain, cost, missing-exit and rejection behavior. No validated options backtest or live performance is claimed.

## Reproduce the audit

From the repository root with Python 3.12 and system time zone data, use a separate environment.

```sh
python3 -m venv research_desk/.venv
. research_desk/.venv/bin/activate
python -m pip install -r research_desk/requirements.txt
python -m unittest discover -s research_desk -v
python -m research_desk.audit data/option-observations.json
```

For an optional local database, append `--db research_desk/session.duckdb` to the last command. Use a new name for each snapshot. Keep the database local. The default run is in memory. Input is the public scanner schema only. Keep private exports, orders, and broker data out of this module.

Each snapshot stores its source SHA-256, one signals row per scan and contract, and observed followups separately. The coverage view preserves missing windows. The importer rejects duplicate identifiers, mismatched contract terms, invalid books, bad session dates, naive observation times, and inconsistent follow-up intervals. It checks dates in New York and does not certify exchange hours, halts, quote age, or execution quality.

## First audit

[Input at the pinned revision](https://github.com/Carooch62/0dte-options-command-center/blob/c1ff4e13218610b4d0cd5f8920541a6e965511b1/data/option-observations.json)
SHA-256 `006d740405a8787900709f8e22a5d85f382f4a2e24373632ccae5a4d9519844e`

The file contains 240 observations for 205 contracts over 32 sessions from September 30 through November 18, 2026. The dates describe this file alone.

| Public target | Within 60 seconds | Late | Early | Missing |
|---|---:|---:|---:|---:|
| 5 minutes | 77 | 108 | 0 | 55 |
| 15 minutes | 80 | 98 | 0 | 62 |
| 30 minutes | 69 | 79 | 0 | 92 |

Only 22 observations had all three follow-ups within 60 seconds of their targets. This tolerance is an audit convention, independent of the live rules. It uses exact elapsed observation time before rounding. No entry has a quote timestamp and none of the 511 follow-ups reports verified timing or included fees. Even an on-time sample cannot establish a fill or profit.

The source bar ended between 1 p.m. inclusive and 2 p.m. exclusive Eastern for 24 observations across 15 sessions. Another 164 were outside that window and 52 had no source bar time. Receipt time is never used to infer bar time.

## Research boundaries

Follow the [existing experiment plan](../docs/research-experiment-plan.md). Keep the public 5/15/30-minute observations separate from private 5/10/15-minute validation. Repeated snapshots can overlap. Never add their row counts without first reconciling scan and contract identities.

Before testing the afternoon hypothesis, obtain independently timed quotes and comparable controls. Define the cost assumptions and rejection criteria in advance, reserve later sessions for evaluation, and report missing data in both groups. Keep any paper simulation separate from current signals and orders.

## Check current session coverage before studying signals

From the repository root run `python -m research_desk.session data`. This reads scan-receipts.json, scan-health.json and market.json locally from the same checkout. For a separate scanner snapshot, pass its data directory instead. Keep environments separate. No market calls, GitHub writes or scheduled tasks are involved.

The report covers retained receipts for the session declared in market.json. It checks the latest receipt against the health file and candidate rows. Mixed snapshots and inconsistent counters fail with a nonzero exit code. A successfully generated report can still withhold research.

- **WITHHOLD_NO_CONTRACT_DATA** means the receipts provide no same-day chains for analysis. Exclude the session from strategy and missed-opportunity statistics. Distinguish provider failure, absent attempts and unverified empty results.
- **REQUIRES_QUOTE_VALIDATION** means at least one chain had a same-day contract. Review individual scan coverage, quote clocks, costs and contract identity before considering any observations. A single recovery cannot validate the session.
- Counts are scan-level totals. Attempts can repeat a symbol across scans and include interrupted requests. The 1–2 p.m. diagnostic uses scan generation time, distinct from the source-bar windows in the historical audit. Only the latest snapshot supplies per-symbol errors. A rolling receipt file cannot prove that every scheduled scan ran.

The historical importer accepts both OCC identifiers and the scanner's ticker, expiration, side and strike format. It preserves each raw ID and rejects duplicate events across the two formats.

### December 21, 2026 check

| Retained receipts | Production | Isolated test |
|---|---:|---:|
| Scans with coverage | 78 | 11 |
| Waiting for first bar | 1 | 0 |
| Attempts marked SOURCE_FAILURE | 1,248 | 528 |
| Scans reaching the collection deadline | 78 | 11 |
| Scans with any same-day chains | 0 | 0 |
| Scans generated from 1 to 2 p.m. ET | 12 | 3 |
| Latest scan, Nasdaq read timeouts | 12 | 44 |
| Latest scan, interrupted | 4 | 4 |

Both snapshots returned WITHHOLD_NO_CONTRACT_DATA. The test receipts end at 1:23 p.m. ET and the production receipts at 3:57 p.m. ET. The scans cover different periods and universes. These counts cannot establish relative performance or identify the underlying cause of the timeout.

Reproduce with [production data](https://github.com/Carooch62/0dte-options-command-center/tree/c1ff4e13218610b4d0cd5f8920541a6e965511b1/data) and [isolated test data](https://github.com/Carooch62/0dte-options-command-center/tree/f4843f75d1509416514f9850aba5843ec1928916/data). Keep broker quote results outside this repository.

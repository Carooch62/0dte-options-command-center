# Options research desk · historical coverage

This standalone tool checks whether saved public option observations can support time-based research. It reads one local JSON snapshot and produces an aggregate report. It has no scanner hooks, brokerage connection, order logic, scheduler, or notification channel. It makes no ranking or eligibility changes.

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

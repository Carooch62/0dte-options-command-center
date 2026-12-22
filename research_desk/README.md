# Options research desk · historical coverage

This standalone tool checks whether saved public option observations can support time-based research. It reads one local JSON snapshot and produces an aggregate report. It has no scanner hooks, brokerage connection, order logic, scheduler, or notification channel. It makes no ranking or eligibility changes.

## Reproduce the audit

From the repository root with Python 3.12 and system time zone data, use a separate environment.

```sh
python3 -m venv research_desk/.venv
. research_desk/.venv/bin/activate
python -m pip install -r research_desk/requirements.txt
python -m unittest research_desk.test_audit -v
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

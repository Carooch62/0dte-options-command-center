# Afternoon strategy study · December 2026

**Decision — reject the trend rule.** On five later sessions the rule averaged −0.1742% per session, compared with −0.2055% for the baseline, after an assumed 0.10% round-trip cost. Even before the cost assumption the trend result was negative. These figures measure how the underlying stocks moved relative to the selected direction. They cannot establish option returns, executable fills or account performance.

## What the generator tested

Starting with the top ranked stock with a complete 1 p.m. ET bar and an up or down direction, the generator enumerates every combination of three extra filters. The baseline uses no extra filter. A rule picks the highest-ranked qualifying stock, breaking ties alphabetically. The existing scanner rank is the common starting point. This experiment does not change weights or reproduce the production contract selector.

- **Catalyst** requires the decision packet's confirmed catalyst flag. This tests the recorded flag alone. The archive does not establish when each underlying headline became available.
- **Trend** requires the recorded daily trend to align with the stock direction, a prior-session date matching the scanner's expected date, and retrieval by dashboard generation.
- **Volume** requires the recorded volume acceleration to reach 1.25.

These are predefined building blocks. No language model invents code during a run. The stock test uses up/down direction as a sign on a percentage change. A downward signal receives positive credit if the stock falls.

## Development results

Eight sessions from December 1 through 10. Values are average basis points per session after modeled costs. One basis point equals 0.01 percentage points.

| Rule | Signals | Missing outcomes | Average | Disposition |
|---|---:|---:|---:|---|
| Original ranking | 8 | 0 | −1.29 | Baseline |
| Catalyst | 8 | 1 | Withheld | Missing exit on December 8 |
| Trend | 8 | 0 | −6.72 | Selected for comparison |
| Volume | 8 | 0 | −24.65 | Lower average |
| Catalyst + trend | 4 | 0 | +18.44 | Too few signals |
| Catalyst + volume | 7 | 0 | −21.67 | Lower average |
| Trend + volume | 7 | 0 | −15.45 | Lower average |
| Catalyst + trend + volume | 3 | 0 | −3.77 | Too few signals |

The development selection rule requires complete outcomes and signals on at least five of eight sessions. The highest average among eligible challengers advances to comparison even if negative. Ties use the alphabetical rule name. A profitable-looking result from four signals stays excluded. Preserve this result as a hypothesis for future sessions without changing the threshold or testing it against the same validation sample.

## Later comparison

December 11 was reserved as a gap. Only the baseline and the selected challenger were evaluated from December 14 through 18. December 21 was excluded because its afternoon movement had already been examined.

| Measure | Baseline | Trend |
|---|---:|---:|
| Sessions with an outcome | 5 | 5 |
| Positive after modeled cost | 1 | 2 |
| Mean before costs, bp | −10.55 | −7.42 |
| Mean after 10 bp, bp | −20.55 | −17.42 |
| Mean after 20 bp, bp | −30.55 | −27.42 |
| Mean excluding best session, 10 bp cost | −25.70 | −21.83 |
| Largest cumulative decline, 10 bp cost | 102.79 bp | 87.13 bp |

Each rule takes at most one signal per day. The 1 p.m. source bar must be complete and the decision packet generated before 1:10 p.m. The test measures movement between exact 1:10 and 1:25 p.m. five-minute closes. Dashboard generation is a proxy for availability. Actual publication latency, bid/ask depth, short availability and fills are unknown. The 10 and 20 bp deductions are illustrative round-trip assumptions, independent of option costs. No signal contributes zero. A selected symbol missing either endpoint blocks its aggregate. Drawdown uses the cumulative sum of signed basis points without compounding.

The selected rule needs at least three signals per five sessions for review, a positive average above the baseline, a positive result under stress and a positive result without its best day. Both development and validation must pass to merit more research. Small samples, shared market conditions and multiple comparisons limit inference. No outcome promotes a rule to live use.

## Option evidence

The optional replay applies the same filter combinations only after the independent paper eligibility screen. It uses the first eligible entry per rule per day and the same contract's bid about 15 minutes later. It never substitutes a stock price. The September 30–November 18 archive had 240 distinct observations. All lacked verified entry timing, so the eight option results were withheld. The example cost inputs are hypothetical whole cents per contract for the maximum debit, round-trip fees and slippage per side.

## Reproduction

Use the [pinned public archive](https://github.com/Carooch62/0dte-options-command-center/tree/c1ff4e13218610b4d0cd5f8920541a6e965511b1/data/archive) and [session plan](december-study.json). Each evaluated session references three archived scans. The output contains the selected tickers, dates, directional changes, excluded outcomes, both scorecards and hashes of the 39 packets used. Run from the repository root after installing the isolated requirements.

```sh
python -m unittest discover -s research_desk
python -m research_desk.strategies data/archive --options-data data --paper-costs 3500 10 100
```

For another study, supply 14 preselected full-session dates in order after `--sessions`. The planner derives the three scheduled IDs in New York time for each evaluated session. It never searches for replacement sessions based on whether data or results look good. An absent packet stops the study. Explicit scan IDs can instead be supplied with `--plan`. Use independent later sessions to evaluate any revised rules. Keep generated results local and separate from production signals.

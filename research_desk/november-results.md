# November replay and morning briefing

**The catalyst and volume rule lost ground in the five-session check.** After the modeled 0.10% round-trip cost, average signed stock movement was −0.3747% per session versus −0.1001% for the original ranking. The rule had positive results on one of five days. No rule advanced to production.

## Study design

The second generator adds a continuation filter to the three original filters. An upward selection must have positive five- and fifteen-minute changes and a price above session VWAP. A downward selection must meet the reverse conditions. Missing inputs and ties fail this filter. The original eight combinations remain available. The expanded version generates sixteen including the baseline. No production settings change.

The [November plan](november-study.json) uses the [public archive at the pinned revision](https://github.com/Carooch62/0dte-options-command-center/tree/c1ff4e13218610b4d0cd5f8920541a6e965511b1/data/archive). We checked 42 snapshots from 14 full sessions. Before comparing returns, we selected the receipt generated nearest 2½ minutes after each target in its five-minute interval. Earlier November archives used a different scan cadence. Explicit scan IDs retain that history. We still require bars ending exactly at 1, 1:10 and 1:25 p.m. Eastern. The November 19 gap was left out of scoring. The code reads 39 snapshots for the scored sessions.

This is a retrospective study on earlier dates, with no overlap with the December study. The filter was designed after seeing December. Treat this as exploratory and reserve new dates for forward checks. The price series represents directional stock movement. No fill, market impact, borrow availability or option return is established.

## Development on November 9–18

The original rank selects the first qualifying symbol. Each extra filter narrows the universe before selection. A missing outcome blocks the aggregate. A day without a selection contributes zero. A challenger requires at least five signals in eight sessions, with no missing outcomes. Only the top eligible challenger by mean after costs was evaluated alongside the baseline on the later dates.

| Rule | Signals | Missing exits or entries | Mean after cost, bp |
|---|---:|---:|---:|
| Baseline | 8 | 2 | Withheld |
| Catalyst | 8 | 1 | Withheld |
| Trend | 8 | 0 | +9.97 |
| Volume | 8 | 1 | Withheld |
| Continuation | 8 | 1 | Withheld |
| Catalyst + trend | 5 | 0 | +1.61 |
| Catalyst + volume | 8 | 0 | +16.44 |
| Catalyst + continuation | 8 | 0 | −6.15 |
| Trend + volume | 7 | 0 | +13.67 |
| Trend + continuation | 8 | 0 | −12.38 |
| Volume + continuation | 8 | 1 | Withheld |
| Catalyst + trend + volume | 4 | 0 | +0.56 |
| Catalyst + trend + continuation | 2 | 1 | Withheld |
| Catalyst + volume + continuation | 8 | 0 | −0.15 |
| Trend + volume + continuation | 5 | 1 | Withheld |
| All four | 1 | 0 | −3.28 |

One basis point equals 0.01 percentage points. The baseline lacked an endpoint on November 12 and 18. This prevents an overall comparison in development. The original ranking and the locked challenger both had complete data in the later check.

## Later check on November 20, 23, 24, 25 and 30

| Stock measure | Baseline | Catalyst + volume |
|---|---:|---:|
| Mean before cost, bp | −0.01 | −27.47 |
| Mean after 10 bp, bp | −10.01 | −37.47 |
| Mean after 20 bp, bp | −20.01 | −47.47 |
| Mean excluding best day after 10 bp, bp | −24.27 | −58.68 |
| Positive sessions after 10 bp | 2 of 5 | 1 of 5 |

The software reports WITHHELD_COVERAGE for the overall study and REJECTED_PERFORMANCE for the later comparison. The separate options screen withheld all sixteen results. The 240 historical observations lacked verified entry clocks.

## Reproduce the checks

Use a separate research checkout and the pinned data root. Run the commands below after the environment setup in the [README](README.md). The option cost values are illustrative inputs in cents.

```sh
python -m unittest discover -s research_desk
python -m research_desk.strategies data/archive --plan research_desk/november-study.json --options-data data --paper-costs 3500 10 100
python -m research_desk.briefing data --date 2026-12-21
```

The briefing reads one session's scan receipts, health, market snapshot and rolling option observations. It checks three scheduled stock packets and reports four fixed comparisons. It separates missing data, no signal and stock-only movement and never infers option P/L. Use the latest completed session date, including on Mondays. An incorrect date stops the run. Early closes before the end of the window and unavailable scheduled packets withhold the stock study. The command has no scheduling, delivery, trading or broker connection of its own.

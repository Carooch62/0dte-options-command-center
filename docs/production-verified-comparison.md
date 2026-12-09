# Production suggestion and isolated verification comparison

Use the unchanged Dec 8 production ranking as the reference. On the same dated snapshot and expiration selection, the test-only report shows the production-style top contract, whether that **exact** contract cleared test quote checks, and the top quote-screened result for that stock in the bounded isolated batch, if any. They may be different or absent. The report never changes either ranking and cannot create an alert, an order, a verified production label, or a qualifying session.

## Run the comparison

Obtain the two dashboard assets from the [approved production release](https://github.com/Carooch62/0dte-options-command-center/tree/496fecdb99f296d272662f7fe6bcbc83815d3d07): `production-option-suggestions.js` and `dashboard-logic.js`. Use the original bytes in one local directory; the tool refuses modified assets. The pinned production contract selection, fallback ranking and expiry view are reused, not reimplemented.

Input is JSON with `snapshot` (a completed market-dashboard packet pinned to its data commit), `as_of` (explicit in-session replay time), and `filters` containing `ask_min`, `ask_max`, `expiry_window` (today/week/two_weeks/month), `theta_limit_pct` (number or null), and `prefer_low_theta` (boolean). Use a test/export folder outside Git for real quotes. An optional `quotePack` is a separately timed `robinhood-research-v1` observations-only import for the same decision time, with at most 20 observations and no accounts, trades or bars. Do not take a later quote and backdate it. The replay does not prove which cards or filter settings a particular user saw.

```sh
umask 077
node scripts/compare-production-verified.mjs /private/inputs.json /private/pinned-production-assets > /private/comparison.json
```

## Interpret the sides separately

- **Production replay:** The dashboard's public delayed/unverified suggestion is a reference. Its displayed ask and delta status are not broker execution evidence. Watch and second-wave entries do not count as completed test triggers.
- **Isolated verified research:** Keep current gates, including $0.10–$1.00 for the isolated QA replay, 0–14 DTE, exact identity, original broker quote time and receipt, correct signed delta, known theta and positive displayed bid/ask size. The production replay always uses the supplied dashboard minimum and maximum, which can be narrower or wider than QA. Historical replays under this new band are not original live evidence. A failed/missing quote or bounded batch exclusion is a diagnostic, not an outcome. Status here describes quote checks, not independent confirmation of a catalyst, expected profit or an approved trade.
- **Acceptance:** This script always labels the comparison `PINNED_REPLAY` and counts zero verified live sessions. Use the already-deployed isolated export (#202) on a genuinely qualifying fresh trigger and collect original timed bids prospectively for the five-session workflow. Do not commit actual broker observations or results.

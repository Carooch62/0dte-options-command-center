# Private weekly strike study

Use a current trusted scanner snapshot in memory. Keep the broker reader, its responses and the output file outside the repository. This research utility has no scheduler, Worker route, credentials or order path. Installing it does not enable monitoring.

Pass the current market-dashboard-today.json object, one qualifying ticker and a private read-only connector function to captureEntry. The function must accept a tool name and arguments, call the corresponding Robinhood market-data tool once, and return its data object. Supply only get_option_chains, get_option_instruments and get_option_quotes. Never supply a cached response. Reuse the same reader for one invocation only.

```js
import {captureEntry,saveEntry} from './scripts/adaptive-entry.mjs';
const observation = await captureEntry(snapshot, ticker, read);
if (observation.status === 'OBSERVED_ONLY') saveEntry(privatePath, observation);
```

The operator selects one authorized trigger. The function checks the complete active weekly grids, then requests one quote only if the spacing study adds a unique identity. Missing pages, multiple chains, ambiguous instruments, stale data and inconsistent clocks stop collection. Inspect status or handle an exception without substituting an alternative contract. No automatic retries.

Keep failed economic checks in the sample. The low-cost flag uses the study range of $0.10–$0.30 per share. Delta, quoted spread and daily volume checks are descriptive. Theta, open interest and depth are recorded individually. This file is separate from ranked display evidence. It does not authorize trading or count toward strategy acceptance.

Use the original received_at to anchor any separately authorized 5, 10 and 15 minute observations. Match the same broker ID and contract, respect the earlier of sellout and session close and leave missing bids missing. No subsequent requests are made by this module.

## Private checkpoint observations

Keep the original captureEntry result unchanged. Create one study instance per entry and keep it alive across all three observations. Its duplicate protection is in memory only. Never reopen an entry to retry a missing or rejected observation.

```js
import {openStudy} from './scripts/adaptive-checkpoints.mjs';
const study = openStudy(observation);
const plan = study.report().observations;
// Invoke separately when the chosen window is open and the lookup is authorized.
await study.capture(5, read);
study.save(privateSnapshotPath);
```

Use 10 and 15 for the later windows, with a new private output path each time. Saving never overwrites files. The report omits the broker ID. Keep it private alongside the original entry. Each attempt makes one exact quote lookup. Request, provider update and receipt must all fall inside the window from the target through 60 seconds later, truncated before the earlier deadline. Invalid or missing books have no measured return. A missing window beyond the deadline is omitted from the plan.

The gross change compares the subsequent bid to the initial ask for a standard 100 multiplier, before fees and slippage. This is a quote comparison only. No execution, eligibility, ranking or session credit follows. No scheduled requests are installed.

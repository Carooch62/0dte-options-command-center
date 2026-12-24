# Private Robinhood import for the isolated dashboard

This offline helper checks exact contracts against a current strict selection, defaulting to one. It cannot request a quote, sign in, refresh a scan or enable trading. Use a private working directory outside the repository for all inputs and outputs. Never commit broker responses, identifiers or quote packs.

## Before requesting a quote

Start with the original isolated dashboard packet, its matching stock snapshot and complete Alpaca discovery. Download either the section 3 exact request or a complete section 4 list. Keep the same tab and filters. The CLI defaults to one; never trim a larger pool to one. Before collecting more than one quote, obtain separate authorization for the complete cohort and its maximum size (no more than 20). The optional command flag is only a processing cap, not authorization.

Prepare a private JSON object with the following fields.

| Field | Source |
| --- | --- |
| packet, stock, discovery | Original isolated quote packet, market dashboard and discovery objects |
| build, range | Deployed 40-character test commit and the selected ask_min and ask_max object |
| request | Unmodified downloaded request |
| downloadedAt | Actual section 3 download time with time zone. Section 4 uses its embedded requested_at |
| chainData | Data object from the Robinhood chain lookup for the exact underlying |
| pages | Array of data objects from exact chain ID, expiry, strike, side, active instrument lookups (validate returned tradability locally; the connector's explicit tradability filter can return false-empty results) |

Run the check while the stock bar is current.

```sh
node scripts/robinhood-pool-import.mjs check < "$PRIVATE/input.json"
```

A matching lookup requires a unique chain for that expiry and one exact active standard equity option. A blank nested underlying symbol is accepted only with a matching chain symbol, matching instrument symbol, matching chain ID and a single underlying. Conflicting symbols, adjusted chains, ambiguous listings and unfinished pages stop the import. This check assumes a complete, unmodified response to the original symbol lookup.

## After a separately authorized read-only lookup

Add a receipt object containing started_at and received_at captured immediately around the quote call with explicit time zones, and data containing the returned results. Preserve the provider update clock. Do not include login details, orders or account records.

```sh
node scripts/robinhood-pool-import.mjs pack "$PRIVATE/entry.json" < "$PRIVATE/input.json"
```

The command creates a new owner-only file and refuses overwrites. Import it promptly in the original section. The dashboard still checks the display time, price, spread and strategy. An exact sample cannot establish coverage of a larger pool. A downloaded pack alone earns no session credit. Neither this tool nor a saved file authenticates the provenance of manually supplied inputs.

For a separately authorized complete section 4 cohort, add the same explicit cap to both commands. For example, if permission covers at most two exact contracts:

```sh
node scripts/robinhood-pool-import.mjs check --max-contracts=2 < "$PRIVATE/input.json"
node scripts/robinhood-pool-import.mjs pack "$PRIVATE/entry.json" --max-contracts=2 < "$PRIVATE/input.json"
```

Section 3 refuses a larger cap. Incomplete metadata or quotes, extra observations, an insufficient cap, stale clocks, or an altered request fail closed. No hosted or automated collection is wired to this helper. The cap flag never grants permission.

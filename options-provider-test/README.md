# Isolated options-provider comparison

No production changes, scheduled calls, brokerage account reads, or orders. No quotes or credentials belong in this repository.

Run fixtures: `python -m unittest discover -s options-provider-test -v`.

For an authorized private run, supply the Alpaca Basic credentials as APCA_API_KEY_ID and APCA_API_SECRET_KEY and a Tradier sandbox token as TRADIER_SANDBOX_TOKEN via the environment, not command-line arguments or source. Run `python options-provider-test/compare.py YYYY-MM-DD --repeat 3` with a common listed expiration. Quotes are not returned in the output. A partial Alpaca page is flagged, not interpreted as complete coverage.

Optional `--reference` is a private JSON map keyed by exact OCC symbol with bid, ask, bid_at and ask_at fields. Use an independently collected, time-matched benchmark; a delayed feed must be compared to a historical reference for the same quote time. No reference or insufficient matching timestamps means no accuracy result. No combination in this module produces a verified-live suggestion. Tradier sandbox is delayed; its live data is intended for Tradier brokerage trading, not an interchangeable feed for another brokerage.

## Alpaca discovery-only pilot

Run `python options-provider-test/discovery.py SPY call same-day` or select `1-7-days`. The output is a bounded list of contract identities, never prices, Greeks, rank or a scanner suggestion. Take an exact identity to the existing on-demand Robinhood flow; keep any manual quote evidence private and subject to the existing freshness and exact-instrument checks. This CLI is not connected to production or installed in the hosted dashboard.

The manual Actions workflow on the diagnostic branch can read paper-only credentials from the `alpaca-paper-test` environment. Restrict this environment to the diagnostic branch and store keys as environment secrets, never in files or chat. It reads only market data, runs only on demand, and logs counts, not keys or price data. No quote is marked verified.

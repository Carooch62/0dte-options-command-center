"""Isolated-only provider route: prepare stock setup candidates, not option prices."""
import json
import re
from pathlib import Path

ROUTE = "ALPACA_ON_DEMAND"

def enabled(env):
    # Never enable from a production workflow, even with a stray mode setting.
    return (env.get("ISOLATED_TEST") == "true"
            and bool(re.fullmatch(r"test-[0-9]+", env.get("SCAN_REQUEST_ID", "")))
            and env.get("ISOLATED_OPTION_ROUTE", "alpaca_on_demand") == "alpaca_on_demand")

def defer_market(raw, core_tickers):
    if not re.fullmatch(r"test-[0-9]+", raw.get("scan_id", "")):
        raise ValueError("Not an isolated scan")
    if any(row.get("chain_attempted") or row.get("chain_status") != "NOT_SCANNED"
           or row.get("options") or row.get("preferred_contracts") or row.get("usable_contracts")
           or row.get("zero_dte") for row in raw["candidates"]):
        raise ValueError("Cannot defer already fetched option data")
    raw["option_route"] = ROUTE
    raw["source"] = "Yahoo 5m bars; Alpaca identity discovery and Robinhood quotes on demand (not yet requested)"
    for row in raw["candidates"]:
        row["option_route"] = ROUTE
        row["chain_stop_reason"] = "DEFERRED_TO_ALPACA_ON_DEMAND"
    raw["option_expansion"] = {
        "additional_attempted": 0, "core_prefetch_attempted": 0, "trigger_attempted": 0,
        "priority_attempted": 0, "rotating_revisits": 0, "target": 0,
        "collection_status": "DEFERRED_TO_ALPACA_ON_DEMAND"}
    raw["core_0dte_universe"] = list(core_tickers)
    raw["core_0dte_scanned"] = []
    raw["core_missing"] = sorted(core_tickers)
    return raw

def run_stage(stage, name):
    if name == "option_expander.py":
        from scanner import CORE_TICKERS, coverage
        path = stage / "data/market.json"
        raw = defer_market(json.loads(path.read_text()), CORE_TICKERS)
        coverage(raw)
        path.write_text(json.dumps(raw, separators=(",", ":"), allow_nan=False))
    elif name == "core_0dte.py":
        return  # core accounting already written; no provider request.
    elif name == "later_expiry_shadow.py":
        from later_expiry_shadow import build_artifact
        snapshot = json.loads((stage / "data/market-dashboard.json").read_text())
        if snapshot.get("option_route") != ROUTE:
            raise ValueError("Missing isolated option route")
        artifact = build_artifact(snapshot, [])
        artifact["collection_status"] = "DEFERRED_TO_ALPACA_ON_DEMAND"
        (stage / "data/later-expiry-shadow.json").write_text(json.dumps(artifact, separators=(",", ":")))
    else:
        raise ValueError("Unknown deferred stage")

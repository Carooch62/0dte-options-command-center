"""Check one public scanner snapshot and its same-day retained receipts offline."""
import argparse
import json
import re
from collections import Counter
from datetime import date
from pathlib import Path

from research_desk.audit import NY, label, timestamp, unique_object


def check(condition, reason):
    if not condition:
        raise ValueError(reason)


def count(value):
    check(type(value) is int and value >= 0, "invalid coverage count")
    return value


ROUTE = "ALPACA_ON_DEMAND"
DEFERRED = "DEFERRED_TO_ALPACA_ON_DEMAND"
DEADLINE_KEYS = {"option_chain_deadline_expired", "chains_interrupted", "chains_deadline_not_started"}
UNATTRIBUTED = "NO_ATTEMPTS_ROUTE_UNCONFIRMED"


def classify(c, *, isolated=False):
    tried = count(c["chains_attempted"])
    hits = count(c["chains_with_contracts"])
    statuses = c["chain_status_counts"]
    check(sum(count(n) for n in statuses.values()) == tried, "status total mismatch")
    failed = statuses.get("SOURCE_FAILURE", 0)
    check(hits <= tried - failed, "contract count conflicts with failures")
    received = count(c["stocks_received"])
    check(tried + count(c["chains_not_attempted"]) == received, "stock total mismatch")
    check(received <= count(c["stocks_configured"]), "configured universe mismatch")
    # The stock-only test adapter never starts a chain timer. Historic receipts
    # store coverage without the route, so a missing timer cannot identify the provider.
    if isolated and DEADLINE_KEYS.isdisjoint(c):
        check(received > 0 and tried == 0 and statuses == {} and
              count(c["same_day_contract_observations"]) == 0 and
              count(c["same_day_verified_delta_observations"]) == 0,
              "inconsistent stock-only coverage")
        return UNATTRIBUTED
    check(DEADLINE_KEYS.issubset(c), "missing deadline evidence")
    check(type(c["option_chain_deadline_expired"]) is bool, "invalid deadline flag")
    interrupted = count(c["chains_interrupted"])
    pending = count(c["chains_deadline_not_started"])
    check(interrupted <= tried and pending <= received - tried, "deadline counts conflict")
    if hits:
        return "HAS_0DTE_ROWS"
    if not tried:
        return "NO_ATTEMPTS"
    if failed == tried:
        return "ALL_SOURCE_FAILURE"
    return "NO_0DTE_ROWS_UNRESOLVED"


def reconcile(latest, health, market):
    for field in ("scan_id", "run_id"):
        market_key = "workflow_run_id" if field == "run_id" else field
        check(latest[field] == health[field] == market[market_key], "mixed scan identities")
    check(timestamp(latest["generated_at"]) == timestamp(market["generated_at"]),
          "snapshot clocks disagree")
    check(health["stage"] == "VALIDATED" and health["status"] != "FAILED",
          "latest run did not validate")
    c = latest["coverage"]
    check(c == health["coverage"] == market["coverage"], "coverage mismatch")
    rows = market["candidates"]
    attempted = [row for row in rows if row.get("chain_attempted") is True]
    check(len(rows) == c["stocks_received"] == len({label(row["ticker"]) for row in rows}),
          "missing or duplicate stocks")
    check(len(attempted) == c["chains_attempted"], "attempt count mismatch")
    check(Counter(row["chain_status"] for row in attempted) == c["chain_status_counts"],
          "candidate status mismatch")
    check(sum(bool(row.get("zero_dte")) for row in attempted) == c["chains_with_contracts"],
          "same-day row mismatch")
    route = market.get("option_route")
    if (route or health.get("option_route") or DEADLINE_KEYS.isdisjoint(c)
            or any(row.get("option_route") for row in rows)):
        check(route == health.get("option_route") == ROUTE and
              re.fullmatch(r"test-[0-9]+", latest["scan_id"]) and
              latest["scan_id"] == "test-" + latest["run_id"] and
              timestamp(health["generated_at"]) == timestamp(latest["generated_at"]) and
              market.get("option_expansion", {}).get("collection_status") == DEFERRED and
              DEADLINE_KEYS.isdisjoint(c) and not attempted, "unconfirmed test route")
        check(all(row.get("option_route") == ROUTE and row.get("chain_status") == "NOT_SCANNED"
                  and row.get("chain_attempted") is False and row.get("chain_stop_reason") == DEFERRED
                  and row.get("options") == [] and not row.get("zero_dte")
                  and not row.get("preferred_contracts") and not row.get("usable_contracts")
                  and not row.get("chain_errors") for row in rows), "inconsistent deferred stocks")
    return {
        "scan_id": latest["scan_id"],
        "health": health["status"],
        "nasdaq_read_timeouts": sum("nasdaq_options:ReadTimeout" in (row.get("chain_errors") or [])
                                    for row in attempted),
        "interrupted": c.get("chains_interrupted"),
        "not_started_by_deadline": c.get("chains_deadline_not_started"),
        **({"option_route": route, "deferred_stocks": len(rows)} if route else {}),
    }


def report(receipts, health, market):
    day = date.fromisoformat(market["market_date"])
    start, stop = (timestamp(market[k]) for k in ("session_open_at", "session_close_at"))
    check(start < stop and start.astimezone(NY).date() == day == stop.astimezone(NY).date(),
          "invalid snapshot session")
    scans, runs = set(), set()
    totals = Counter()
    selected = []
    check(isinstance(receipts, list), "expected a receipt list")
    for row in receipts:
        # A waiting run has no scan coverage. Never turn it into a zero.
        when = timestamp(row.get("generated_at") or row["completed_at"])
        if when.astimezone(NY).date() != day:
            continue
        scan, run = label(row["scan_id"]), label(row["run_id"])
        check(scan not in scans and run not in runs, "duplicate receipt")
        scans.add(scan)
        runs.add(run)
        if row.get("status") == "WAITING_FOR_BAR" and "coverage" not in row:
            totals["waiting"] += 1
            continue
        check("coverage" in row and "generated_at" in row, "unresolved receipt")
        check(start <= when < stop, "receipt outside declared session")
        c = row["coverage"]
        isolated = bool(re.fullmatch(r"test-[0-9]+", scan)) and scan == "test-" + run
        state = classify(c, isolated=isolated)
        selected.append((when, row, state))
        totals["attempts"] += c["chains_attempted"]
        totals["source_failures"] += c["chain_status_counts"].get("SOURCE_FAILURE", 0)
        if state != UNATTRIBUTED:
            totals["deadline_expirations"] += int(c["option_chain_deadline_expired"])
        totals["with_0dte"] += c["chains_with_contracts"]
        if when.astimezone(NY).hour == 13:
            totals["scans_at_13_et"] += 1
            totals["scans_at_13_et_with_0dte"] += int(c["chains_with_contracts"] > 0)
    check(selected, "no coverage receipts for the snapshot session")
    selected.sort(key=lambda item: item[0])
    latest = reconcile(selected[-1][1], health, market)
    # Only the newest receipt has a matching health record and candidate snapshot.
    statuses = Counter(state for _, _, state in selected[:-1])
    statuses[DEFERRED if latest.get("option_route") == ROUTE else selected[-1][2]] += 1
    return {
        "market_date": day.isoformat(), "scans": len(selected),
        "waiting_for_bar": totals["waiting"],
        "first_scan_et": selected[0][0].astimezone(NY).isoformat(),
        "last_scan_et": selected[-1][0].astimezone(NY).isoformat(),
        "scan_states": dict(statuses),
        "attempts": totals["attempts"], "source_failures": totals["source_failures"],
        "deadline_expirations": totals["deadline_expirations"],
        "chains_with_0dte_rows": totals["with_0dte"],
        "scans_at_13_et": totals["scans_at_13_et"],
        "scans_at_13_et_with_0dte": totals["scans_at_13_et_with_0dte"],
        "latest_only": latest,
        "research_status": ("REQUIRES_QUOTE_VALIDATION" if totals["with_0dte"]
                            else "WITHHOLD_NO_CONTRACT_DATA"),
        "scope": "Retained receipts only. No inference of complete coverage or opportunity count.",
    }


def inspect(directory):
    files = ("scan-receipts.json", "scan-health.json", "market.json")
    return report(*(json.loads((directory / path).read_bytes(), object_pairs_hook=unique_object)
                    for path in files))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("directory", type=Path)
    args = cli.parse_args()
    try:
        print(json.dumps(inspect(args.directory), indent=2))
    except (KeyError, AttributeError, OSError, TypeError, ValueError) as exc:
        cli.error(f"Withhold session results. Invalid or mixed inputs ({exc})")

"""Offline one-contract replay. No network access or execution adapter."""
import argparse
import json
from collections import Counter
from dataclasses import asdict, dataclass
from decimal import Decimal
from pathlib import Path

from research_desk.audit import number, timestamp, unique_object
from research_desk.history import reconcile


@dataclass(frozen=True)
class Costs:
    # Whole cents per contract. All three inputs must be supplied explicitly.
    max_debit: int
    round_trip_fees: int
    slippage_per_side: int

    def __post_init__(self):
        if self.max_debit <= 0 or any(type(n) is not int or n < 0 for n in asdict(self).values()):
            raise ValueError("require a positive debit limit and nonnegative whole-cent costs")


def cents(price):
    value = Decimal(str(number(price))) * 10000  # 100 shares x 100 cents
    if value != value.to_integral_value():
        raise ValueError("fractional contract cent")
    return int(value)


def fresh(book):
    quote = book.get("quote_timestamp")
    return bool(quote and book.get("timing_verified") is True and
                0 <= (timestamp(book["observed_at"]) - timestamp(quote)).total_seconds() <= 5)


def screen(row, costs):
    # Never inspect follow-ups during entry selection.
    inputs = row["signal_inputs"]
    if not fresh(row) or row.get("quote_freshness") != "RECENT":
        return "missing_or_unverified_entry_clock"
    if row["expiry"] != row["market_date"] or row["state"] != "TRIGGERED":
        return "outside_rule"
    if inputs.get("setup_qualified") is not True or inputs.get("execution_readiness") != "PAPER_VERIFIED":
        return "unverified_setup"
    source = inputs.get("quote_source")
    if (not isinstance(source, str) or not source.strip() or "delay" in source.lower()
            or row.get("minimum_delay_minutes") != 0):
        return "unverified_source"
    if row.get("multiplier") != 100 or type(row.get("ask_size")) is not int or row["ask_size"] < 1:
        return "unknown_multiplier_or_depth"
    if not inputs.get("decision_at") or not inputs.get("bar_end"):
        return "missing_decision_clock"
    decision = timestamp(inputs["decision_at"])
    if not (timestamp(inputs["bar_end"]) <= decision <= timestamp(row["quote_timestamp"])
            and (timestamp(row["observed_at"]) - decision).total_seconds() <= 5):
        return "out_of_sequence"
    ask = cents(row["entry_ask"])
    if not 1000 <= ask <= 3000:
        return "outside_price_band"
    if ask + costs.slippage_per_side + costs.round_trip_fees > costs.max_debit:
        return "debit_limit"
    return None


def exit_result(row, costs):
    mark = row["markouts"].get("15")
    if not mark or not fresh(mark):
        return None
    if (mark.get("contract_id") != row["contract_id"]
            or mark.get("quote_source") != row["signal_inputs"]["quote_source"]
            or mark.get("exit_ask") is None or type(mark.get("bid_size")) is not int
            or mark["bid_size"] < 1 or mark["exit_bid"] <= 0):
        return None
    for key in ("observed_at", "quote_timestamp"):
        if abs((timestamp(mark[key]) - timestamp(row[key])).total_seconds() - 900) > 60:
            return None
    proceeds = max(0, cents(mark["exit_bid"]) - costs.slippage_per_side)
    return proceeds - cents(row["entry_ask"]) - costs.slippage_per_side - costs.round_trip_fees


def simulate(directory, costs):
    payload, manifest = reconcile(directory)
    rows = json.loads(payload, object_pairs_hook=unique_object)
    skipped = Counter()
    chosen = {}
    for row in sorted(rows, key=lambda r: (timestamp(r["observed_at"]), r["scan_id"], r["contract_id"])):
        reason = screen(row, costs)
        day = row["market_date"]
        if reason:
            skipped[reason] += 1
        elif day in chosen:
            skipped["daily_limit"] += 1
        else:
            chosen[day] = row
    results = [exit_result(r, costs) for r in chosen.values()]
    missing = results.count(None)
    complete = bool(results) and not missing
    return {
        "mode": "OFFLINE_PAPER_ONLY", "costs_cents": asdict(costs),
        "observations": len(rows), "skipped": dict(skipped), "selected": len(chosen),
        "missing_exits": missing, "status": "SIMULATED" if complete else "WITHHELD",
        "simulated_net_cents": sum(results) if complete else None,
        "sources": len(manifest["source_hashes"]),
    }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("directory", type=Path)
    cli.add_argument("--max-debit", type=int, required=True)
    cli.add_argument("--round-trip-fees", type=int, required=True)
    cli.add_argument("--slippage-per-side", type=int, required=True)
    args = cli.parse_args()
    print(json.dumps(simulate(args.directory, Costs(args.max_debit, args.round_trip_fees,
                                                   args.slippage_per_side)), indent=2))

"""Generate bounded stock-direction hypotheses and evaluate a locked challenger."""
import argparse
import gzip
import hashlib
import json
from collections import Counter
from dataclasses import asdict
from datetime import date, datetime, time, timedelta
from itertools import combinations
from pathlib import Path
from statistics import mean

from research_desk import history, paper
from research_desk.audit import NY, label, number, timestamp, unique_object

VERSION = "afternoon-direction-v1"
FEATURES = ("catalyst", "trend", "volume")
EXPANDED = "afternoon-direction-v2"
COST_BPS = 10
STRESS_BPS = 20
MINUTES = (0, 10, 25)
DEFAULT_PLAN = Path(__file__).with_name("december-study.json")


def generate(version=VERSION):
    """Make every conjunction once, including the no-extra-filter control."""
    if version not in (VERSION, EXPANDED):
        raise ValueError("unrecognized rule set")
    features = FEATURES if version == VERSION else FEATURES + ("continuation",)
    return {"&".join(group) or "baseline": group for size in range(len(features) + 1)
            for group in combinations(features, size)}


def anchor(day, minute):
    return datetime.combine(day, time(13, minute), NY)


def scheduled_plan(days):
    """Construct a new cohort without consulting prices or scan success."""
    if len(days) != 14 or days != sorted(set(days)):
        raise ValueError("provide 14 distinct, ordered full sessions")
    def packet(day):
        ids = [f"scheduled-{int(anchor(day, m).timestamp()) // 300}" for m in MINUTES]
        return {"day": day.isoformat(), "scans": ids}

    return {"version": VERSION, "development": [packet(d) for d in days[:8]],
            "gap": [{"day": days[8].isoformat()}],
            "validation": [packet(d) for d in days[9:]]}


def matches_bar(row, when):
    if row.get("price_freshness") != "RECENT" or not row.get("bar_end") or not row.get("bar_timestamp"):
        return False
    return (timestamp(row["bar_end"]) == when
            and timestamp(row["bar_timestamp"]) == when - timedelta(minutes=5)
            and row.get("price") is not None and number(row["price"]) > 0)


def read_scan(root, day, minute, scan_id):
    key = hashlib.sha256(label(scan_id).encode()).hexdigest()[:24]
    path = root / day.isoformat() / "scans" / (key + ".json.gz")
    raw = path.read_bytes()
    packet = json.loads(gzip.decompress(raw), object_pairs_hook=unique_object)
    clock = timestamp(packet["generated_at"])
    ready = timestamp(packet["dashboard_generated_at"])
    when = anchor(day, minute)
    if (packet["scan_id"] != scan_id or packet["market_session"] != "OPEN"
            or not when <= clock <= ready < when + timedelta(minutes=10)):
        raise ValueError(f"invalid identity or publication clock for {scan_id}")
    rows = {}
    for row in packet["candidate_state"]:
        ticker = label(row["ticker"])
        if ticker in rows:
            raise ValueError("duplicate ticker")
        rows[ticker] = row
    if not rows:
        raise ValueError("empty snapshot")
    return rows, ready, hashlib.sha256(raw).hexdigest()


def continuation(row):
    """Match 5- and 15-minute momentum and the side of session VWAP."""
    fields = ("price", "vwap", "move_5m", "recent_move")
    if row.get("direction") not in ("UP", "DOWN") or any(row.get(k) is None for k in fields):
        return False
    price, vwap, short, recent = (number(row[k]) for k in fields)
    sign = 1 if row["direction"] == "UP" else -1
    return (price > 0 and vwap > 0 and sign * (price - vwap) > 0
            and sign * short > 0 and sign * recent > 0)


def flags(row, ready, expanded=False):
    result = set()
    if expanded and continuation(row):
        result.add("continuation")
    if (row.get("qualification_checks") or {}).get("catalyst_confirmed") is True:
        result.add("catalyst")
    trend = row.get("trend_context") or {}
    if (trend.get("status") == "READY" and trend.get("alignment") == "ALIGNED"
            and trend.get("overall_direction") == row["direction"]
            and trend.get("as_of") and trend.get("as_of") == trend.get("expected_as_of")
            and date.fromisoformat(trend["as_of"]) < ready.astimezone(NY).date()
            and trend.get("fetched_at") and timestamp(trend["fetched_at"]) <= ready):
        result.add("trend")
    if row.get("volume_acceleration") is not None and number(row["volume_acceleration"]) >= 1.25:
        result.add("volume")
    return result


def select(rows, day, ready, rules):
    """Only the decision packet is available to the selector."""
    if not anchor(day, 0) <= ready < anchor(day, 10):
        raise ValueError("decision not ready before entry")
    expanded = any("continuation" in required for required in rules.values())
    eligible = []
    for ticker, row in rows.items():
        if not matches_bar(row, anchor(day, 0)) or row.get("direction") not in ("UP", "DOWN"):
            continue
        rank = row.get("rank")
        if type(rank) is not int or rank < 1:
            continue
        eligible.append((rank, ticker, row["direction"], flags(row, ready, expanded)))
    eligible.sort(key=lambda item: item[:2])
    if not eligible:
        raise ValueError("no valid benchmark on " + day.isoformat())
    return {name: next(((ticker, direction) for _, ticker, direction, found in eligible
                        if found.issuperset(required)), None)
            for name, required in rules.items()}


def outcome(choice, day, entries, exits):
    if choice is None:
        return {"state": "NO_SIGNAL", "gross_bps": 0.0}
    ticker, direction = choice
    info = {"ticker": ticker, "direction": direction}
    first, last = entries.get(ticker, {}), exits.get(ticker, {})
    if not matches_bar(first, anchor(day, 10)) or not matches_bar(last, anchor(day, 25)):
        return dict(info, state="MISSING_PRICE", gross_bps=None)
    sign = 1 if direction == "UP" else -1
    return dict(info, state="OBSERVED", gross_bps=sign * 10000 * (last["price"] / first["price"] - 1))


def stats(events):
    signals = sum(e["state"] != "NO_SIGNAL" for e in events)
    missing = sum(e["state"] == "MISSING_PRICE" for e in events)
    result = {"sessions": len(events), "signals": signals, "missing": missing}
    if missing or not signals:
        return dict(result, mean_net_bps=None, stress_bps=None, drawdown_bps=None)
    net = [e["gross_bps"] - (COST_BPS if e["state"] == "OBSERVED" else 0) for e in events]
    total = peak = drawdown = 0
    for change in net:
        total += change
        peak = max(peak, total)
        drawdown = max(drawdown, peak - total)
    return dict(result, mean_net_bps=round(mean(net), 4),
                stress_bps=round((total - signals * (STRESS_BPS - COST_BPS)) / len(net), 4),
                drawdown_bps=round(drawdown, 4), positive_sessions=sum(x > 0 for x in net),
                without_best_bps=round(mean(sorted(net)[:-1]), 4) if len(net) > 1 else None)


def replay(root, sessions, rules):
    logs = {key: [] for key in rules}
    manifest = {}
    for session in sessions:
        day = date.fromisoformat(session["day"])
        first, entry, exit_id = session["scans"]
        rows, ready, manifest[first] = read_scan(root, day, 0, first)
        decisions = select(rows, day, ready, rules)
        entries, _, manifest[entry] = read_scan(root, day, 10, entry)
        exits, _, manifest[exit_id] = read_scan(root, day, 25, exit_id)
        for name, choice in decisions.items():
            logs[name].append(dict(outcome(choice, day, entries, exits), day=session["day"]))
    return {"scores": {k: stats(v) for k, v in logs.items()}, "events": logs,
            "source_sha256": manifest}


def choose(scores):
    # Sparse or incomplete development samples are ineligible regardless of return.
    eligible = [name for name, s in scores.items() if name != "baseline"
                and s["signals"] * 8 >= 5 * s["sessions"] and s["missing"] == 0]
    return min(eligible, key=lambda k: (-scores[k]["mean_net_bps"], k)) if eligible else None


def review(scores, candidate):
    if not candidate:
        return "WITHHELD_NO_CANDIDATE"
    base, test = scores["baseline"], scores[candidate]
    if base["missing"] or test["missing"] or test["signals"] * 5 < 3 * test["sessions"]:
        return "WITHHELD_COVERAGE"
    if test["mean_net_bps"] <= 0 or test["mean_net_bps"] <= base["mean_net_bps"]:
        return "REJECTED_PERFORMANCE"
    if test["stress_bps"] <= 0 or test["without_best_bps"] <= 0:
        return "REJECTED_SENSITIVITY"
    return "RESEARCH_ONLY_NEEDS_NEW_SESSIONS"


def run(root, plan):
    dev, gap, later = (plan[k] for k in ("development", "gap", "validation"))
    if plan["version"] not in (VERSION, EXPANDED) or len(dev) < 8 or not gap or len(later) < 5:
        raise ValueError("invalid protocol or insufficient sessions")
    days = [date.fromisoformat(s["day"]) for s in dev + gap + later]
    ids = [key for s in dev + later for key in s["scans"]]
    if days != sorted(set(days)) or len(set(ids)) != len(ids):
        raise ValueError("overlapping or unordered sessions")
    rules = generate(plan["version"])
    training = replay(root, dev, rules)
    name = choose(training["scores"])
    locked = {"baseline": ()}
    if name:
        locked[name] = rules[name]
    validation = replay(root, later, locked)
    dev_status = review(training["scores"], name)
    test_status = review(validation["scores"], name)
    return {"version": plan["version"], "scope": "Stock direction proxy only. No option P/L or live promotion.",
            "plan": plan, "cost_bps": COST_BPS, "stress_cost_bps": STRESS_BPS, "rules": rules,
            "development": training, "locked_candidate": name, "gap": gap,
            "development_review": dev_status, "validation": validation,
            "validation_review": test_status,
            "decision": test_status if dev_status == "RESEARCH_ONLY_NEEDS_NEW_SESSIONS" else dev_status}


def option_replay(directory, costs, version=VERSION):
    """Separate archive and clock policy. No conversion of stock moves to option returns."""
    raw, _ = history.reconcile(directory)
    rows = json.loads(raw, object_pairs_hook=unique_object)
    rules = generate(version)
    selected = {name: {} for name in rules}
    rejected = Counter()
    for row in sorted(rows, key=lambda r: (timestamp(r["observed_at"]), r["scan_id"], r["contract_id"])):
        reason = paper.screen(row, costs)
        if reason:
            rejected[reason] += 1
            continue
        source = row["signal_inputs"]
        decision = timestamp(source["decision_at"])
        if (decision.astimezone(NY).date().isoformat() != row["market_date"]
                or source.get("direction") != {"call": "UP", "put": "DOWN"}[row["side"]]):
            rejected["decision_or_side_mismatch"] += 1
            continue
        evidence = flags(dict(source, price=row.get("stock_price")), decision, version == EXPANDED)
        for name, required in rules.items():
            if evidence.issuperset(required):
                selected[name].setdefault(row["market_date"], row)
    reports = {}
    for name, picks in selected.items():
        outcomes = [paper.exit_result(r, costs) for r in picks.values()]
        missing = outcomes.count(None)
        ok = bool(outcomes) and not missing
        reports[name] = {"selected": len(picks), "missing_exits": missing,
                         "status": "PAPER_ONLY" if ok else "WITHHELD",
                         "simulated_net_cents": sum(outcomes) if ok else None}
    return {"scope": "Independent historical option screen. No stock return substitution.",
            "costs_cents": asdict(costs), "observations": len(rows),
            "first_session": min(r["market_date"] for r in rows),
            "last_session": max(r["market_date"] for r in rows),
            "source_sha256": hashlib.sha256(raw).hexdigest(),
            "excluded": dict(rejected), "rules": reports}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("archive", type=Path)
    cohort = cli.add_mutually_exclusive_group()
    cohort.add_argument("--plan", type=Path, default=DEFAULT_PLAN)
    cohort.add_argument("--sessions", type=date.fromisoformat, nargs=14, metavar="YYYY-MM-DD")
    cli.add_argument("--options-data", type=Path)
    cli.add_argument("--paper-costs", type=int, nargs=3, metavar=("MAX_DEBIT", "FEES", "SLIPPAGE"))
    args = cli.parse_args()
    if bool(args.options_data) != bool(args.paper_costs):
        cli.error("supply both --options-data and --paper-costs or neither")
    study_plan = (scheduled_plan(args.sessions) if args.sessions else
                  json.loads(args.plan.read_bytes(), object_pairs_hook=unique_object))
    result = run(args.archive, study_plan)
    if args.options_data:
        result["options"] = option_replay(args.options_data, paper.Costs(*args.paper_costs),
                                          study_plan["version"])
    print(json.dumps(result, allow_nan=False, indent=2))

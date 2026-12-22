"""Fixed afternoon stock movement study using completed public scanner bars."""
import argparse
import gzip
import hashlib
import json
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path
from statistics import mean, median

from research_desk.audit import NY, label, number, timestamp, unique_object

# Primary and exploratory comparisons fixed before reading price outcomes.
MINUTES = (5, 15, 30)
HOURS = (12, 13, 14)


def hypotheses():
    return [
        {"id": f"afternoon-{step}m-v1", "role": "primary" if step == 5 else "exploratory",
         "minutes": step,
         "question": f"Is mean absolute {step}-minute stock movement higher from 1 to 2 "
                     "p.m. ET than the equal-weight average of noon and 2 p.m.?"}
        for step in MINUTES
    ]


def load_bars(folder):
    day = date.fromisoformat(folder.name)
    paths = sorted((folder / "scans").glob("*.json.gz"))
    if not paths:
        raise ValueError("missing scan archive")
    hashes, scans, stocks, bars = {}, set(), set(), defaultdict(dict)
    skipped = Counter()
    for path in paths:
        raw = path.read_bytes()
        hashes[path.name] = hashlib.sha256(raw).hexdigest()
        packet = json.loads(gzip.decompress(raw), object_pairs_hook=unique_object)
        scan = label(packet["scan_id"])
        if scan in scans or path.name != hashlib.sha256(scan.encode()).hexdigest()[:24] + ".json.gz":
            raise ValueError("duplicate or mislabeled scan")
        scans.add(scan)
        clock = timestamp(packet["generated_at"])
        if clock.astimezone(NY).date() != day or packet["market_session"] != "OPEN":
            raise ValueError("wrong scan session")
        if not 12 <= clock.astimezone(NY).hour <= 15:
            continue
        seen = set()
        for row in packet["candidate_state"]:
            symbol = label(row["ticker"])
            if symbol in seen:
                raise ValueError("duplicate ticker in scan")
            seen.add(symbol)
            if row.get("price_freshness") != "RECENT" or not row.get("bar_end") or not row.get("bar_timestamp"):
                skipped["stale_or_missing_clock"] += 1
                continue
            end = timestamp(row["bar_end"])
            local = end.astimezone(NY)
            if end > clock or local.date() != day:
                skipped["future_or_wrong_day"] += 1
                continue
            minute = local.hour * 60 + local.minute
            if not 720 <= minute <= 900:
                continue
            if (minute % 5 or local.second or local.microsecond or
                    end - timestamp(row["bar_timestamp"]) != timedelta(minutes=5)):
                skipped["off_grid"] += 1
                continue
            price = number(row["price"])
            if price <= 0:
                raise ValueError("nonpositive stock price")
            stocks.add(symbol)
            if bars[symbol].setdefault(minute, price) != price:
                raise ValueError("conflicting closes for one bar")
    return bars, {"session": day.isoformat(), "files": len(paths), "symbols_seen": len(stocks),
                  "excluded_rows": dict(skipped),
                  "manifest_sha256": hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest()}


def analyze(bars):
    # Use the same complete universe for every horizon, without filling gaps.
    complete = [b for b in bars.values() if all(t in b for t in range(720, 901, 5))]
    results = []
    for plan in hypotheses():
        step = plan["minutes"]
        result = dict(plan, paired_symbols=len(complete), excluded_symbols=len(bars) - len(complete))
        if not complete:
            results.append(dict(result, status="WITHHELD_NO_COMPLETE_SYMBOLS"))
            continue
        moves = []
        for prices in complete:
            moves.append([mean(abs(prices[t + step] / prices[t] - 1) * 10000
                               for t in range(hour * 60, (hour + 1) * 60, step))
                          for hour in HOURS])
        diffs = [focus - (before + after) / 2 for before, focus, after in moves]
        results.append(dict(result, status="DESCRIPTIVE_ONLY",
                            mean_absolute_bps={str(h): round(mean(col), 4)
                                               for h, col in zip(HOURS, zip(*moves))},
                            mean_difference_bps=round(mean(diffs), 4),
                            median_difference_bps=round(median(diffs), 4),
                            greater_than_control=sum(d > 0 for d in diffs)))
    return results


def study(folder):
    bars, report = load_bars(folder)
    report["comparisons"] = analyze(bars)
    report["scope"] = "Stock movements only. Complete cases can be selective. No trade or option inference."
    return report


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("session_folder", type=Path)
    print(json.dumps(study(cli.parse_args().session_folder), indent=2))

"""Reconcile the public rolling snapshot with archived daily snapshots."""
import argparse
import gzip
import hashlib
import json
import tempfile
from datetime import date
from pathlib import Path

from research_desk.audit import audit, parse, unique_object

# Only independent forward samples and the running extrema can evolve.
VARIABLE = {"markouts", "best_observed_exit_bid", "worst_observed_exit_bid"}


def encode(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def reconcile(directory):
    root = Path(directory)
    rolling = root / "option-observations.json"
    daily = sorted((root / "archive").glob("*/option-observations.json.gz"))
    sources = {}
    events = {}
    input_rows = input_marks = 0
    for path in [*daily, rolling]:
        data = path.read_bytes()
        sources[path.relative_to(root).as_posix()] = hashlib.sha256(data).hexdigest()
        raw = gzip.decompress(data) if path != rolling else data
        day = date.fromisoformat(path.parent.name).isoformat() if path != rolling else None
        rows = json.loads(raw, object_pairs_hook=unique_object)
        if rows == []:
            continue
        entries, outcomes = parse(raw)
        input_rows += len(entries)
        input_marks += len(outcomes)
        for row in rows:
            if day and row["market_date"] != day:
                raise ValueError("daily archive date mismatch")
            key = row["scan_id"], row["contract_id"]
            fixed = {k: v for k, v in row.items() if k not in VARIABLE}
            event = events.setdefault(key, dict(fixed, markouts={}))
            if encode(fixed) != encode({k: v for k, v in event.items() if k != "markouts"}):
                raise ValueError("conflicting signal across snapshots")
            for target, sample in row["markouts"].items():
                if encode(event["markouts"].setdefault(target, sample)) != encode(sample):
                    raise ValueError("conflicting follow-up across snapshots")
    if not events:
        raise ValueError("no observations in any source")
    merged = [events[k] for k in sorted(events)]
    payload = encode(merged)
    # Also detect duplicate terms under different provider keys across files.
    entries, outcomes = parse(payload)
    return payload, {
        "daily_files": len(daily), "input_observations": input_rows,
        "repeated_observations": input_rows - len(entries),
        "repeated_followups": input_marks - len(outcomes),
        "unique_followups": len(outcomes), "source_hashes": sources,
    }


def collect(directory, destination=None):
    payload, info = reconcile(directory)
    with tempfile.TemporaryDirectory() as work:
        merged = Path(work) / "merged.json"
        merged.write_bytes(payload)
        info["audit"] = audit(merged, destination)
    return info


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("directory", type=Path)
    cli.add_argument("--db", type=Path)
    args = cli.parse_args()
    print(json.dumps(collect(args.directory, args.db), indent=2))

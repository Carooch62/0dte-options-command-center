"""Create a dated, offline public research summary. Never publishes or sends it."""
import argparse
import json
from datetime import date
from pathlib import Path

from research_desk import experiment, history, session


def build(directory, expected_date):
    current = session.inspect(directory)
    if current["market_date"] != expected_date.isoformat():
        raise ValueError("scanner snapshot does not match requested date")
    day = directory / "archive" / current["market_date"]
    options = history.collect(directory)
    latest = options["audit"]["signals"]["last_session"]
    if latest > current["market_date"]:
        raise ValueError("future option data in session report")
    stock = (experiment.study(day) if any((day / "scans").glob("*.json.gz"))
             else {"status": "WITHHELD_NO_STOCK_ARCHIVE"})
    return {
        "scope": "Offline diagnostics only. No production changes or trade recommendations.",
        "current_session": current,
        "option_history": {
            "latest_session": latest,
            "includes_current_date": latest == current["market_date"],
            "daily_files": options["daily_files"],
            "duplicate_signals_removed": options["repeated_observations"],
            "duplicate_followups_removed": options["repeated_followups"],
            "audit": options["audit"],
        },
        "stock_study": stock,
    }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("directory", type=Path)
    cli.add_argument("--date", type=date.fromisoformat, required=True)
    args = cli.parse_args()
    print(json.dumps(build(args.directory, args.date), indent=2))

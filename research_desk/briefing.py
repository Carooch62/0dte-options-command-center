"""Read the previous session from one public checkout. No orders or notifications."""
import argparse
import json
from datetime import date
from pathlib import Path

from research_desk import session, strategies
from research_desk.audit import timestamp, unique_object

TRACK = ("baseline", "catalyst&trend", "catalyst&volume", "catalyst&continuation")


def briefing(directory, day):
    current = session.inspect(directory)
    if current["market_date"] != day.isoformat():
        raise ValueError("wrong report session")
    market = json.loads((directory / "market.json").read_bytes(), object_pairs_hook=unique_object)
    close = timestamp(market["session_close_at"])
    observations = json.loads((directory / "option-observations.json").read_bytes(),
                              object_pairs_hook=unique_object)
    dates = [date.fromisoformat(r["market_date"]) for r in observations]
    if dates and max(dates) > day:
        raise ValueError("future option sample")
    report = {"session": day.isoformat(), "coverage": current,
              "last_option_observation": max(dates).isoformat() if dates else None,
              "same_day_observations": dates.count(day),
              "option_pnl": None, "use": "Monitoring only. No strategy promotion."}
    if close <= strategies.anchor(day, 25):
        report["stock_status"] = "EARLY_CLOSE_NO_STUDY"
        return report
    ids = [f"scheduled-{int(strategies.anchor(day, m).timestamp()) // 300}"
           for m in strategies.MINUTES]
    rules = strategies.generate(strategies.EXPANDED)
    try:
        replay = strategies.replay(directory / "archive", [{"day": day.isoformat(), "scans": ids}],
                                   {key: rules[key] for key in TRACK})
    except FileNotFoundError:
        report["stock_status"] = "MISSING_SCHEDULED_PACKET"
        return report
    report["stock_status"] = "STOCK_PROXY_ONLY"
    report["stock_cost_bps"] = strategies.COST_BPS
    report["stock_rules"] = {
        k: {"status": v[0]["state"], "directional_bps_after_cost": replay["scores"][k]["mean_net_bps"]}
        for k, v in replay["events"].items()}
    report["scan_ids"] = ids
    return report


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("directory", type=Path)
    cli.add_argument("--date", type=date.fromisoformat, required=True)
    args = cli.parse_args()
    print(json.dumps(briefing(args.directory, args.date), indent=2, allow_nan=False))

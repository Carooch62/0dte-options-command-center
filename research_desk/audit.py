"""Offline coverage audit for the public option-observations snapshot."""
import argparse
import hashlib
import json
import math
import os
import re
import tempfile
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo

import duckdb

NY = ZoneInfo("America/New_York")
HORIZONS = (5, 15, 30)


def unique_object(items):
    obj = dict(items)
    if len(obj) != len(items):
        raise ValueError("duplicate JSON field")
    return obj


def timestamp(value):
    result = datetime.fromisoformat(value)
    if result.utcoffset() is None:
        raise ValueError("timestamp requires an explicit offset")
    return result.astimezone(timezone.utc)


def number(value):
    if type(value) not in (float, int) or not math.isfinite(value):
        raise ValueError("expected a finite number")
    return value


def label(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError("missing identifier")
    return value


def observation(row):
    key = label(row["scan_id"]), label(row["contract_id"])
    day = date.fromisoformat(row["market_date"])
    observed = timestamp(row["observed_at"])
    expiry = date.fromisoformat(row["expiry"])
    if day != observed.astimezone(NY).date() or day > expiry:
        raise ValueError("incorrect session or expired contract")
    ticker = label(row["ticker"])
    side = {"call": "C", "put": "P"}[row["side"]]
    strike = number(row["strike"])
    mills = round(strike * 1000)
    if strike <= 0 or abs(strike * 1000 - mills) > 1e-6:
        raise ValueError("invalid strike")
    occ_id = f"{ticker}{expiry:%y%m%d}{side}{mills:08d}"
    if key[1] != occ_id:
        # Nasdaq uses the scanner's ticker:date:side:strike key. Keep the
        # original provider ID and require all four fields to match exactly.
        parts = key[1].split(":")
        if (len(parts) != 4 or parts[:3] != [ticker, expiry.isoformat(), row["side"]]
                or not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", parts[3])
                or Decimal(parts[3]) != Decimal(str(strike))):
            raise ValueError("contract fields disagree")
    bid, ask = number(row["entry_bid"]), number(row["entry_ask"])
    if not 0 < bid <= ask:
        raise ValueError("invalid entry book")
    inputs = row["signal_inputs"]
    bar = inputs.get("bar_end")
    bucket = "unknown"
    if bar is not None:
        bar = timestamp(bar)
        local = bar.astimezone(NY)
        if bar > observed or local.date() != day:
            raise ValueError("future or wrong-session bar")
        bucket = "13:00-14:00 ET" if local.hour == 13 else "other"
    quote = row.get("quote_timestamp")
    entry = (*key, day, observed, ticker, expiry, row["side"], strike, bid, ask,
             label(row["state"]), inputs.get("catalyst"), bar, bucket,
             inputs.get("quote_source"), timestamp(quote) if quote is not None else None,
             row.get("quote_freshness"))
    marks = row["markouts"]
    if not isinstance(marks, dict) or set(marks) - set(map(str, HORIZONS)):
        raise ValueError("unexpected public follow-up window")
    outcomes = []
    for target, mark in marks.items():
        later = timestamp(mark["observed_at"])
        seconds = (later - observed).total_seconds()
        if seconds <= 0 or later.astimezone(NY).date() != day:
            raise ValueError("non-forward or wrong-session follow-up")
        if abs(number(mark["elapsed_minutes"]) * 60 - seconds) > 0.61:
            raise ValueError("elapsed time disagrees with observation clocks")
        exit_bid, exit_ask = number(mark["exit_bid"]), mark.get("exit_ask")
        if exit_bid < 0 or (exit_ask is not None and (number(exit_ask) <= 0 or exit_ask < exit_bid)):
            raise ValueError("invalid exit book")
        flags = mark.get("timing_verified"), mark.get("fees_included")
        if any(flag is not None and type(flag) is not bool for flag in flags):
            raise ValueError("invalid evidence flag")
        q = mark.get("quote_timestamp")
        outcomes.append((*key, int(target), later, seconds, exit_bid, exit_ask,
                         timestamp(q) if q is not None else None, *flags))
    return entry, outcomes


def parse(raw):
    rows = json.loads(raw, object_pairs_hook=unique_object)
    if not isinstance(rows, list) or not rows:
        raise ValueError("expected a nonempty public snapshot")
    entries, outcomes, seen, instants = [], [], set(), set()
    for index, row in enumerate(rows):
        try:
            entry, marks = observation(row)
        except (KeyError, TypeError, AttributeError, ValueError, OverflowError) as exc:
            raise ValueError(f"invalid observation at index {index}: {exc}") from exc
        # A different vendor spelling does not constitute another event.
        terms = entry[4:8]
        instant = terms, entry[3]
        key = entry[0], terms
        if key in seen or instant in instants:
            raise ValueError(f"duplicate observation at index {index}")
        seen.add(key)
        instants.add(instant)
        entries.append(entry)
        outcomes.extend(marks)
    return entries, outcomes


SCHEMA = """
CREATE TABLE snapshot(sha256 VARCHAR PRIMARY KEY, schema_version INTEGER);
CREATE TABLE signals(
  scan_id VARCHAR, contract_id VARCHAR, market_date DATE, observed_at TIMESTAMPTZ,
  ticker VARCHAR, expiry DATE, side VARCHAR, strike DOUBLE, entry_bid DOUBLE,
  entry_ask DOUBLE, state VARCHAR, catalyst VARCHAR, bar_end TIMESTAMPTZ,
  bar_window VARCHAR, quote_source VARCHAR, quote_timestamp TIMESTAMPTZ,
  quote_freshness VARCHAR, PRIMARY KEY(scan_id, contract_id));
CREATE TABLE followups(
  scan_id VARCHAR, contract_id VARCHAR, target_minutes INTEGER,
  observed_at TIMESTAMPTZ, elapsed_seconds DOUBLE, exit_bid DOUBLE, exit_ask DOUBLE,
  quote_timestamp TIMESTAMPTZ, timing_verified BOOLEAN, fees_included BOOLEAN,
  PRIMARY KEY(scan_id, contract_id, target_minutes),
  FOREIGN KEY(scan_id, contract_id) REFERENCES signals(scan_id, contract_id));
CREATE VIEW coverage AS
SELECT s.scan_id, s.contract_id, s.market_date, s.bar_window, h.target_minutes,
       f.elapsed_seconds, f.timing_verified, f.fees_included,
       CASE WHEN f.elapsed_seconds IS NULL THEN 'missing'
            WHEN abs(f.elapsed_seconds - 60*h.target_minutes) <= 60 THEN 'within_60s'
            WHEN f.elapsed_seconds < 60*h.target_minutes THEN 'early'
            ELSE 'late' END AS arrival
FROM signals s CROSS JOIN (VALUES (5), (15), (30)) h(target_minutes)
LEFT JOIN followups f USING (scan_id, contract_id, target_minutes);
"""


def summary(db):
    def records(sql):
        result = db.execute(sql)
        fields = [field[0] for field in result.description]
        return [dict(zip(fields, row)) for row in result.fetchall()]

    return {
        "source_sha256": db.execute("SELECT sha256 FROM snapshot").fetchone()[0],
        "use": "Coverage only. No fill, profit, or strategy inference.",
        "signals": records("""
            SELECT count(*) AS observations, count(DISTINCT contract_id) AS contracts,
                   count(DISTINCT market_date) AS sessions,
                   min(market_date)::VARCHAR AS first_session,
                   max(market_date)::VARCHAR AS last_session,
                   count(quote_timestamp) AS entry_quote_clocks
            FROM signals""")[0],
        "source_bar_windows": records("""
            SELECT bar_window, count(*) AS observations, count(DISTINCT market_date) AS sessions
            FROM signals GROUP BY bar_window ORDER BY bar_window"""),
        "complete_within_60s": db.execute("""
            SELECT count(*) FROM (
                SELECT scan_id, contract_id FROM coverage
                GROUP BY scan_id, contract_id HAVING bool_and(arrival='within_60s')
            )""").fetchone()[0],
        "followups": records("""
            SELECT target_minutes, count(elapsed_seconds) AS collected,
                   count(*) FILTER (WHERE arrival='missing') AS missing,
                   count(*) FILTER (WHERE arrival='within_60s') AS within_60s,
                   count(*) FILTER (WHERE arrival='late') AS late,
                   count(*) FILTER (WHERE arrival='early') AS early,
                   count(*) FILTER (WHERE timing_verified) AS source_reports_verified,
                   count(*) FILTER (WHERE fees_included) AS source_includes_fees
            FROM coverage GROUP BY target_minutes ORDER BY target_minutes"""),
    }


def audit(source, output=None):
    raw = Path(source).read_bytes()
    entries, outcomes = parse(raw)
    dest = Path(output) if output is not None else None
    if dest is not None and (dest.suffix != ".duckdb" or dest.exists()):
        raise ValueError("choose a new .duckdb destination")
    # Build privately and link only a completed snapshot. Never replace an existing path.
    with tempfile.TemporaryDirectory(dir=dest.parent if dest else None) as work:
        temporary = Path(work) / "history.duckdb"
        with duckdb.connect(str(temporary) if dest else ":memory:",
                            config={"enable_external_access": "false"}) as db:
            db.execute("BEGIN")
            db.execute(SCHEMA)
            db.execute("INSERT INTO snapshot VALUES (?, 1)", [hashlib.sha256(raw).hexdigest()])
            db.executemany("INSERT INTO signals VALUES (" + ",".join(["?"] * 17) + ")", entries)
            if outcomes:
                db.executemany("INSERT INTO followups VALUES (" + ",".join(["?"] * 10) + ")", outcomes)
            result = summary(db)
            db.execute("COMMIT")
        if dest:
            temporary.chmod(0o600)
            os.link(temporary, dest)
    return result


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", type=Path)
    cli.add_argument("--db", type=Path, help="optional new local .duckdb file")
    args = cli.parse_args()
    print(json.dumps(audit(args.source, args.db), indent=2))

"""Bind identity-only discovery to a pinned isolated scanner publication."""
import argparse
import json
import os
import re
import subprocess
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from zoneinfo import ZoneInfo

from compare import read
from discovery import discover

ET = ZoneInfo("America/New_York")
UTC = timezone.utc

def timestamp(text):
    v = datetime.fromisoformat(text)
    if v.tzinfo is None:
        raise ValueError("Timestamp lacks a time zone")
    return v

def needs_on_demand(batch, snapshot, row):
    return row["chain_status"] == "SOURCE_FAILURE" or (
        batch.get("environment") == "isolated_test"
        and re.fullmatch(r"test-[0-9]+", batch.get("scan_id", ""))
        and snapshot.get("scan_id") == batch["scan_id"]
        and snapshot.get("option_route") == row.get("option_route") == "ALPACA_ON_DEMAND"
        and row["chain_status"] == "NOT_SCANNED" and row.get("chain_attempted") is False
        and row.get("chain_stop_reason") == "DEFERRED_TO_ALPACA_ON_DEMAND"
        and row.get("options") == [])

def request_for_scan(packet, snapshot, revision, source_commit, ticker, mode, now, purpose='strict'):
    if purpose not in {'strict', 'technical_transfer_only'}:
        raise ValueError('Unknown test purpose')
    technical = purpose == 'technical_transfer_only'
    batch, health = packet["batch"], packet["health"]
    sc = snapshot["scan_id"]
    if not (
        re.fullmatch(r"[a-f0-9]{40}", source_commit)
        and re.fullmatch(r"sha256:[a-f0-9]{64}", revision)
        and packet["format"] == "isolated-quote-publication-v1"
        and re.fullmatch(r"test-[A-Za-z0-9_-]+", sc)
        and batch["environment"] == "isolated_test"
        and all(x["scan_id"] == sc and x["market_session"] == "OPEN"
                and x["generated_at"] == snapshot["generated_at"] for x in (health, batch, snapshot))
        and re.fullmatch(r"[A-Z]{1,6}", ticker)
        and mode in {"today", "week"}
    ):
        raise ValueError("Not a matching isolated scan")
    generated, start, close = map(timestamp, (snapshot["generated_at"], health["session_open_at"], health["session_close_at"]))
    rows = [r for r in snapshot["candidates"] if r["ticker"] == ticker]
    stops = [r for r in batch["trigger_stops"]["rows"] if r["ticker"] == ticker]
    if len(rows) != 1 or len(stops) != 1:
        raise ValueError("No unique scanner trigger")
    row, stop = rows[0], stops[0]
    end = timestamp(row["bar_end"])
    cutoff = min(end + timedelta(minutes=8), close)
    stock_ok = row["setup_qualified"] is True and stop["passed"] is True
    if technical:
        stock_ok = (
            re.fullmatch(r"test-[0-9]+", sc)
            and row.get("trigger_crossed") is True
            and row.get("qualification_checks", {}).get("current_session_data") is True
            and row.get("qualification_checks", {}).get("direction_confirmed") is True
            and isinstance(row.get("setup_qualified"), bool)
            and stop.get("passed") is row["setup_qualified"]
            and snapshot.get("option_route") == row.get("option_route") == "ALPACA_ON_DEMAND"
            and row["chain_status"] == "NOT_SCANNED"
        )
    if not (start <= end <= generated <= now <= cutoff and now < close
            and row["execution_state"] in {"TRIGGERED", "CONFIRMED"}
            and stock_ok and row["bar_complete"] is True
            and row["direction"] in {"UP", "DOWN"}
            and needs_on_demand(batch, snapshot, row)
            and stop["screened"] == 0 and stop["published"] == 0):
        raise ValueError("No fresh qualifying trigger needing discovery")
    price = Decimal(str(row["price"]))
    if not price.is_finite() or price <= 0:
        raise ValueError("Invalid stock price")
    today = now.astimezone(ET).date()
    first, last = (today, today) if mode == "today" else (today+timedelta(days=1), today+timedelta(days=7))
    return ({"scan_id":sc, "revision":revision, "source_commit":source_commit, "generated_at":snapshot["generated_at"],
             "bar_end":row["bar_end"], "ticker":ticker, "mode":mode, **({"purpose":purpose} if technical else {})}, cutoff,
            ("call" if row["direction"] == "UP" else "put"), price, first, last)

def build(packet, snapshot, revision, source_commit, ticker, mode, fetch, clock, purpose='strict'):
    origin, cutoff, side, price, start, end = request_for_scan(packet, snapshot, revision, source_commit, ticker, mode, clock(), purpose)
    def fetch_before_cutoff(token):
        if clock() >= cutoff:
            raise ValueError("Stock bar expired during discovery")
        return fetch(ticker, side, start, end, token)
    result = discover(ticker, start, end, side, 20, fetch_before_cutoff, price, near_fraction=Decimal(".03"))
    finished = clock()
    if finished >= cutoff:
        raise ValueError("Stock bar expired during discovery")
    result["scan"] = {**origin, "discovered_at":finished.isoformat()}
    if purpose == "technical_transfer_only":
        result["format"] = "alpaca-technical-discovery-v1"
    return result

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkout", required=True, type=Path)
    parser.add_argument("--ticker", required=True)
    parser.add_argument("--mode", choices=("today","week"), required=True)
    parser.add_argument("--purpose", choices=("strict","technical_transfer_only"), default="strict")
    a = parser.parse_args()
    key, secret = os.getenv("APCA_API_KEY_ID"), os.getenv("APCA_API_SECRET_KEY")
    if not (key and secret):
        parser.exit(2, "Alpaca paper credentials unavailable.\n")
    def fetch(ticker, side, first, last, token):
        params = {"feed":"indicative","expiration_date_gte":first.isoformat(),
                  "expiration_date_lte":last.isoformat(),"type":side,"limit":1000}
        if token:
            params["page_token"] = token
        return read("https://data.alpaca.markets/v1beta1/options/snapshots/"+ticker, params,
                    {"APCA-API-KEY-ID":key,"APCA-API-SECRET-KEY":secret})
    try:
        def git(*args):
            return subprocess.check_output(["git","-C",str(a.checkout),*args], timeout=5)
        source_commit = git("rev-parse","HEAD").decode().strip()
        packet = git("show",source_commit+":data/isolated-quote-publication.json")
        snapshot = git("show",source_commit+":data/market-dashboard-today.json")
        # Reproduce JSON.parse/stringify digest in the Worker exactly, including number conversion.
        script = "const f=require('node:fs'),c=require('node:crypto');process.stdout.write('sha256:'+c.createHash('sha256').update(JSON.stringify(JSON.parse(f.readFileSync(0,'utf8')))).digest('hex'));"
        revision = subprocess.check_output(["node","-e",script],input=packet,timeout=5).decode()
        out = build(json.loads(packet), json.loads(snapshot), revision, source_commit,
                    a.ticker.upper(), a.mode, fetch, lambda: datetime.now(UTC), a.purpose)
    except (OSError, ValueError, KeyError, TypeError, InvalidOperation, subprocess.SubprocessError) as e:
        parser.exit(1, "Discovery not available: "+type(e).__name__+"\n")
    print(json.dumps(out, sort_keys=True))

if __name__ == "__main__":
    main()

"""Isolated stock research only. No broker calls, scoring or recommendations."""
import hashlib
import json
import math
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit

STEP = timedelta(minutes=5)
TTL = timedelta(minutes=8)
VERSION = 'isolated-stock-comparison-v1'
WINDOWS = (5, 10, 15)


def instant(value):
    if not isinstance(value, str):
        raise ValueError('Missing timestamp')
    dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if dt.tzinfo is None:
        raise ValueError('Missing offset')
    return dt.astimezone(timezone.utc)


def digest(value):
    raw = json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False)
    return hashlib.sha256(raw.encode()).hexdigest()


def verified_event(event, row, cutoff):
    """Only an independently reviewed event known before the scan can count."""
    try:
        link = urlsplit(event['primary_url'])
        release = instant(event['published_at'])
        receipt = instant(event['received_at'])
        review = instant(event['reviewed_at'])
        return (event['kind'] in ('sector', 'world') and
                event['ticker'] == row['ticker'] and event['direction'] == row['direction'] and
                event['primary_verified'] is True and event['direction_verified'] is True and
                link.scheme == 'https' and bool(link.hostname) and
                isinstance(event['exposure'], str) and bool(event['exposure'].strip()) and
                release <= receipt <= review <= cutoff < instant(event['expires_at']))
    except (ValueError, TypeError, KeyError, AttributeError):
        return False


def freeze(scan, frozen_at, events=()):
    sid = scan['scan_id']
    opened, close, generated, displayed = map(instant, (
        scan['session_open_at'], scan['session_close_at'],
        scan['generated_at'], scan['dashboard_generated_at']))
    if not (re.fullmatch(r'test-[0-9]+', sid) and scan['market_session'] == 'OPEN'
            and opened <= generated <= displayed <= frozen_at < close
            and frozen_at - generated <= TTL):
        raise ValueError('Invalid isolated scan or cutoff')
    seen, entries = set(), []
    crossed = 0
    for row in scan['candidates']:
        if row['execution_state'] not in ('TRIGGERED', 'CONFIRMED'):
            continue
        crossed += 1
        ticker = row['ticker']
        if ticker in seen:
            raise ValueError('Duplicate stock in scan')
        seen.add(ticker)
        if row.get('bar_complete') is not True or row.get('trigger_crossed') is not True:
            continue
        when = instant(row['bar_end'])
        q = row['qualification_checks']
        if not (opened < when <= generated and frozen_at - when <= TTL
                and (when - opened) % STEP == timedelta(0)
                and row['direction'] in ('UP', 'DOWN')
                and q['current_session_data'] is True and q['direction_confirmed'] is True
                and (q['momentum_confirmed'] is True or q['acceleration_confirmed'] is True)):
            continue
        strict = (row['setup_qualified'] is True and q['catalyst_confirmed'] is True
                  and row['qualification_reasons'] == [])
        missing = (row['setup_qualified'] is False and q['catalyst_confirmed'] is False
                   and row['qualification_reasons'] == ['Company-specific catalyst not confirmed'])
        if not (strict or missing):
            continue
        proof = sorted({digest(e) for e in events if verified_event(e, row, generated)}) if missing else []
        entries.append(dict(ticker=ticker, direction=row['direction'], bar_end=row['bar_end'],
                            strict=strict, momentum_extra=missing and q['momentum_confirmed'] is True
                            and q['acceleration_confirmed'] is True,
                            event_extra=bool(proof), event_proofs=proof))
    return dict(format=VERSION, scan_id=sid, generated_at=scan['generated_at'],
                frozen_at=frozen_at.isoformat(), close=scan['session_close_at'],
                input_sha256=digest(scan), crossings=crossed, entries=entries)


def record(folder, scan):
    """One daily file. Each published scan revision preserves that day's state."""
    folder = Path(folder)
    path = folder / 'shadow-qualification.json'
    evidence = folder / 'shadow-event-reviews.json'
    events = json.loads(evidence.read_text()) if evidence.exists() else []
    if not isinstance(events, list):
        raise ValueError('Expected a list of reviewed events')
    item = freeze(scan, datetime.now(timezone.utc), events)
    records = json.loads(path.read_text()) if path.exists() else []
    if records and instant(records[-1]['close']) > instant(item['close']):
        raise ValueError('Cannot roll the record back')
    if records and instant(records[-1]['close']) != instant(item['close']):
        records = []
    for prior in records:
        if prior['scan_id'] == item['scan_id']:
            if prior['input_sha256'] != item['input_sha256']:
                raise ValueError('Conflicting repeat scan')
            return
    records.append(item)
    with NamedTemporaryFile('w', dir=folder, delete=False) as tmp:
        json.dump(records, tmp, separators=(',', ':'))
    Path(tmp.name).replace(path)


def score(item, published_at, history):
    """Join one immutable scan to one raw regular-session Robinhood stock batch.

    Supply the actual first successful push time. Never substitute scan start.
    History is the results list from a single adjustment_type=none request.
    """
    cutoff, close = instant(published_at), instant(item['close'])
    if item['format'] != VERSION or cutoff < instant(item['frozen_at']):
        raise ValueError('Invalid publication evidence')
    entry = cutoff.replace(minute=cutoff.minute // 5 * 5, second=0, microsecond=0) + STEP
    series = {}
    for result in history:
        symbol = result['symbol']
        if symbol in series or result['interval'] != '5minute' or result['bounds'] != 'regular':
            raise ValueError('Ambiguous history')
        bars = series[symbol] = {}
        for b in result['bars'] or []:
            if not b:
                continue
            end = instant(b['begins_at']) + STEP
            if end in bars:
                raise ValueError('Duplicate bar')
            bars[end] = None
            if b.get('interpolated', False) is not False or b.get('session') != 'reg' or not (b.get('volume', 0) > 0):
                continue
            price = float(b['close_price'])
            if math.isfinite(price) and price > 0:
                bars[end] = price
    output = []
    for row in item['entries']:
        if not (row['strict'] or row['momentum_extra'] or row['event_extra']):
            continue
        bars = series.get(row['ticker'], {})
        sign = {'UP': 1, 'DOWN': -1}[row['direction']]
        start = bars.get(entry)
        observations = {}
        for minutes in WINDOWS:
            end = entry + timedelta(minutes=minutes)
            if cutoff - instant(row['bar_end']) > TTL:
                value = 'STALE_PUBLICATION'
            elif end > close:
                value = 'OUTSIDE_SESSION'
            elif not start or not bars.get(end):
                value = 'MISSING_BAR'
            else:
                value = sign * (bars[end] / start - 1) * 10000
            observations[minutes] = value
        output.append(dict(**row, scan_id=item['scan_id'], entry_end=entry.isoformat(),
                           directional_bps=observations))
    return output


def matched_windows(selected):
    """Compare the same observations at all exits, including ties and losses."""
    from itertools import combinations
    from statistics import mean, median

    complete = [row['directional_bps'] for row in selected
                if all(type(row['directional_bps'][m]) in (int, float)
                       and math.isfinite(row['directional_bps'][m]) for m in WINDOWS)]
    windows, pairs = {}, {}
    for m in WINDOWS:
        values = [item[m] for item in complete]
        windows[m] = dict(positive=sum(v > 0 for v in values),
                          mean_bps=mean(values) if values else None,
                          median_bps=median(values) if values else None)
    for early, late in combinations(WINDOWS, 2):
        differences = [item[early] - item[late] for item in complete]
        pairs[f'{early}_vs_{late}'] = dict(
            earlier_higher=sum(v > 0 for v in differences),
            later_higher=sum(v < 0 for v in differences), tied=differences.count(0),
            mean_difference_bps=mean(differences) if differences else None,
            median_difference_bps=median(differences) if differences else None)
    return dict(observed=len(complete), excluded=len(selected) - len(complete),
                windows=windows, pairs=pairs)


def summarize(rows):
    """Each unit is one scan and ticker. A flat move is observed but not favorable."""
    from statistics import mean, median
    if len({(r['scan_id'], r['ticker']) for r in rows}) != len(rows):
        raise ValueError('Repeated scan and ticker')
    groups = {
        'strict': lambda r: r['strict'],
        'momentum_extra': lambda r: r['momentum_extra'],
        'strict_or_momentum': lambda r: r['strict'] or r['momentum_extra'],
        'event_extra': lambda r: r['event_extra'],
        'strict_or_event': lambda r: r['strict'] or r['event_extra'],
    }
    result = {}
    for name, include in groups.items():
        selected = [r for r in rows if include(r)]
        group = result[name] = {'selected': len(selected), 'matched': matched_windows(selected)}
        for minutes in WINDOWS:
            observations = [r['directional_bps'][minutes] for r in selected]
            values = [v for v in observations if isinstance(v, (int, float))]
            group[minutes] = dict(observed=len(values), favorable=sum(v > 0 for v in values),
                                  flat=values.count(0), outside=observations.count('OUTSIDE_SESSION'),
                                  missing=observations.count('MISSING_BAR'),
                                  stale=observations.count('STALE_PUBLICATION'),
                                  mean_bps=mean(values) if values else None,
                                  median_bps=median(values) if values else None)
    return result


def replay(records, publications, history):
    """Return research results without mixing dates or silently dropping scans."""
    seen, rows, eligible, crossings = set(), [], 0, 0
    if not records or len({item['close'] for item in records}) != 1:
        raise ValueError('Supply one nonempty session')
    for item in records:
        sid = item['scan_id']
        if sid in seen or sid not in publications:
            raise ValueError('Repeated scan or missing publication time')
        seen.add(sid)
        crossings += item['crossings']
        eligible += sum(not r['strict'] for r in item['entries'])
        rows.extend(score(item, publications[sid], history))
    return dict(scans=len(seen), crossings=crossings, event_review_candidates=eligible,
                comparison=summarize(rows), rows=rows)


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('records', 'publications', 'history'):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    print(json.dumps(replay(json.loads(args.records.read_text()),
                            json.loads(args.publications.read_text()),
                            json.loads(args.history.read_text())['results']), indent=2))

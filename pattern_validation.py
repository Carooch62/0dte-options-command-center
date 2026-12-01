"""Point-in-time stock setup research. No entry, ranking, or alert effect."""
import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from market_clock import ET, session_info

HORIZONS = (5, 10, 15)
TOLERANCE_SECONDS = 150


def clock(value):
    if not isinstance(value, str):
        return None
    try:
        result = datetime.fromisoformat(value.replace('Z', '+00:00'))
        return result.astimezone(timezone.utc) if result.tzinfo else None
    except ValueError:
        return None


def valid_scan(scan):
    generated = clock(scan.get('generated_at'))
    if scan.get('market_session') != 'OPEN' or not generated:
        return None
    session = session_info(generated)
    if session['session'] != 'OPEN' or scan.get('market_date', session['market_date']) != session['market_date']:
        return None
    if any(scan.get(key) not in (None, session[actual]) for key, actual in
           (('session_open_at', 'open_at'), ('session_close_at', 'close_at'))):
        return None
    return generated


def build_report(history):
    """Deduplicate stock/bar hypotheses and use only later same-session snapshots."""
    scans = sorted(((stamp, scan) for scan in history if isinstance(scan, dict)
                    if (stamp := valid_scan(scan)) is not None), key=lambda x: x[0])
    indexed = [(at, scan, {row.get('ticker'): row for row in scan.get('candidate_state', [])
                           if isinstance(row, dict) and isinstance(row.get('ticker'), str)})
               for at, scan in scans]
    events = []
    seen = set()
    for at, scan in scans:
        for row in scan.get('candidate_state', []):
            if not isinstance(row, dict) or row.get('setup_qualified') is not True:
                continue
            bar = clock(row.get('bar_end'))
            direction = row.get('direction')
            price = row.get('price')
            if not bar or bar > at or (at-bar).total_seconds() > 480 or direction not in ('UP', 'DOWN'):
                continue
            if not isinstance(price, (int, float)) or isinstance(price, bool) or not 0 < price < float('inf'):
                continue
            triggered = row.get('execution_state') in ('TRIGGERED', 'CONFIRMED')
            key = (at.astimezone(ET).date().isoformat(), row.get('ticker'),
                   row.get('bar_end'), direction, triggered)
            if not isinstance(row.get('ticker'), str) or key in seen:
                continue
            seen.add(key)
            pattern = row.get('pattern_research') or {}
            structure = (pattern.get('directional_structure') if pattern.get('status') == 'READY'
                         and type(pattern.get('directional_structure')) is bool else None)
            events.append({'at': at, 'scan': scan, 'ticker': row['ticker'], 'direction': direction,
                           'price': price, 'pattern': 'OBSERVED' if structure is True else
                           'NOT_OBSERVED' if structure is False else 'UNKNOWN',
                           'trigger': triggered})
    cohorts = defaultdict(lambda: {'events': 0, 'horizons': {str(h): {'observed': 0, 'favorable': 0,
        'unfavorable': 0, 'flat': 0} for h in HORIZONS}})
    for event in events:
        label = ('TRIGGERED' if event['trigger'] else 'WATCH_OR_OTHER') + '/' + event['pattern']
        cohort = cohorts[label]
        cohort['events'] += 1
        for horizon in HORIZONS:
            candidates = []
            for later_at, later, later_rows in indexed:
                if later_at <= event['at'] or later_at.astimezone(ET).date() != event['at'].astimezone(ET).date():
                    continue
                elapsed = (later_at-event['at']).total_seconds()
                if abs(elapsed-horizon*60) > TOLERANCE_SECONDS:
                    continue
                row = later_rows.get(event['ticker']) or {}
                bar = clock(row.get('bar_end'))
                price = row.get('price')
                if not bar or bar <= event['at'] or bar > later_at or (later_at-bar).total_seconds() > 480:
                    continue
                if not isinstance(price, (int, float)) or isinstance(price, bool) or not 0 < price < float('inf'):
                    continue
                candidates.append((abs(elapsed-horizon*60), later_at, price))
            if candidates:
                _, _, later_price = min(candidates)
                result = cohort['horizons'][str(horizon)]
                result['observed'] += 1
                change = (later_price-event['price']) * (1 if event['direction'] == 'UP' else -1)
                result['favorable' if change > 1e-8 else 'unfavorable' if change < -1e-8 else 'flat'] += 1
    return {'format': 'pattern-validation-v1', 'mode': 'SHADOW_RESEARCH_ONLY',
            'ranking_effect': 'NONE', 'eligibility_effect': 'NONE', 'alert_effect': 'NONE',
            'source_scan_count': len(scans), 'deduplicated_setup_events': len(events),
            'catalyst_direction_status': 'UNVERIFIED',
            'pattern_status': 'SHADOW_HYPOTHESIS_NOT_VALIDATED',
            'horizons_minutes': list(HORIZONS), 'tolerance_seconds': TOLERANCE_SECONDS,
            'cohorts': dict(sorted(cohorts.items())),
            'interpretation': 'Later public stock snapshot movement, not option returns, fills, or proof of predictive improvement. Repeated tickers and limited scan coverage remain; absent windows are not imputed.'}


def main():
    path = Path('data/scan-history.json')
    try:
        history = json.loads(path.read_text())
    except (OSError, ValueError):
        history = []
    if not isinstance(history, list):
        history = []
    Path('data/pattern-validation.json').write_text(json.dumps(build_report(history), separators=(',', ':'), allow_nan=False))


if __name__ == '__main__':
    main()

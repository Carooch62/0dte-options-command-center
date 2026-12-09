"""Independently reconcile a public private-loader batch against its full snapshot.

No production projection/quality code is imported. No network or broker data is read.
Exit 1 means reconciliation failed; source freshness is reported separately.
"""
import argparse
from collections import Counter
from datetime import date, datetime
import hashlib
import json
import math
import re


def numeric(value):
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        return None
    try:
        result = float(value)
        return result if math.isfinite(result) else None
    except ValueError:
        return None


def identity(ticker, option):
    expiry, strike = option.get('expiry'), numeric(option.get('strike'))
    if not isinstance(ticker, str) or not re.fullmatch(r'[A-Z][A-Z0-9.-]{0,9}', ticker):
        return None
    try:
        if not isinstance(expiry, str) or date.fromisoformat(expiry).isoformat() != expiry:
            return None
    except ValueError:
        return None
    if option.get('side') not in ('call', 'put') or strike is None or not 0 < strike <= 1000000:
        return None
    return ticker, expiry, option['side'], strike


def audit(snapshot, batch):
    if not isinstance(snapshot.get('candidates'), list) or snapshot.get('delivery_window'):
        raise ValueError('Supply the original full scanner snapshot, not a delivery projection')
    snapshot_day = date.fromisoformat(snapshot['market_date'])
    generated = datetime.fromisoformat(snapshot['generated_at'].replace('Z', '+00:00'))
    if generated.utcoffset() is None:
        raise ValueError('Source clock needs a timezone')
    policy = batch.get('selection_policy')
    if policy not in ('published-research-screens-v1', 'private-delta-handoff-v2'):
        raise ValueError('Unsupported batch selection policy')
    private = policy == 'private-delta-handoff-v2'
    wide = 'qa_ask_range' in batch
    if wide and (not private or batch.get('environment') != 'isolated_test' or
                 batch.get('qa_ask_range') not in ({'ask_min': .10, 'ask_max': 1}, {'ask_min': 0, 'ask_max': None})):
        raise ValueError('Invalid isolated QA ask range')
    counts, seen, ranked, groups, conflicts, raw_failures = Counter(), {}, [], [], [], []
    screens = ('quote_valid', 'near_atm', 'usable_spread') if private else ('quote_valid', 'near_atm', 'delta_ok', 'usable_spread')
    relevant = ('contract_id', 'ask', 'bid', 'volume', 'dte', 'delta', 'delta_verified',
                'greeks_verified', 'contract_score') + screens
    for row in snapshot['candidates']:
        options = list(row.get('options', []))
        for group in row.get('expiry_groups', {}).values():
            options.extend(group.get('options', []))
        accepted = []
        for option in options:
            counts['source_occurrences'] += 1
            key = identity(row.get('ticker'), option)
            if key is None:
                counts['invalid_identity_occurrences'] += 1
                continue
            signature = {k: option.get(k) for k in relevant}
            if key in seen:
                counts['duplicate_occurrences'] += 1
                if signature != seen[key]:
                    conflicts.append(list(key))
                continue
            seen[key] = signature
            counts['scanned_contracts'] += 1
            ask = numeric(option.get('ask'))
            if ask is None or not (ask > 0 if wide and batch['qa_ask_range']['ask_max'] is None else .10 <= ask <= 1 if wide else 0 < ask <= .30):
                continue
            counts['price_qualifying_contracts'] += 1
            if private and row.get('direction') in ('UP', 'DOWN') and option.get('side') != ('call' if row['direction'] == 'UP' else 'put'):
                continue
            dte, volume = option.get('dte'), numeric(option.get('volume'))
            if (any(option.get(k) is not True for k in screens) or volume is None or volume < 20
                    or type(dte) is not int or not 0 <= dte <= 14):
                continue
            pending_delta = (private and option.get('delta_ok') is not True
                             and option.get('greeks_verified') is False and numeric(option.get('delta')) == 0)
            if private and option.get('delta_ok') is not True and not pending_delta:
                continue
            counts['qualifying_contracts'] += 1
            # Cross-check published passes against raw numeric evidence, independently.
            bid, delta, price = numeric(option.get('bid')), numeric(option.get('delta')), numeric(row.get('price'))
            failures = []
            if bid is None or not 0 < bid <= ask:
                failures.append('book')
            else:
                if ask - bid > .10 or (ask - bid) / ((ask + bid) / 2) * 100 > 30:
                    failures.append('spread')
            if price is None or price <= 0 or abs(key[3] - price) / price * 100 > 3:
                failures.append('strike_distance')
            if not pending_delta and (delta is None or not .30 <= abs(delta) <= .50 or
                    (delta > 0) != (key[2] == 'call') or
                    not option.get('delta_verified', option.get('greeks_verified'))):
                failures.append('delta')
            if (date.fromisoformat(key[1]) - snapshot_day).days != dte:
                failures.append('expiry_dte')
            if failures:
                raw_failures.append({'identity': list(key), 'checks': failures})
            score = numeric(option.get('contract_score'))
            accepted.append((score if score is not None else -math.inf, key, option, ask, row))
        if private:
            accepted.sort(key=lambda record: (
                1 if row.get('direction') == ('UP' if record[1][2] == 'call' else 'DOWN') else 0,
                record[0]), reverse=True)
            if accepted:
                groups.append(accepted)
        else:
            ranked.extend(sorted(accepted, key=lambda record: record[0], reverse=True))
    if private:
        groups.sort(key=lambda group: 2 if group[0][4].get('setup_qualified') is True and group[0][4].get('execution_state') in ('TRIGGERED', 'CONFIRMED') else 1 if group[0][4].get('setup_qualified') is True else 0, reverse=True)
        ranked = [record for group in groups for record in group]
    selected, omitted, per_ticker = [], [], Counter()
    for _, key, option, ask, row in ranked:
        if len(selected) == 20 or per_ticker[key[0]] == 2:
            omitted.append({'identity': list(key), 'reason': 'BATCH_CAP' if len(selected) == 20 else 'TICKER_CAP'})
            continue
        per_ticker[key[0]] += 1
        projected = {
            'contract_id': option.get('contract_id') or f'{key[0]} {key[3]:g} {key[2]} {key[1]}',
            'ticker': key[0], 'expiry': key[1], 'side': key[2], 'strike': key[3], 'scanner_ask': ask}
        if private:
            checks = row.get('qualification_checks') or {}
            projected['setup_context'] = {'scan_id': snapshot.get('scan_id'), 'bar_end': row.get('bar_end'),
                'execution_state': row.get('execution_state'), 'setup_qualified': row.get('setup_qualified') is True,
                'qualification_checks': {k: checks.get(k) is True for k in ('current_session_data', 'direction_confirmed', 'momentum_confirmed', 'acceleration_confirmed', 'catalyst_confirmed')},
                'qualification_reasons': [v for v in row.get('qualification_reasons', []) if isinstance(v, str)][:5],
                'direction': row.get('direction'), 'side': option.get('side'), 'near_atm': option.get('near_atm') is True,
                'volume': volume if (volume := numeric(option.get('volume'))) is not None else None}
        selected.append({'ticker': key[0], 'options': [projected]})
    expected = {k: counts[k] for k in ('scanned_contracts', 'price_qualifying_contracts', 'qualifying_contracts')}
    expected.update(research_rejected_contracts=counts['price_qualifying_contracts']-counts['qualifying_contracts'],
                    total_contracts=counts['qualifying_contracts'], included_contracts=len(selected),
                    omitted_contracts=counts['qualifying_contracts']-len(selected), max_per_ticker=2,
                    generated_at=snapshot['generated_at'], scan_id=snapshot.get('scan_id'),
                    market_session=snapshot.get('market_session'), format='candidate-identities-v1',
                    selection_policy=policy, environment='production',
                    source='main / market-dashboard.json', ranking_effect='NONE', candidates=selected)
    if private:
        reasons = Counter()
        for group in groups:
            for reason in group[0][4].get('qualification_reasons', []):
                if isinstance(reason, str): reasons[reason] += 1
        expected['setup_rejection_counts'] = dict(reasons)
    mismatches = [key for key, value in expected.items() if batch.get(key) != value]
    return {'status': 'PASS' if not (mismatches or conflicts or raw_failures) else 'FAIL',
            'scan_id': snapshot.get('scan_id'), 'generated_at': snapshot['generated_at'],
            'market_date': snapshot['market_date'], 'scanner_rows': len(snapshot['candidates']),
            'counts': dict(counts), 'expected_batch_counts': {k: v for k, v in expected.items() if k.endswith('_contracts')},
            'mismatched_fields': mismatches, 'conflicting_duplicate_identities': conflicts,
            'raw_evidence_failures': raw_failures, 'selected': selected, 'omitted': omitted,
            'limitations': ['Snapshot-to-batch integrity only; not an independent provider chain audit.',
                            'Retained source market-session label is historical; PASS does not mean current quotes.',
                            'Provider metadata matching and live quote checks remain separate.']}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot')
    parser.add_argument('batch')
    args = parser.parse_args()
    inputs = [open(path, 'rb').read() for path in (args.snapshot, args.batch)]
    report = audit(*(json.loads(data) for data in inputs))
    report['input_sha256'] = dict(zip(('snapshot', 'batch'), (hashlib.sha256(data).hexdigest() for data in inputs)))
    print(json.dumps(report, indent=2))
    raise SystemExit(report['status'] != 'PASS')

"""Read-only, test-only options chain benchmark; never posts orders or raw quotes."""
import argparse, json, math, os, re, statistics, time
from datetime import date, datetime, timezone
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

def ts(value):
    try:
        if isinstance(value, (int, float)):
            return datetime.fromtimestamp(value / (1000 if value > 1e12 else 1), timezone.utc)
        dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
        return dt if dt.tzinfo else None
    except (ValueError, TypeError, AttributeError, OverflowError, OSError):
        return None

def contract_key(value):
    compact = str(value).replace(' ', '').upper()
    return compact if re.fullmatch(r'[A-Z0-9.]{1,6}\d{6}[CP]\d{8}', compact) else None

def quote(bid, ask, bid_at, ask_at):
    try:
        bid, ask = float(bid), float(ask)
        if not (math.isfinite(bid) and math.isfinite(ask) and 0 < bid <= ask):
            return None
    except (ValueError, TypeError):
        return None
    return bid, ask, ts(bid_at), ts(ask_at)

def normalize(provider, payload, ticker, expiry):
    dte_token = expiry.strftime('%y%m%d')
    values = {}
    conflicts = set()
    if provider == 'alpaca_indicative':
        rows = ((k, (v or {}).get('latestQuote') or {}) for k, v in
                (payload.get('snapshots') or {}).items())
        decode = lambda q: quote(q.get('bp'), q.get('ap'), q.get('t'), q.get('t'))
    else:
        data = (payload.get('options') or {}).get('option') or []
        if isinstance(data, dict): data = [data]
        rows = ((q.get('symbol'), q) for q in data)
        decode = lambda q: quote(q.get('bid'), q.get('ask'), q.get('bid_date'), q.get('ask_date'))
    for raw, q in rows:
        key = contract_key(raw)
        if not key or key[:-15] != ticker or key[-15:-9] != dte_token:
            continue
        entry = decode(q)
        if key in values and values[key] != entry:
            conflicts.add(key)
        values[key] = entry
    return {k: v for k, v in values.items() if k not in conflicts}

def compare_exact(observed, reference, max_skew_seconds=5):
    """Reference tuples must be genuine, independent, timestamp-aligned quotes."""
    errors = []
    for key in observed.keys() & reference.keys():
        incoming, truth = observed[key], reference[key]
        if not incoming or not truth or not all(incoming[2:] + truth[2:]):
            continue
        if any(abs((a - b).total_seconds()) > max_skew_seconds
               for a, b in zip(incoming[2:], truth[2:])):
            continue
        errors.append((abs(incoming[0] - truth[0]), abs(incoming[1] - truth[1])))
    return {'paired': len(errors),
            'median_bid_error': statistics.median(e[0] for e in errors) if errors else None,
            'median_ask_error': statistics.median(e[1] for e in errors) if errors else None}

def read(url, params, headers):
    request = Request(url + '?' + urlencode(params), headers={'Accept':'application/json', **headers})
    with urlopen(request, timeout=7) as response:
        return json.load(response)

def run(provider, ticker, expiry, reference=None):
    start = time.monotonic()
    base = {'provider': provider, 'symbol': ticker, 'expiry': str(expiry)}
    if provider == 'alpaca_indicative':
        url = 'https://data.alpaca.markets/v1beta1/options/snapshots/' + ticker
        params = {'feed':'indicative', 'expiration_date':str(expiry), 'limit':1000}
        names = {'APCA-API-KEY-ID':'APCA_API_KEY_ID','APCA-API-SECRET-KEY':'APCA_API_SECRET_KEY'}
        configured = all(os.getenv(n) for n in names.values())
        headers = {h:os.environ[n] for h,n in names.items()} if configured else {}
    else:
        url = 'https://sandbox.tradier.com/v1/markets/options/chains'
        params = {'symbol':ticker, 'expiration':str(expiry), 'greeks':'false'}
        configured = bool(os.getenv('TRADIER_SANDBOX_TOKEN'))
        headers = {'Authorization':'Bearer ' + os.environ['TRADIER_SANDBOX_TOKEN']} if configured else {}
    if not configured:
        return {**base,'status':'missing_test_credentials'}
    try:
        payload = read(url, params, headers)
        vals = normalize(provider, payload, ticker, expiry)
        now = datetime.now(timezone.utc)
        ages = [(now-min(v[2:])).total_seconds() for v in vals.values() if v and all(v[2:])
                and max(v[2:]) <= now]
        return {**base, 'status':'ok' if vals else 'empty',
                'latency_s':round(time.monotonic()-start,3), 'unique_contracts':len(vals),
                'two_sided':sum(v is not None for v in vals.values()),
                'both_sides_aged_0_60s':sum(0 <= a <= 60 for a in ages),
                'median_quote_age_s':round(statistics.median(ages), 2) if ages else None,
                'partial_page':bool(payload.get('next_page_token')),
                'provider_data_is_verified_live':False,
                'accuracy':compare_exact(vals, reference) if reference else None}
    except HTTPError as exc:
        return {**base, 'status':'http_error', 'http_status':exc.code}
    except Exception as exc:
        return {**base, 'status':'request_error', 'error':type(exc).__name__}

def main():
    p = argparse.ArgumentParser()
    p.add_argument('expiry', type=date.fromisoformat)
    p.add_argument('--repeat', choices=(1,2,3), type=int, default=1)
    p.add_argument('--reference', help='Private JSON map: exact OCC symbol to bid, ask, bid_at, ask_at')
    args = p.parse_args()
    reference = None
    if args.reference:
        with open(args.reference, encoding='utf-8') as source:
            reference = {key: quote(row['bid'], row['ask'], row['bid_at'], row['ask_at'])
                         for k, row in json.load(source).items() if (key := contract_key(k))}
    for _ in range(args.repeat):
        for ticker in ('SPY','AAPL'):
            for provider in ('alpaca_indicative','tradier_sandbox'):
                print(json.dumps(run(provider, ticker, args.expiry, reference), sort_keys=True), flush=True)

if __name__=='__main__':
    main()

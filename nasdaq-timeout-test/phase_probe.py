import json, time, requests
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
ET=ZoneInfo('America/New_York')
CORE_TICKERS={'SPY','QQQ','IWM','GLD','SMH','XLF'}
def number(v,default=0):
 try:return float(v)
 except (ValueError,TypeError):return default
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Accept": "application/json,text/plain,*/*",
    "Accept-Language": "en-US,en;q=0.9",
}


def num(v):
    if v is None:
        return 0.0
    if isinstance(v, (int, float)):
        return number(v, 0.0)
    s = str(v).replace(",", "").replace("$", "").strip()
    if s in ("", "-", "--", "N/A", "n/a", "None"):
        return 0.0
    try:
        return number(s, 0.0)
    except Exception:
        return 0.0



def parse_nasdaq_rows(rows, today, max_days=0):
    out = []
    group_expiry = None
    for row in rows or []:
        group = row.get('expirygroup') or row.get('expiryGroup')
        if group:
            for fmt in ('%B %d, %Y','%b %d, %Y','%Y-%m-%d'):
                try: group_expiry = datetime.strptime(str(group).strip(),fmt).date(); break
                except ValueError: pass
        exp_raw = row.get("expiryDate") or row.get("expirationDate") or row.get("expiry")
        if not exp_raw and group_expiry:
            exp_raw = group_expiry.isoformat()
        if not exp_raw:
            continue
        exp = None
        for fmt in ("%m/%d/%Y", "%Y-%m-%d", "%m/%d/%y", "%b %d, %Y"):
            try:
                exp = datetime.strptime(str(exp_raw).strip(), fmt).date(); break
            except Exception:
                pass
        if not exp and group_expiry:
            try:
                short = datetime.strptime(str(exp_raw).strip(),'%b %d')
                if (short.month,short.day)==(group_expiry.month,group_expiry.day): exp=group_expiry
            except ValueError: pass
        if not exp or not 0 <= (exp-today).days <= max_days:
            continue
        strike = num(row.get("strike") or row.get("strikePrice"))
        if not strike:
            continue
        for side, prefix in (("call", "c_"), ("put", "p_")):
            bid = num(row.get(prefix+"Bid") or row.get(prefix+"bid"))
            ask = num(row.get(prefix+"Ask") or row.get(prefix+"ask"))
            last = num(row.get(prefix+"Last") or row.get(prefix+"last"))
            mid = (bid + ask) / 2 if bid > 0 and ask > 0 else last
            if mid <= 0:
                continue
            out.append({
                "side": side, "strike": strike, "bid": round(bid, 2), "ask": round(ask, 2),
                "mid": round(mid, 2), "last": round(last, 2),
                "volume": int(num(row.get(prefix+"Volume") or row.get(prefix+"volume"))),
                "oi": int(num(row.get(prefix+"Openinterest") or row.get(prefix+"OpenInterest") or row.get(prefix+"openInterest"))),
                "iv": 0, "delta": 0, "gamma": 0, "theta": None, "theta_available": False, "vega": 0,
                "expiry": exp.isoformat(), "dte": (exp-today).days, "source": "Nasdaq public chain", "contract_id": f"{exp.isoformat()}:{side}:{strike}",
                "option_timestamp": None, "greeks_verified": False,
            })
    return out



def probe(session, ticker):
    """One ordinary options request. Return only counts, status and timing."""
    started = time.monotonic()
    stage = 'before_headers'
    result = {'ticker': ticker, 'http_status': None}
    try:
        session.cookies.clear()
        with session.get(
            f'https://api.nasdaq.com/api/quote/{ticker}/option-chain',
            params={'assetclass': 'etf' if ticker in CORE_TICKERS else 'stocks', 'limit': '1000'},
            headers={**HEADERS, 'Referer': 'https://www.nasdaq.com/'},
            timeout=(8, 8), stream=True,
        ) as reply:
            result.update(http_status=reply.status_code,
                          headers_seconds=round(time.monotonic() - started, 2))
            stage = 'http_response'
            reply.raise_for_status()
            stage = 'body_read'
            payload = reply.content
            result.update(body_bytes=len(payload),
                          body_seconds=round(time.monotonic() - started, 2))
            stage = 'decode'
            packet = json.loads(payload)
            stage = 'shape'
            rows = ((packet.get('data') or {}).get('table') or {}).get('rows')
            if not isinstance(rows, list) or not rows:
                raise ValueError('empty or invalid options rows')
            stage = 'parse'
            options = parse_nasdaq_rows(rows, datetime.now(ET).date(), max_days=31)
            usable = sum(0 <= o['dte'] <= 7 and 0 < o['bid'] <= o['ask'] for o in options)
            result.update(stage='complete', rows=len(rows), parsed=len(options),
                          two_sided_0_7=usable, usable=bool(usable))
    except Exception as exc:
        result.update(stage=stage, error=type(exc).__name__, usable=False)
    result['elapsed_seconds'] = round(time.monotonic() - started, 2)
    return result


def main():
    with requests.Session() as session:
        results = []
        for ticker in ('SPY', 'AAPL'):
            result = probe(session, ticker)
            results.append(result)
            print(json.dumps(result, sort_keys=True), flush=True)
    return 0 if all(r['usable'] for r in results) else 1


if __name__ == '__main__':
    raise SystemExit(main())

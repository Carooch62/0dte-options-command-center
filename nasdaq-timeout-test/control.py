import json, random, time, threading, requests
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
ET=ZoneInfo('America/New_York')
HTTP_CLIENT=threading.local()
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



def request_json(url, *, timeout=8, **kwargs):
    if not hasattr(HTTP_CLIENT, 'session'):
        HTTP_CLIENT.session = requests.Session()
    session = HTTP_CLIENT.session
    for attempt in range(1):
        try:
            # Keep sockets warm without carrying provider cookies between requests.
            session.cookies.clear()
            r = session.get(url, timeout=timeout, **kwargs)
            r.raise_for_status()
            return r.json()
        except (requests.RequestException, ValueError) as exc:
            code = getattr(getattr(exc, 'response', None), 'status_code', None)
            if attempt == 0 or (code is not None and code != 429 and code < 500):
                raise
            time.sleep(min(2, .3 * 2 ** attempt + random.uniform(0, .2)))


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


def nasdaq_options(t):
    today = datetime.now(ET).date()
    data = request_json(f'https://api.nasdaq.com/api/quote/{t}/option-chain',
                        params={'assetclass':'etf' if t in CORE_TICKERS else 'stocks','limit':'1000'},
                        headers={**HEADERS,'Referer':'https://www.nasdaq.com/'})
    rows = ((data.get('data') or {}).get('table') or {}).get('rows')
    if not isinstance(rows,list) or not rows: raise ValueError('empty Nasdaq chain')
    opts = parse_nasdaq_rows(rows,today,max_days=31)
    for o in opts:
        o['contract_id'] = f"{t}:{o['expiry']}:{o['side']}:{o['strike']}"
    # This fallback may be paginated/incomplete, so empty is not proof of no expiry.
    return {'contracts':opts,'source':'Nasdaq public chain','timestamp':None,
            'status':'SUCCESS' if any(o['dte']==0 for o in opts) else 'EMPTY_UNVERIFIED'}


success = True
for ticker in ('SPY','AAPL'):
 start=time.monotonic()
 try:
  result=nasdaq_options(ticker); contracts=result['contracts']; success &= any(0<=o['dte']<=7 and 0<o['bid']<=o['ask'] for o in contracts); print(json.dumps({'ticker':ticker,'status':result['status'],'parsed':len(contracts),'two_sided_0_7':sum(0<=o['dte']<=7 and 0<o['bid']<=o['ask'] for o in contracts),'elapsed_s':round(time.monotonic()-start,2)}),flush=True)
 except Exception as e:
  success = False
  print(json.dumps({'ticker':ticker,'error':type(e).__name__,'elapsed_s':round(time.monotonic()-start,2)}),flush=True)


raise SystemExit(0 if success else 1)

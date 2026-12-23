"""Private/test-only Alpaca contract discovery. Emits no prices or rankings."""
import argparse, json, os, re
from datetime import date, datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo
from compare import contract_key, read

def discover(ticker, start, end, side, limit, fetch, target_strike=None, near_fraction=None):
    rows = {}
    pages = 0
    token = None
    seen = set()
    saw_snapshot = saw_in_window = False
    while pages < 4:
        page = fetch(token)
        pages += 1
        snaps = page.get('snapshots')
        if not isinstance(snaps, dict):
            raise ValueError('Alpaca response has no snapshot map')
        saw_snapshot |= bool(snaps)
        for raw in snaps:
            occ = contract_key(raw)
            if not occ or occ[:-15] != ticker or occ[-9] != ('C' if side == 'call' else 'P'):
                continue
            try:
                exp = datetime.strptime(occ[-15:-9], '%y%m%d').date()
            except ValueError:
                continue
            strike = Decimal(occ[-8:]).scaleb(-3)
            if not (start <= exp <= end and strike > 0):
                continue
            saw_in_window = True
            if near_fraction is None or abs(strike - target_strike) <= target_strike * near_fraction:
                rows[occ] = {'occ_symbol':occ, 'ticker':ticker, 'expiry':exp.isoformat(),
                             'side':side, 'strike':format(strike,'f')}
        token = page.get('next_page_token')
        if token is None or token == '':
            break
        if not isinstance(token, str) or not token.strip() or token in seen:
            raise ValueError('Unexpected pagination token')
        seen.add(token)
    contracts = sorted(rows.values(), key=lambda x:(x['expiry'],Decimal(x['strike'])))
    if target_strike is not None:
        contracts.sort(key=lambda x:(abs(Decimal(x['strike'])-target_strike), x['expiry'], Decimal(x['strike'])))
    # Only explain an empty scan-bound result. Never disclose excluded strikes,
    # quotes or counts, or infer that unobserved expirations are unavailable.
    reason = {}
    if near_fraction is not None and not contracts:
        reason['empty_reason'] = (
            'INCOMPLETE_PAGES' if token else
            'NO_SNAPSHOTS_RETURNED' if not saw_snapshot else
            'NO_VALID_IDENTITY_IN_WINDOW' if not saw_in_window else
            'OUTSIDE_STRIKE_BAND'
        )
    return {'format':'alpaca-discovery-only-v1','source':'alpaca_indicative',
            'research_only':True,'quote_verification':'robinhood_on_demand_required',
            'complete':not token and len(contracts)<=limit, 'identified':len(contracts),
            'contracts':contracts[:limit], **reason}

def main():
    p=argparse.ArgumentParser()
    p.add_argument('ticker')
    p.add_argument('side', choices=('call','put'))
    p.add_argument('window', choices=('same-day','1-7-days'))
    p.add_argument('--limit', choices=range(1,21), default=20, type=int)
    p.add_argument('--sample-near',type=Decimal,help='Pick one diagnostic identity near an illustrative strike; not a trading rank')
    a=p.parse_args()
    if a.sample_near is not None and (not a.sample_near.is_finite() or a.sample_near<=0):
        p.error('Expected positive finite sample strike')
    ticker=a.ticker.upper()
    if not re.fullmatch(r'[A-Z]{1,6}',ticker):
        p.error('Expected a U.S. stock or ETF root using letters only')
    key=os.getenv('APCA_API_KEY_ID')
    secret=os.getenv('APCA_API_SECRET_KEY')
    if not (key and secret):
        p.exit(2,'Alpaca Basic credentials are not configured for this test.\n')
    now=datetime.now(ZoneInfo('America/New_York')).date()
    start,end=(now,now) if a.window=='same-day' else (now+timedelta(days=1),now+timedelta(days=7))
    def fetch(token):
        params={'feed':'indicative','expiration_date_gte':start.isoformat(),
                'expiration_date_lte':end.isoformat(),'type':a.side,'limit':1000}
        if token:
            params['page_token']=token
        return read('https://data.alpaca.markets/v1beta1/options/snapshots/'+ticker,params,
                    {'APCA-API-KEY-ID':key,'APCA-API-SECRET-KEY':secret})
    try:
        print(json.dumps(discover(ticker,start,end,a.side,a.limit,fetch,a.sample_near),sort_keys=True))
    except Exception as exc:
        p.exit(1,'Provider request failed: '+type(exc).__name__+'\n')

if __name__=='__main__':
    main()


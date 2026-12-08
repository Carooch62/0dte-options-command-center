"""Separate public post-close evidence; never replaces scanner decisions or history."""
import argparse
import gzip
import json
import os
from zoneinfo import ZoneInfo
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone, timedelta
from pathlib import Path
from market_clock import session_info
from quality import parse_time

FIELDS=('ticker','price','price_source','bar_timestamp','bar_end','session_bar_count',
        'open_move','day_move','move_5m','recent_move','volume_ratio','volume_acceleration',
        'vwap','pattern_research','relative_volume_research')

def closing_window(now):
    info=session_info(now)
    close=parse_time(info['close_at'])
    if close is None:return None
    minutes=(now-close).total_seconds()/60
    return info if 20<=minutes<=65 else None

def capture_session(now, market_date=None):
    """Late recovery is explicit metadata, never a backdated observation."""
    eastern=ZoneInfo('America/New_York')
    today=now.astimezone(eastern).date()
    days=[date.fromisoformat(market_date)] if market_date else [today,today-timedelta(days=1)]
    for day in days:
        target=datetime(day.year,day.month,day.day,12,tzinfo=eastern)
        info=session_info(target)
        close=parse_time(info['close_at'])
        if close is None:continue
        age=(now-close).total_seconds()/60
        if 20<=age<=18*60:return info
    return None

def collect(data_dir='data', now=None, scan=None, market_date=None):
    now=now or datetime.now(timezone.utc)
    info=capture_session(now, market_date)
    if not info:return {'status':'OUTSIDE_CLOSING_CAPTURE_WINDOW'}
    data=Path(data_dir)
    day=info['market_date']
    path=data/'closing-evidence'/(day+'.json')
    prior=json.loads(path.read_text()) if path.exists() else None
    bucket=int(now.timestamp()//900)
    attempt_path=path.with_name(f'{day}-{bucket}.json')
    duplicate=prior if prior and (prior.get('status')=='FINAL_BARS_CAPTURED' or prior.get('attempt_bucket')==bucket) else None
    if duplicate is None and attempt_path.exists():
        duplicate=json.loads(attempt_path.read_text())
    if duplicate is not None:
        return {'status':'ALREADY_CAPTURED','market_date':day,
                'prior_status':duplicate['status'],'final_bars':duplicate['final_bars'],
                'expected':duplicate['expected'],'collected_at':duplicate['collected_at']}
    if prior is not None:
        # Compare retries against the original universe, not a later scan's selection.
        tickers=list(dict.fromkeys(row['ticker'] for row in prior['rows']))
        if len(tickers)!=prior['expected']:
            raise ValueError('Invalid saved closing cohort')
        source_scan_id=prior['source_scan_id']
        source_generated_at=prior['source_generated_at']
    else:
        source=json.loads((data/'market-dashboard.json').read_text()) if (data/'market-dashboard.json').exists() else {}
        # A later manual after-hours run may have replaced the displayed dashboard.
        # Recover only a recorded same-session intraday cohort, never its later knowledge.
        choices=[source]
        history=data/'scan-history.json'
        if history.exists():
            retained=json.loads(history.read_text())
            if not isinstance(retained,list):raise ValueError('Invalid retained scan history')
            choices.extend(retained)
        for archive in sorted((data/'archive'/info['market_date']/'scans').glob('*.json.gz')):
            with gzip.open(archive,'rt') as handle:choices.append(json.load(handle))
        eligible=[row for row in choices if parse_time(row.get('generated_at')) is not None
                  and parse_time(info['open_at'])<=parse_time(row['generated_at'])<parse_time(info['close_at'])]
        if not eligible:
            return {'status':'NO_SAME_SESSION_SOURCE'}
        source=max(eligible,key=lambda row:parse_time(row['generated_at']))
        tickers=list(dict.fromkeys(r['ticker'] for r in source.get('candidates',source.get('candidate_state',[])) if r.get('ticker')))
        source_scan_id=source.get('scan_id')
        source_generated_at=source['generated_at']
    if not tickers:raise ValueError('Empty closing source universe')
    if scan is None:
        from scanner import scan_one
        scan=scan_one
    on_time=closing_window(now)
    on_time=bool(on_time and on_time['market_date']==info['market_date'])
    evaluation_at=now if on_time else parse_time(info['close_at'])+timedelta(minutes=20)
    def one(ticker):
        try:row=scan(ticker,evaluation_at)
        except Exception:return {'ticker':ticker,'status':'SOURCE_UNAVAILABLE'}
        if not row:return {'ticker':ticker,'status':'SOURCE_UNAVAILABLE'}
        complete=parse_time(row.get('bar_end'))==parse_time(info['close_at'])
        return {**{k:row[k] for k in FIELDS if k in row},'ticker':ticker,'status':'FINAL_BAR_CAPTURED' if complete else 'FINAL_BAR_MISSING'}
    with ThreadPoolExecutor(max_workers=8) as pool:rows=list(pool.map(one,tickers))
    complete=sum(r['status']=='FINAL_BAR_CAPTURED' for r in rows)
    result={'format':'closing-research-evidence-v1','market_date':info['market_date'],
            'session_close_at':info['close_at'],'collected_at':now.isoformat(),
            'evaluation_at':evaluation_at.isoformat(),
            'collection_mode':'ON_TIME' if on_time else 'LATE_RECOVERY',
            'minutes_after_close':round((now-parse_time(info['close_at'])).total_seconds()/60,2),
            'source_scan_id':source_scan_id,'source_generated_at':source_generated_at,
            'attempt_bucket':bucket,'status':'FINAL_BARS_CAPTURED' if complete==len(tickers) else 'INCOMPLETE',
            'expected':len(tickers),'final_bars':complete,'rows':rows,
            'ranking_effect':'NONE','execution':False,
            'limitations':'Collected after close from public research sources. No option fills, pre-entry availability or tradable return is inferred. Missing final bars remain missing. Late recovery can include provider revisions and does not prove original availability; evaluation_at selects the historical session, not the collection time.'}
    path.parent.mkdir(parents=True,exist_ok=True)
    summary={k:result[k] for k in ('status','market_date','expected','final_bars','collected_at')}
    if prior is not None:
        # Never mix attempts or let a retry replace a known final bar with a missing one.
        def final_tickers(capture):
            return {row['ticker'] for row in capture['rows'] if row['status']=='FINAL_BAR_CAPTURED'}
        if not final_tickers(result) > final_tickers(prior):
            write_capture(attempt_path,result)
            return {**summary,'canonical_updated':False,'canonical_final_bars':prior['final_bars']}
        earlier=path.with_name(f"{day}-{prior['attempt_bucket']}.json")
        if not earlier.exists():
            write_capture(earlier,prior)
    write_capture(path,result)
    return {**summary,'canonical_updated':True}

def write_capture(path,result):
    temporary=path.with_suffix('.tmp')
    temporary.write_text(json.dumps(result,separators=(',',':'),allow_nan=False))
    temporary.replace(path)

def report(result):
    print(json.dumps(result))
    summary=os.environ.get('GITHUB_STEP_SUMMARY')
    if summary:
        with open(summary,'a') as handle:
            handle.write('## Closing evidence outcome\n\n```json\n'+json.dumps(result,indent=2)+'\n```\n\n'
                         'The publication step separately records whether a dated file was pushed.\n')

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--select-session',action='store_true')
    args=parser.parse_args()
    now=datetime.now(timezone.utc)
    if args.select_session:
        info=capture_session(now)
        if info:print(info['market_date'])
        return 0
    try:
        market_date=os.environ.get('CAPTURE_MARKET_DATE')
        # An explicitly blank output from session selection must not choose a different date later.
        result={'status':'OUTSIDE_CLOSING_CAPTURE_WINDOW'} if market_date=='' else collect(now=now,market_date=market_date)
    except Exception as error:
        report({'status':'COLLECTOR_ERROR','error_type':type(error).__name__})
        raise
    report(result)
    if result['status']=='ALREADY_CAPTURED':
        return int(result.get('prior_status')!='FINAL_BARS_CAPTURED')
    return int(result['status'] in ('INCOMPLETE','NO_SAME_SESSION_SOURCE'))

if __name__=='__main__':raise SystemExit(main())

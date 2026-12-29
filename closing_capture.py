"""Separate public post-close evidence; never replaces scanner decisions or history."""
import argparse
import gzip
import json
import os
from zoneinfo import ZoneInfo
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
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
    dates=[market_date] if market_date else [now.astimezone(ZoneInfo('America/New_York')).date().isoformat(),
                                             (now-timedelta(days=1)).astimezone(ZoneInfo('America/New_York')).date().isoformat()]
    for day in dates:
        target=datetime.fromisoformat(day+'T12:00:00-05:00')
        info=session_info(target)
        close=parse_time(info['close_at'])
        if close is None:continue
        age=(now-close).total_seconds()/60
        if 20<=age<=(7*24*60 if market_date else 18*60):return info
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
    if prior and (prior.get('status')=='FINAL_BARS_CAPTURED' or prior.get('attempt_bucket')==bucket):
        return {'status':'ALREADY_CAPTURED','market_date':day,'final_bars':prior['final_bars'],
                'prior_status':prior['status']}
    if prior and attempt_path.exists():
        return {'status':'ALREADY_ATTEMPTED','market_date':day,'final_bars':prior['final_bars']}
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
    if not eligible and prior is None:
        return {'status':'NO_SAME_SESSION_SOURCE'}
    def cohort(packet):
        return list(dict.fromkeys(r['ticker'] for r in packet.get('candidates',packet.get('candidate_state',[])) if r.get('ticker')))
    def save(file, evidence):
        temporary=file.with_suffix('.tmp')
        temporary.write_text(json.dumps(evidence,separators=(',',':'),allow_nan=False))
        temporary.replace(file)
    def reject(reason, evidence=None):
        receipt={'status':'RETRY_REJECTED','market_date':day,'reason':reason,
                 'collected_at':now.isoformat(),'attempt_bucket':bucket,
                 'canonical_final_bars':prior['final_bars']}
        save(attempt_path,{**receipt,'observation':evidence})
        return receipt
    if prior:
        tickers=[row['ticker'] for row in prior['rows']]
        if (prior.get('market_date')!=day or parse_time(prior.get('session_close_at'))!=parse_time(info['close_at'])
                or len(set(tickers))!=len(tickers) or len(tickers)!=prior['expected']):
            return reject('SESSION_OR_COHORT_MISMATCH')
        source=next((row for row in eligible if row.get('scan_id')==prior.get('source_scan_id')
                     and row['generated_at']==prior.get('source_generated_at') and cohort(row)==tickers),None)
        if source is None:return reject('ORIGINAL_SOURCE_OR_COHORT_UNAVAILABLE')
    else:
        source=max(eligible,key=lambda row:parse_time(row['generated_at']))
        tickers=cohort(source)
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
        return {**{k:row[k] for k in FIELDS if k in row},'status':'FINAL_BAR_CAPTURED' if complete else 'FINAL_BAR_MISSING'}
    with ThreadPoolExecutor(max_workers=8) as pool:rows=list(pool.map(one,tickers))
    complete=sum(r['status']=='FINAL_BAR_CAPTURED' for r in rows)
    result={'format':'closing-research-evidence-v1','market_date':info['market_date'],
            'session_close_at':info['close_at'],'collected_at':now.isoformat(),
            'evaluation_at':evaluation_at.isoformat(),
            'collection_mode':'ON_TIME' if on_time else 'LATE_RECOVERY',
            'minutes_after_close':round((now-parse_time(info['close_at'])).total_seconds()/60,2),
            'source_scan_id':source.get('scan_id'),'source_generated_at':source['generated_at'],
            'attempt_bucket':bucket,'status':'FINAL_BARS_CAPTURED' if complete==len(tickers) else 'INCOMPLETE',
            'expected':len(tickers),'final_bars':complete,'rows':rows,
            'ranking_effect':'NONE','execution':False,
            'limitations':'Collected after close from public research sources. No option fills, pre-entry availability or tradable return is inferred. Missing final bars remain missing. Late recovery can include provider revisions and does not prove original availability; evaluation_at selects the historical session, not the collection time.'}
    path.parent.mkdir(parents=True,exist_ok=True)
    # Keep earlier attempts with their original availability times.
    if prior:
        def exact(evidence):
            return {row['ticker']:row for row in evidence['rows']
                    if row['status']=='FINAL_BAR_CAPTURED'
                    and parse_time(row.get('bar_end'))==parse_time(info['close_at'])}
        previous,current=exact(prior),exact(result)
        if not current.keys()>previous.keys():
            return reject('NO_STRICT_COVERAGE_IMPROVEMENT',result)
        if any(current[ticker]!=row for ticker,row in previous.items()):
            return reject('VERIFIED_FINAL_ROW_CHANGED',result)
        if any(a.get('price_source') and b.get('price_source')
               and a['price_source']!=b['price_source'] for a,b in zip(prior['rows'],rows)):
            return reject('PRICE_SOURCE_CHANGED',result)
        attempt=path.parent/(info['market_date']+'-'+str(prior['attempt_bucket'])+'.json')
        if not attempt.exists():save(attempt,prior)
    save(path,result)
    return {k:result[k] for k in ('status','market_date','expected','final_bars','collected_at')}

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--market-date',default=os.environ.get('CAPTURE_MARKET_DATE') or None)
    args=parser.parse_args()
    result=collect(market_date=args.market_date)
    print(json.dumps(result))
    summary=os.environ.get('GITHUB_STEP_SUMMARY')
    if summary:
        with open(summary,'a') as handle:
            handle.write('## Closing evidence outcome\n\n```json\n'+json.dumps(result,indent=2)+'\n```\n\nWorkflow success alone does not mean final bars were captured.\n')
    # Incomplete collection is actionable; scheduled out-of-window skips are normal.
    if result['status'] in ('INCOMPLETE','NO_SAME_SESSION_SOURCE','RETRY_REJECTED','ALREADY_ATTEMPTED') or (args.market_date and result['status']=='OUTSIDE_CLOSING_CAPTURE_WINDOW'):raise SystemExit(1)
    if result['status']=='ALREADY_CAPTURED' and result['prior_status']!='FINAL_BARS_CAPTURED':raise SystemExit(1)

if __name__=='__main__':main()

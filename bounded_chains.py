"""Bound the option-chain stage without waiting on provider threads at shutdown."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
import tempfile

# Healthy four-worker batches normally finish well before this; leave time
# for validation/publication instead of spending the whole five-minute budget.
OPTION_DEADLINE_SECONDS = 90

def worker(folder, fetch, *, retry=None):
    tickers=json.loads((folder/'tickers.json').read_text())
    def one(index, ticker, request):
        (folder/f'{index}.started').touch()
        result=request(ticker)
        temporary=folder/f'{index}.tmp'
        temporary.write_text(json.dumps(result,allow_nan=False,separators=(',',':')))
        temporary.replace(folder/f'{index}.json')
        return result.get('retry_deferred') is True
    with ThreadPoolExecutor(max_workers=4) as pool:
        first=[pool.submit(one,index,ticker,fetch) for index,ticker in enumerate(tickers)]
        # Keep the original ordering and the same subprocess deadline for both passes.
        pending=[index for index,future in enumerate(first) if future.result()]
        if retry is not None:
            second=[pool.submit(one,index,tickers[index],retry) for index in pending]
            for future in second:
                future.result()

def collect(rows, enrich, command, *, seconds=OPTION_DEADLINE_SECONDS):
    with tempfile.TemporaryDirectory(prefix='option-deadline-') as path:
        folder=Path(path)
        (folder/'tickers.json').write_text(json.dumps([row['ticker'] for row in rows]))
        expired=False
        try:
            # run() kills and reaps the child on timeout, including its stuck
            # provider threads. Unexpected exits still fail the scan normally.
            subprocess.run([*command,path],timeout=seconds,check=True)
        except subprocess.TimeoutExpired:
            expired=True
        counts={'expired':expired,'limit_seconds':seconds,'selected':len(rows),
                'completed':0,'interrupted':0,'not_started':0}
        for index,row in enumerate(rows):
            result=folder/f'{index}.json'
            if result.is_file():
                observation=json.loads(result.read_text())
                if observation.pop('retry_deferred',False):
                    counts['timeouts_without_retry_result']=counts.get('timeouts_without_retry_result',0)+1
                enrich(row,observation)
                counts['completed']+=1
            elif not expired:
                raise ValueError('Option worker exited without a selected result')
            elif (folder/f'{index}.started').exists():
                enrich(row,{'contracts':[],'source':'Options provider deadline exceeded','timestamp':None,
                            'status':'SOURCE_FAILURE','errors':['OPTION_DEADLINE_INTERRUPTED']})
                row['chain_stop_reason']='OPTION_DEADLINE_INTERRUPTED'
                counts['interrupted']+=1
            else:
                # Never claim an unstarted chain was empty or attempted.
                row['chain_stop_reason']='OPTION_DEADLINE_NOT_STARTED'
                counts['not_started']+=1
        return counts

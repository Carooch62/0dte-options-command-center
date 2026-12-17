"""Bound the isolated option stage without waiting on provider threads at shutdown."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
import tempfile

# Healthy four-worker batches normally finish well before this; leave time
# for validation/publication instead of spending the whole five-minute budget.
OPTION_DEADLINE_SECONDS = 90

def worker(folder, fetch):
    tickers=json.loads((folder/'tickers.json').read_text())
    def one(index, ticker):
        (folder/f'{index}.started').touch()
        result=fetch(ticker)
        temporary=folder/f'{index}.tmp'
        temporary.write_text(json.dumps(result,allow_nan=False,separators=(',',':')))
        temporary.replace(folder/f'{index}.json')
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures=[pool.submit(one,index,ticker) for index,ticker in enumerate(tickers)]
        for future in futures:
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
                enrich(row,json.loads(result.read_text()))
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

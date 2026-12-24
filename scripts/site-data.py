"""Generate the read-only browser dataset from the archived laboratory evidence."""
from pathlib import Path
import csv,json,sys

source=Path(sys.argv[1])
def rows(p, fields):
    with (source/p).open() as f:
        return [{k:(v if k in {'group','sync','engine','workload'} else float(v)) for k,v in r.items() if k in fields.split()} for r in csv.DictReader(f)]
trials=rows('reports/BENCHMARK_RESULTS.csv','group engine workload clients keys value_bytes depth workers sync rate_target trial seconds success errors timeouts p50_us p95_us p99_us p999_us ops_s')
assert len(trials)==324 and sum(t['success'] for t in trials)==328879597
capacity=[]
for build in ['p7compare','release']:
    for i in range(1,6):
        capacity.extend(dict(r,build=build,trial=i) for r in rows(f'raw_results/capacity/{build}-{i}.csv','keys wal_ms snapshot_ms peak_kb restored_kb'))
result=dict(trials=trials,capacity=capacity,lag=rows('raw_results/lag.csv','sample visible_ms'))
Path('demo/assets/bench.json').write_text(json.dumps(result,separators=(',',':')))

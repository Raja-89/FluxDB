from matrix import *
# Each 60-second window imposes a finite offered load. Reject a candidate
# if fewer than 99% complete on schedule, p99 exceeds 5ms or any call fails.
for target in (10000,20000,40000,60000,80000):
 try:
  run('sustain','80r',n=8,keys=10000,size=64,depth=1,rate=target,secs=60,reps=1)
  row=json.loads((R/'bench.jsonl').read_text().splitlines()[-1])
  if row['group']!='sustain':
   row=next(x for x in reversed([json.loads(s) for s in (R/'bench.jsonl').read_text().splitlines()]) if x['group']=='sustain')
  passed=not row['errors'] and row['ops_s']>=.99*target and row['p99_us']<=5000
  print('RATE GATE',target,'PASS' if passed else 'FAIL',flush=True)
  # Preserve the complete rate matrix even if a step misses only its latency goal.
  if row['errors'] or row['ops_s']<.90*target:break
 except Exception:traceback.print_exc();break

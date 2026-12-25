from matrix import *
import lab,gateway
phase=sys.argv[1]
if phase=='p7':
 lab.ROOT=gateway.ROOT=Path(os.environ['OLD'])
os.environ['FLUX_DEV']='1'
for rate in [60000,70000,80000,90000,100000]:
 for rep in range(1,6):
  run(phase+'rate'+str(rep),'80r',rate=rate,secs=60)
os.sched_setaffinity(0, [int(x) for x in os.getenv('SHORT_CPUS','6,7,8,9,10,11').split(',')])
for depth in [1,8,32]:run(phase+'pipe','80r',depth=depth,reps=5)
run(phase+'active',n=1000,reps=5)
for engine in ['flux','replica']:run(phase+'pair','80r',engine=engine,reps=5)
for policy in ['always','everysec']:run(phase+'sync','set',sync=policy,reps=5)
run(phase+'http','get',keys=1000,n=4,engine='http',reps=5)
if phase=='p8':
 os.environ['LATENCY_HISTOGRAM']='0'
 run('p8off','80r',reps=5)
 os.environ.pop('LATENCY_HISTOGRAM')
 import secrets
 os.environ['FLUX_DEV']='0'
 os.environ['WRITE_TOKEN']=secrets.token_hex(24)
 os.environ['READ_TOKEN']=secrets.token_hex(24)
 orig=http
 import matrix
 matrix.http=lambda p,m,path:orig(p,m,path,headers={'Authorization':'Bearer '+os.environ['READ_TOKEN']})
 run('p8auth','get',keys=1000,n=4,engine='http',reps=5)

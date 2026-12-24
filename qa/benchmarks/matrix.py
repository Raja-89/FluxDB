from reference import *
from gateway import api,http
import psutil,math
hist=R/'histograms';hist.mkdir(exist_ok=True)
def resource_data(pid):
 p=psutil.Process(pid);c=p.cpu_times();io=p.io_counters()
 tasks=Path(f'/proc/{pid}/task')
 switches=0
 for t in tasks.iterdir():
  try:switches+=sum(int(line.split()[1]) for line in (t/'status').read_text().splitlines() if 'ctxt_switches' in line)
  except FileNotFoundError:pass
 return (c.user+c.system,io.read_bytes,io.write_bytes,switches)
def drive(p,n,keys,size,depth,mode,secs,rate,seed,name):
 args=[B/os.getenv('DRIVER','driver'),p,n,keys,size,depth,mode,secs,rate,seed,hist/(name+'.csv')]
 print(' '.join(map(str,args)),flush=True)
 r=subprocess.run(list(map(str,args)),capture_output=True,timeout=secs+30)
 if r.returncode:raise RuntimeError(str(r.stderr))
 return json.loads(r.stdout)
def http_run(p,clients,secs,name):
 deadline=clock()+secs;start=clock()
 def one(i):
  samples=[];errors=to=0
  while clock()<deadline:
   begin=clock()
   try:check(http(p,'GET','/v1/keys/k'+str(i%1000)),(200,b'v'*64));samples.append((clock()-begin)*1e6)
   except TimeoutError:errors+=1;to+=1
   except Exception:errors+=1
  return samples,errors,to
 with ThreadPoolExecutor(clients) as pool:res=list(pool.map(one,range(clients)))
 elapsed=clock()-start
 samples=sorted(t for x,e,to in res for t in x);errors=sum(e for x,e,to in res);timeouts=sum(to for x,e,to in res)
 with open(hist/(name+'.csv'),'w') as f:
  print('us,batches',file=f)
  for t in samples:print(f'{round(t,3)},1',file=f)
 return dict(seconds=elapsed,attempts=len(samples)+errors,success=len(samples),errors=errors,timeouts=timeouts,tx=None,rx=None,get_count=len(samples),hits=len(samples),min_client_ops=min(len(s) for s,e,t in res),mean_us=statistics.mean(samples),max_us=max(samples),**{f'p{q}_us':samples[math.ceil(len(samples)*(q if q!=999 else 99.9)/100)-1] for q in [50,90,95,99,999]})
def run(group,mode='get',n=8,keys=10000,size=64,depth=1,workers=4,sync='everysec',engine='flux',reps=1,secs=2,rate=0):
 safe()
 label=f'{group}-{engine}-{mode}-{n}-{keys}-{size}-{depth}-{workers}-{sync}-{rate}'
 print('START',label,flush=True)
 with ExitStack() as stack:
  if engine=='redis':
   t=clock();p,proc=stack.enter_context(redis(sync));startup=1000*(clock()-t);workers=1
  else:
   d=stack.enter_context(DB(MAX_BYTES=128<<20,WORKERS=workers,SYNC=sync))
   p=d.port;proc=d.proc;startup=d.ms
  payload=b'v'*size
  step=min(500,524288//size)
  for i in range(0,keys,step):
   args=[('SET',f'k{k}',payload) for k in range(i,min(i+step,keys))]
   check(send(p,args),[b'OK']*len(args))
  if engine=='replica':
   peer=stack.enter_context(DB(PRIMARY='127.0.0.1',PRIMARY_PORT=p,MAX_BYTES=128<<20))
   wait(lambda:peer.info()['keys']==keys)
  if engine=='http':hp,gateway=stack.enter_context(api(d))
  if engine!='redis':check(d.info()['keys'],keys)
  def trial(t,i,name):
   if engine=='http':return http_run(hp,n,t,name)
   return drive(p,n,keys,size,depth,mode,t,rate,32000+i,name)
  warm=trial(.5,0,label+'-warm');print('WARM',warm,flush=True)
  for i in range(1,reps+1):
   safe();name=label+'-'+str(i)
   before=resource_data(proc.pid)
   result=trial(secs,i,name)
   after=resource_data(proc.pid)
   cpu,reads,writes,switches=[b-a for a,b in zip(before,after)]
   st=stats(proc.pid)
   lag=None
   if engine=='replica':lag=max(0,d.info()['offset']-peer.info()['offset'])
   if mode=='incr':
    check(int(d('GET','counter')),warm['success']+result['success']);warm['success']+=result['success']
   if engine!='redis':
    check(d.info()['evictions'],0)
    if (d.path/'flux.wal').stat().st_size>250<<20:d('SAVE')
   row=dict(id=name,group=group,engine=engine,workload=mode,clients=n,keys=keys,value_bytes=size,depth=depth,workers=workers,sync=sync,rate_target=rate,trial=i,startup_ms=startup,**result)
   elapsed=row['seconds'];row.update(ops_s=row['success']/elapsed,attempts_s=row['attempts']/elapsed,error_pct=100*row['errors']/max(1,row['attempts']),timeout_pct=100*row['timeouts']/max(1,row['attempts']),cpu_pct=cpu/elapsed*100,rss_kb=st['VmRSS'],peak_kb=st['VmHWM'],threads=st['Threads'],fds=st['fds'],disk_read=reads,disk_write=writes,context_switches=switches,wire_mib_s=(row['tx']+row['rx'])/elapsed/1048576 if row['tx'] else None,replica_gap=lag)
   with open(R/'bench.jsonl','a') as f:print(json.dumps(row),file=f)
   print('RESULT',name,round(row['ops_s']),row['p99_us'],row['errors'],flush=True)
   if row['errors']:break
def attempt(*args,**opts):
 try:run(*args,**opts)
 except Exception as e:
  traceback.print_exc()
  with open(R/'bench-failures.log','a') as f:print(args,opts,str(e),file=f)
if __name__=='__main__':
 for n in [1,2,4,8,16,32,64,100,250,500,1000]:
  attempt('clients',n=n,reps=5 if n in [1,8,32,1000] else 1)
 for mode in ['get','set','90r','80r','50r','churn','incr','ttl','hot','miss']:
  attempt('workload',mode,reps=5 if mode in ['get','80r','set'] else 1)
 for size in [16,64,256,1024,4096,16384,65536]:
  attempt('payload',keys=1000,size=size)
 for k in [1000,10000,100000]:attempt('dataset',keys=k)
 for w in [1,2,4,8]:attempt('workers','80r',n=32,workers=w,reps=5)
 for policy in ['os','everysec','always']:attempt('policy','set',sync=policy,reps=5)
 for engine in ['flux','replica','redis']:attempt('paired','80r',engine=engine,reps=5)
 for engine in ['flux','http']:attempt('gateway','get',keys=1000,n=4,engine=engine,reps=5)
 for depth in [1,8,32]:attempt('pipeline','80r',depth=depth,reps=5)
 for rate in [5000,10000,20000,40000,60000]:attempt('paced','80r',rate=rate,reps=5,secs=4)

from lab import *
import psutil,math
seconds=int(sys.argv[1]) if len(sys.argv)>1 else 1800
assert 1<=seconds<=86400
def run():
 with DB(MAX_BYTES=1048576,SHARDS=1,SNAPSHOT_SEC=30,WORKERS=2) as d,DB(PRIMARY='127.0.0.1',PRIMARY_PORT=d.port,SHARDS=1,MAX_BYTES=1048576,WORKERS=1) as peer,conn(d.port) as idle,open(R/'endurance.csv','x') as f,ThreadPoolExecutor(2) as clients:
  wait(lambda:peer.info()['heartbeat_ms']>=0)
  cpu=psutil.Process(d.proc.pid);cpu.cpu_percent(); visibility=[]
  start=clock();nextlog=0;last=start;count=0;lat=[];idle_time=None;old=0
  w=csv.writer(f);w.writerow('seconds ops rate batch_p99_ms rss_kb peak_kb fds threads keys evictions lag disk_bytes peer_kb batch_p50_ms batch_p95_ms batch_p999_ms cpu_pct errors wal_bytes checkpoint_us sync_count visibility_ms'.split())
  while clock()-start<seconds:
   a=[]
   for j in range(25):
    k=str((count*25+j)%5000);v=str(count)+'x'*60
    a.extend([('SET',k,v,'EX',1 if j%3==0 else 60),('GET',k),('DEL','old'+k),('EXISTS',k)])
   t=clock();out=d.pipe(a);lat.append((clock()-t)*1000)
   check(out,[b'OK',v.encode(),0,1]*25);count+=1
   if clock()-start>=nextlog:
    # Verify the final non-expiring-within-this-window value on fresh client connections.
    checks=[clients.submit(d,'GET',k) for _ in range(2)]
    for future in checks:check(future.result(),v.encode())
    visibility.append(wait(lambda:peer('GET',k)==v.encode()))
    safe();info=d.info();p=stats(d.proc.pid);pr=stats(peer.proc.pid)
    total=sum(x.stat().st_size for x in d.path.iterdir() if x.is_file() and x.name!='flux.tmp')
    assert total<128<<20 and p['VmRSS']<262144 and pr['VmRSS']<262144 and p['fds']<100
    now=clock();w.writerow([round(now-start,3),count*100,round((count-old)*100/(now-last),2),round(sorted(lat)[int(.99*len(lat))],3),p['VmRSS'],p['VmHWM'],p['fds'],p['Threads'],info['keys'],info['evictions'],info['offset']-peer.info()['offset'],total,pr['VmRSS'],*[round(sorted(lat)[math.ceil(q*len(lat))-1],3) for q in (.50,.95,.999)],cpu.cpu_percent(),info['failed_total'],info['wal_bytes'],info['snapshot_us'],info['sync_total'],visibility[-1]]);f.flush()
    check(info['failed_total'],0)
    old=count;last=now;lat=[];nextlog+=10
   if idle_time==None and clock()-start>295:
    import select
    if select.select([idle],[],[],0)[0]:check(idle.recv(1),b'');idle_time=clock()-start
   time.sleep(max(0,.1-(clock()-t)))
  elapsed=clock()-start
  wait(lambda:peer.info()['offset']==d.info()['offset'])
  check(peer('GET',k),v.encode());check(d('SAVE'),b'OK')
  check(d.stop(),0);d.start();check(d('GET',k),v.encode())
  if seconds>=330:assert idle_time and 299<idle_time<320
  return dict(reference_checks=len(visibility),max_visibility_ms=max(visibility),elapsed=elapsed,operations=count*100,idle_close_s=idle_time,rate=count*100/elapsed,final=d.info())
case('S01','Sustained churn, TTL, eviction, idle timeout, checkpoints and replication',run)

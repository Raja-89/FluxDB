from lab import *
def dataset():
 with DB(MAX_BYTES=512<<20,WORKERS=2) as d,open(R/'capacity.csv','w') as f:
  w=csv.writer(f);w.writerow('keys payload_B empty_kb filled_kb peak_kb logical_bytes wal_bytes wal_ms snapshot_bytes snapshot_ms restored_kb bytes_per_key'.split())
  empty=stats(d.proc.pid)['VmRSS'];last=0
  for total in [1000,10000,100000,1000000]:
   safe()
   def fill():
    for i in range(0,total,500):
     if i%50000==0:safe()
     check(d.pipe([('SET',k,f'{k:016d}') for k in range(i,i+500)]),[b'OK']*500)
   def verify():
    check(d.info()['keys'],total);check(d.info()['evictions'],0)
    for i in range(0,total,500):
     check(d.pipe([('GET',k) for k in range(i,i+500)]),[f'{k:016d}'.encode() for k in range(i,i+500)])
   fill();check(d.info()['keys'],total)
   st=stats(d.proc.pid);size=(d.path/'flux.wal').stat().st_size
   d.stop(True);d.start();wal=d.ms;verify()
   check(d('SAVE'),b'OK');snap=(d.path/'flux.snap').stat().st_size
   peak=stats(d.proc.pid)['VmHWM'];d.stop();d.start();verify()
   rss=stats(d.proc.pid)['VmRSS']
   w.writerow([total,16,empty,st['VmRSS'],max(peak,st['VmHWM'],stats(d.proc.pid)['VmHWM']),d.info()['bytes'],size,round(wal,3),snap,round(d.ms,3),rss,round((rss-empty)*1024/total,2)]);f.flush()
   # Start the next scale from a fresh directory so its WAL is independent.
   if total!=1000000:
    d.stop();d.path=d.path/str(total);d.start();empty=stats(d.proc.pid)['VmRSS']
  return dict(verified=total,peak_kb=peak,snapshot_ms=d.ms,wal_ms=wal)
def sockets():
 with DB(MAX_CLIENTS=1800) as d:
  time.sleep(.2);out=[stats(d.proc.pid)]
  with ExitStack() as stack:
   for i in range(1000):
    s=stack.enter_context(conn(d.port));s.sendall(b'PING\n');check(s.recv(7),b'+PONG\r\n')
   out.append(stats(d.proc.pid))
  wait(lambda:stats(d.proc.pid)['fds']==out[0]['fds'])
  out.append(stats(d.proc.pid));return out
case('L01','1000 simultaneous PING connections and cleanup',sockets)
case('L02','Four dataset sizes through one million, full WAL and snapshot comparison',dataset)

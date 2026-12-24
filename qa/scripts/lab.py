import os,sys,time,json,socket,subprocess,tempfile,shutil,traceback,random,resource,signal,statistics,csv
from pathlib import Path
from contextlib import ExitStack,contextmanager
from concurrent.futures import ThreadPoolExecutor
Q=Path(__file__).resolve().parents[1]; ROOT=Q.parent; B=Path(os.environ['B']); R=Q/'raw_results'
sys.path.insert(0,str(ROOT))
from flux import read,encode,command,CommandError
clock=time.monotonic
def port():
 with socket.socket() as s:
  s.bind(('127.0.0.1',0));return s.getsockname()[1]
def conn(p):return socket.create_connection(('127.0.0.1',p),8)
def wait(fn,seconds=10):
 start=clock()
 while clock()-start<seconds:
  try:
   if fn():return round((clock()-start)*1000,3)
  except (OSError,CommandError):pass
  time.sleep(.01)
 raise TimeoutError(str(fn))
def check(x,y):
 if x!=y:raise AssertionError(f'actual={str(x)[:160]} expected={str(y)[:160]}')
def limits():
 resource.setrlimit(resource.RLIMIT_CORE,(0,0))
 resource.setrlimit(resource.RLIMIT_FSIZE,(512<<20,512<<20))
 resource.setrlimit(resource.RLIMIT_NOFILE,(4096,4096))
 if os.getenv('BUILD','release') in ('release','debug','cov'):
  resource.setrlimit(resource.RLIMIT_AS,(1536<<20,1536<<20))
def safe():
 if shutil.disk_usage(B).free<4<<30 or int(Path('/proc/meminfo').read_text().split('MemAvailable:')[1].split()[0])<1500000:raise RuntimeError('resource guard')
def stats(pid):
 p=Path('/proc')/str(pid)
 x={k:int(v.split()[0]) for k,v in [z.split(':',1) for z in (p/'status').read_text().splitlines()] if k in ('VmRSS','VmHWM','Threads')}
 x['fds']=len(list((p/'fd').iterdir()));return x
class DB:
 def __init__(self,path=None,listen=None,**opts):
  safe();self.tmp=tempfile.TemporaryDirectory(dir=B);self.path=Path(path or self.tmp.name)
  self.port=listen or port();self.opts=opts;self.start()
 def start(self):
  env=dict(os.environ,BIND='127.0.0.1',PORT=str(self.port),DATA_DIR=str(self.path),EXPECTED_DB_ID='',PRIMARY='',SYNC='everysec',MAX_BYTES='67108864',MAX_CLIENTS='2048',WORKERS='4',SHARDS='16',SNAPSHOT_SEC='0')
  env.update({k:str(v) for k,v in self.opts.items()})
  t=clock()
  with open(R/(os.getenv('RUN','suite')+'-server.log'),'ab') as log:
   self.proc=subprocess.Popen([B/os.getenv('BUILD','release')/'fluxdb'],env=env,stdout=log,stderr=log,preexec_fn=limits)
  def ready():
   if self.proc.poll()!=None:raise RuntimeError(f'start exit {self.proc.returncode}')
   return self('PING')==b'PONG'
  try:wait(ready,30)
  except: self.stop();raise
  self.ms=(clock()-t)*1000
 def __call__(self,*a):return command(*a,host='127.0.0.1',port=self.port)
 def info(self):return json.loads(self('INFO'))
 def pipe(self,args):
  with conn(self.port) as c,c.makefile('rb') as f:
   c.sendall(b''.join(encode(*a) for a in args));return [read(f) for _ in args]
 def stop(self,kill=False):
  if self.proc.poll() is None:
   self.proc.kill() if kill else self.proc.terminate()
   try:self.proc.wait(10)
   except subprocess.TimeoutExpired:self.proc.kill();self.proc.wait();raise
  return self.proc.returncode
 def __enter__(self):return self
 def __exit__(self,*a):self.stop();self.tmp.cleanup()
def case(id,title,fn):
 t=clock();status='PASS'
 try:detail=fn()
 except Exception as e:
  traceback.print_exc();status='FAIL';detail=str(e)[:500]
 event=dict(id=id,title=title,status=status,seconds=round(clock()-t,4),detail=detail)
 print(json.dumps(event),flush=True)
 with open(R/(os.getenv('RUN','suite')+'.jsonl'),'a') as f:print(json.dumps(event),file=f)

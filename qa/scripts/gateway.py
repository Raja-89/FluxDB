from lab import *
from http.client import HTTPConnection
def http(p,method='GET',path='/',body=None,headers=None):
 c=HTTPConnection('127.0.0.1',p,timeout=8)
 try:
  c.request(method,path,body,headers or {});r=c.getresponse();return r.status,r.read()
 finally:c.close()
@contextmanager
def api(d):
 p=port();env=dict(os.environ,HTTP_PORT=str(p),DB_HOST='127.0.0.1',DB_PORT=str(d.port),HTTP_BIND='127.0.0.1',REPLICA_HOST='')
 with open(R/(os.getenv('RUN','suite')+'-http.log'),'ab') as f:
  proc=subprocess.Popen([sys.executable,ROOT/'api.py'],env=env,stdout=f,stderr=f,preexec_fn=limits)
  try:
   wait(lambda:http(p,'GET','/health')[0]==200)
   yield p,proc
  finally:proc.terminate();proc.wait(5)

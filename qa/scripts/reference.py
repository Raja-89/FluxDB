from lab import *
@contextmanager
def redis(policy='everysec'):
 p=port()
 with tempfile.TemporaryDirectory(dir=B) as tmp,open(R/'redis.log','ab') as log:
  proc=subprocess.Popen(['redis-server','--port',str(p),'--bind','127.0.0.1','--save','','--dir',tmp,'--appendonly','yes','--appendfsync',{'os':'no'}.get(policy,policy),'--maxmemory','256mb','--maxmemory-policy','noeviction','--daemonize','no','--protected-mode','yes'],stdout=log,stderr=log,preexec_fn=limits)
  try:
   wait(lambda:command('PING',host='127.0.0.1',port=p)==b'PONG')
   yield p,proc
  finally:
   proc.terminate();proc.wait(10)
def send(p,ops):
 with conn(p) as c,c.makefile('rb') as f:
  c.sendall(b''.join(encode(*a) for a in ops))
  return [read(f) for a in ops]

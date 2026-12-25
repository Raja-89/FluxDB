"""Compare 5 repetitions per telemetry mode. Use the same primary and driver settings."""
from matrix import *
import threading, secrets
import matrix
os.environ.update(FLUX_DEV='0',READ_TOKEN=secrets.token_hex(32),WRITE_TOKEN=secrets.token_hex(32))
base = matrix.DB
from contextlib import contextmanager
@contextmanager
def monitored(**options):
 with base(**options) as d, api(d) as (p,worker):
  stop=threading.Event()
  def watch():
   samples=[]
   while not stop.is_set():
    code,body=http(p,'GET','/metrics',headers={'Authorization':'Bearer '+os.environ['READ_TOKEN']})
    check(code,200)
    assert b'fluxdb_request_duration_seconds_count' in body
    samples.append(clock())
    stop.wait(1)
   return samples
  with ThreadPoolExecutor(1) as pool:
   task=pool.submit(watch)
   try:yield d
   finally:
    stop.set();samples=task.result()
    assert len(samples)>=10
    print('SCRAPES',len(samples))
for i in range(5):
 for step in range(3):
  mode=['minimal','hist','scraped'][(step+i)%3]
  os.environ['LATENCY_HISTOGRAM']='0' if mode=='minimal' else '1'
  matrix.DB=monitored if mode=='scraped' else base
  run(mode+str(i),'80r',secs=10)

from lab import *
for policy in ['everysec','always']:
 for shards in [1,16]:
  print(policy,shards,flush=True)
  with open(R/'locks-server.log','a') as f:print(policy,shards,file=f)
  with DB(SYNC=policy,SHARDS=shards) as d:
   def worker(i):
    for j in range(20):check(d.pipe([('SET',f'{i}-{k}',k) for k in range(50)]),[b'OK']*50)
   with ThreadPoolExecutor(16) as pool:list(pool.map(worker,range(16)))
   check(d.info()['keys'],800);print(d.info())

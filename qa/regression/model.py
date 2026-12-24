from reference import *
def exercise(n,seed,compare=False):
 rng=random.Random(seed);state={};history=[];before=clock()
 with ExitStack() as stack:
  d=stack.enter_context(DB(MAX_BYTES=128<<20))
  ref=stack.enter_context(redis())[0] if compare else None
  for batch in range(0,n,500):
   ops=[];expected=[]
   for j in range(500):
    key='k'+str(rng.randrange(8192))
    cmd=rng.choice(['SET','GET','GET','DEL','EXISTS','INCR','EX','SET'])
    args=[cmd,key]
    if cmd in ('SET','EX'):
     state[key]=str(rng.randint(-5000,5000)).encode();args=['SET',key,state[key]]
     if cmd=='EX':args+=['EX',600]
     v=b'OK'
    elif cmd=='GET':v=state.get(key)
    elif cmd=='DEL':v=int(state.pop(key,None)!=None)
    elif cmd=='EXISTS':v=int(key in state)
    else:
     v=int(state.get(key,0))+1;state[key]=str(v).encode()
    expected.append(v);ops.append(args)
   result=d.pipe(ops);other=send(ref,ops) if ref else expected
   if result!=expected or other!=expected:
    i=next(i for i in range(500) if result[i]!=expected[i] or other[i]!=expected[i])
    err=dict(seed=seed,index=batch+i,command=repr(ops[i]),expected=repr(expected[i]),actual=repr(result[i]),redis=repr(other[i]),history=history+[repr(ops[:i+1])],state=repr(state))
    (R/f'mismatch-{seed}.json').write_text(json.dumps(err))
    raise AssertionError(str(err)[:400])
   history=[repr(ops)]
  for start in range(0,8192,256):
   ops=[('GET','k'+str(k)) for k in range(start,start+256)]
   expected=[state.get(k) for cmd,k in ops];check(d.pipe(ops),expected)
   if ref:check(send(ref,ops),expected)
  check(d.info()['keys'],len(state));check(d.info()['evictions'],0)
  return dict(seed=seed,n=n,remaining=len(state),redis=bool(ref),seconds=round(clock()-before,4))
for i,n in enumerate([1000,10000,100000,1000000]):
 seed=[401,1229,90417,654321][i]
 case('D0'+str(i+1),f'{n} deterministic model operations plus final full sweep',lambda:exercise(n,seed))
case('D05','100k paired RESP operations against disposable Redis with AOF',lambda:exercise(100000,78901,True))

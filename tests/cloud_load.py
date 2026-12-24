"""A fixed 48-operation loopback smoke load. No retries or rate-limit bypass."""
from http.cookiejar import CookieJar
import json
import re
import ssl
import statistics
import sys
import time
import urllib.request as http

url, cert = sys.argv[1:]
assert re.fullmatch("https://127[.]0[.]0[.]1:[0-9]+", url)
ctx = ssl.create_default_context(cafile=cert)
clients = [http.build_opener(http.ProxyHandler({}), http.HTTPSHandler(context=ctx),
                            http.HTTPCookieProcessor(CookieJar())) for _ in range(2)]
for client in clients:
    assert client.open(url+"/", timeout=4).status == 200
latency = []
start = time.monotonic()
for i in range(48):
    time.sleep(.54)
    write = i % 4 < 2
    value = str(i % 2) * 128
    args = ["SET", "sample", value] if write else ["GET", "sample"]
    req = http.Request(url+"/play", json.dumps({"args":args}).encode(),
                       {"X-Flux-Demo":"1", "Content-Type":"application/json"})
    then = time.monotonic()
    result = json.load(clients[i % 2].open(req, timeout=5))
    latency.append((time.monotonic()-then)*1000)
    assert result["result"] == ("OK" if write else value)
print(json.dumps(dict(operations=48, writes=24, sessions=2, elapsed_s=time.monotonic()-start,
                      median_ms=statistics.median(latency), p95_ms=sorted(latency)[45],
                      max_ms=max(latency), errors=0)))

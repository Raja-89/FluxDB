"""Run against a disposable local instance with its own TLS certificate."""
import http.cookiejar
import json
import re
import ssl
import sys
import time
import urllib.error
import urllib.request

base, cert = sys.argv[1:]
assert re.fullmatch(r"https://127\.0\.0\.1:[0-9]+", base)
client = urllib.request.build_opener(
    urllib.request.ProxyHandler({}),
    urllib.request.HTTPSHandler(context=ssl.create_default_context(cafile=cert)),
    urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
)


def request(path, args=None, code=200, header=True):
    time.sleep(.52)
    payload = json.dumps({"args": args}, ensure_ascii=False).encode() if args else None
    headers = {"X-Flux-Demo": "1", "Content-Type": "application/json"} if header else {}
    try:
        response = client.open(urllib.request.Request(base+path, payload, headers), timeout=5)
    except urllib.error.HTTPError as exc:
        response = exc
    assert response.status == code, (path, response.status, code)
    data = response.read()
    if args and code in (200, 400):
        assert not re.search(rb"play-[a-f0-9]{32}-", data)
        return json.loads(data)


request("/play", ["PING"], 429)
request("/")
request("/play", ["PING"], 403, header=False)
for path in ("/v1/play", "/stats", "/metrics", "/info", "/assets/app.py"):
    request(path, code=404)
print("PASS verified TLS, session and header required, private routes unavailable")
for args in (["SET", "test", "x", "EX", "121"], ["GET", "../a"],
             ["SET", "test", "é"*65], ["INFO"], ["SYNC"], ["DEMO_SHARD", "a"]):
    assert request("/play", args, 400)["rows"] == []
for i in range(12):
    data = request("/play", ["SET", str(i), "é"*64])
    assert len(data["rows"]) == i+1 and all(0 <= r["shard"] < 16 for r in data["rows"])
assert "12 keys" in request("/play", ["INCR", "extra"], 400)["error"]
assert request("/play", ["SET", "1", "42"])["result"] == "OK"
assert request("/play", ["INCR", "1"])["result"] == "43"
assert len(request("/play", ["REFRESH"])["rows"]) == 12
assert not request("/play", ["RESET"])["rows"]
assert request("/play", ["GET", "1"])["result"] is None
print("PASS value, lifetime, verb, key and namespace limits, full refresh, update at capacity, reset")

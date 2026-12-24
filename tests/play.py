"""Exercise just the isolated TLS demo, including two independent cookie jars."""
from http.cookiejar import CookieJar
import json
import os
import ssl
import sys
import time
import urllib.request as http
from urllib.error import HTTPError

base = sys.argv[1]
ctx = ssl.create_default_context(cafile=os.environ["DEMO_CERT"])


def browser():
    return http.build_opener(http.ProxyHandler({}), http.HTTPSHandler(context=ctx),
                             http.HTTPCookieProcessor(CookieJar()))


def play(client, action, slot="fruit", expected=200):
    data = json.dumps(dict(action=action, slot=slot)).encode()
    request = http.Request(base+"/play", data, {"X-Flux-Demo":"1", "Content-Type":"application/json"})
    try:
        response = client.open(request, timeout=4)
    except HTTPError as error:
        response = error
    assert response.code == expected, (response.code, expected)
    return json.load(response)


a, b = browser(), browser()
for client in (a, b):
    for _ in range(40):
        try:
            response = client.open(base+"/", timeout=3)
            assert b"FluxDB" in response.read()
            header = response.headers["Set-Cookie"]
            assert all(x in header for x in ("Secure","HttpOnly","SameSite=Strict"))
            break
        except OSError:
            time.sleep(.2)
    else:
        raise RuntimeError("demo unavailable")
assert play(a, "PUT") == {"stored":True}
assert play(a, "GET") == "Mango"
assert play(b, "GET") == "Key absent"
assert play(a, "DELETE") == {"deleted":1}
play(a, "SAVE", expected=400)
play(a, "GET", "../stats", expected=400)
for path in ("/metrics", "/info", "/v1/keys/name"):
    try:
        a.open(base+path, timeout=3)
        raise AssertionError("unexpected route")
    except HTTPError as exc:
        assert exc.code == 404
print("PASS verified TLS, secure cookies, independent namespaces, sample CRUD, admin and monitoring isolation")

# Allow the reverse proxy burst bucket to recover, then verify quota and expiration separately.
time.sleep(2)
assert play(b, "PUT") == {"stored":True}
begin = time.monotonic()
# Session A has consumed one page and five POST requests.
for i in range(34):
    time.sleep(.56)
    assert play(a, "GET") == "Key absent"
time.sleep(.6)
assert "quota" in play(a, "GET", expected=429)
print("PASS application quota after 40 requests")
assert play(b, "GET") == "Mango"
time.sleep(max(0, 122-(time.monotonic()-begin)))
assert play(b, "GET") == "Key absent"
print("PASS independent session value expired after 120 seconds")

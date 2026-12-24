"""Isolated operational checks. Every service binds an ephemeral loopback port."""
import hashlib
import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from http.client import HTTPConnection
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from flux import command, encode, read, CommandError

BIN = str(Path(sys.argv[1]).resolve())
ENV = {k: v for k, v in os.environ.items() if k in
       ("PATH", "LD_LIBRARY_PATH", "ASAN_OPTIONS", "TSAN_OPTIONS", "UBSAN_OPTIONS", "PYTHONPATH")}
ENV.update(FLUXDB_BIN=BIN, PYTHONDONTWRITEBYTECODE="1", SNAPSHOT_SEC="0", SYNC="always")


def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait(fn):
    for _ in range(150):
        try:
            if fn():
                return
        except (OSError, CommandError):
            pass
        time.sleep(.04)
    raise AssertionError("readiness timeout")


@contextmanager
def live(args, **env):
    proc = subprocess.Popen(args, env=dict(ENV, **env), stderr=subprocess.PIPE)
    try:
        yield proc
    finally:
        proc.terminate()
        proc.wait(8)
        log = proc.stderr.read()
        assert all(token.encode() not in log for token in (ro, rw))
        assert proc.returncode == 0, log[-400:]


def refuse(args, **env):
    p = subprocess.run(args, env=dict(ENV, **env), capture_output=True, timeout=5)
    assert p.returncode != 0 and ro.encode() not in p.stderr and rw.encode() not in p.stderr


def request(path, status, token=None, method="GET", data=None):
    conn = HTTPConnection("127.0.0.1", web, timeout=4)
    try:
        conn.request(method, path, data, {"Authorization": "Bearer " + token} if token else {})
        response = conn.getresponse()
        body = response.read()
        assert response.status == status, (path, response.status, status)
        return body
    finally:
        conn.close()


def db(*args):
    return command(*args, host="127.0.0.1", port=native)


def storage(*args, fail=False):
    result = subprocess.run([sys.executable, ROOT/"scripts/storage.py", *args],
                            env=ENV, capture_output=True, timeout=12)
    assert (result.returncode != 0) == fail, result.stderr
    return result.stdout


def rejected(*args):
    try:
        db(*args)
    except (CommandError, OSError):
        return
    raise AssertionError("unexpected success")


def run(base):
    path, backup, copy = (base/n for n in ("primary", "backup", "restore"))
    auth = base/"read"
    auth.write_text(ro+"\n")
    server = dict(DATA_DIR=str(path), PORT=str(native))
    gateway = [sys.executable, ROOT/"api.py"]
    config = dict(HTTP_PORT=str(web), DB_PORT=str(native), READ_TOKEN_FILE=str(auth),
                  WRITE_TOKEN=rw, HTTP_BYTES="64", HTTP_CLIENTS="2", HTTP_TIMEOUT="2")
    refuse(gateway)
    refuse(gateway, FLUX_DEV="1", HTTP_BIND="0.0.0.0")
    refuse(gateway, READ_TOKEN=rw, WRITE_TOKEN=rw)
    refuse(gateway, READ_TOKEN=ro, **config)
    for key, value in (("BIND", "0.0.0.0"), ("MAX_KEY", "0"), ("MAX_INPUT", "1"),
                       ("MAX_OUTPUT", "20"), ("MAX_PIPELINE", "0"), ("WRITE_SEC", "-1")):
        refuse([BIN], **server, **{key: value})
    print("O01 PASS safe startup and invalid configurations")
    with live(gateway, **config):
        wait(lambda: request("/health", 200))
        request("/ready", 503)
        with live([BIN], **server, MAX_KEY="12", MAX_VALUE="16", MAX_REQUEST="256",
                  MAX_INPUT="256", MAX_PIPELINE="2", READ_SEC="1", IDLE_SEC="2",
                  MAX_REPLICA_BUFFER="64"):
            wait(lambda: db("PING") == b"PONG")
            request("/ready", 200)
            url = "/v1/keys/name"
            for route in ("/stats", "/info", "/metrics", url):
                request(route, 401)
                request(route, 401, secrets.token_hex(32))
            request(url, 403, ro, "PUT", b"wrong")
            request(url, 200, rw, "PUT", b"right")
            request(url, 403, ro, "DELETE")
            request(url, 413, rw, "PUT", b"x"*80)
            assert request(url, 200, ro) == b"right"
            request(url, 200, rw, "DELETE")
            request(url, 404, ro)
            request("/save", 404, rw, "DELETE")
            print("O02 PASS authenticated roles and protected routes")
            with socket.create_connection(("127.0.0.1", web)) as a, socket.create_connection(("127.0.0.1", web)) as b:
                a.sendall(b"GET /")
                b.sendall(b"GET /")
                time.sleep(.12)
                with socket.create_connection(("127.0.0.1", web), timeout=2) as busy:
                    assert b"503" in busy.recv(128)
            time.sleep(.1)
            request("/ready", 200)
            print("O03 PASS bounded HTTP admission and cleanup")
            before = json.loads(db("INFO"))
            db("SET", "test", "yes")
            assert db("GET", "test") == b"yes"
            assert db("GET", "missing") is None
            rejected("SET", "test", "x"*17)
            rejected("SET", "x"*13, "x")
            rejected("SET", "test", "x"*300)
            after = json.loads(db("INFO"))
            assert after["get_total"]-before["get_total"] == 2
            assert after["set_total"]-before["set_total"] == 3
            assert after["failed_total"]-before["failed_total"] == 3
            assert after["wal_written_bytes_total"] > before["wal_written_bytes_total"]
            assert db("GET", "test") == b"yes"
            metrics = request("/metrics", 200, ro)
            assert b'le="+Inf"' in metrics and b'fluxdb_gateway_errors_total' in metrics
            assert ro.encode() not in metrics and b"yes" not in metrics
            print("O04 PASS exact counters, histogram, no mutation on rejection")
            with socket.create_connection(("127.0.0.1", native), timeout=5) as c, c.makefile("rb") as f:
                c.sendall(encode("INCR", "seq")*25)
                assert [read(f) for _ in range(25)] == list(range(1,26))
                c.sendall(b"*3\r\n")
                assert c.recv(1) == b""
            with socket.create_connection(("127.0.0.1", native), timeout=5) as c:
                assert c.recv(1) == b""
            rejected("SYNC", "-", "0", "V2")
            assert json.loads(db("INFO"))["timeouts_total"] >= 2
            print("O05 PASS ordered backpressure, partial and idle deadlines, replica limit")
            storage("backup", path, backup, fail=True)
            db("SET", "ttl", b"\0bytes", "EX", 180)
            db("SAVE")
            db("INCR", "seq")
            info = json.loads(db("INFO"))
            deadline = time.time()+db("TTL","ttl")
        request("/health", 200)
        request("/ready", 503)
        request(url, 503, ro)
        start = time.monotonic()
        identity = info["db_id"]
        assert identity.encode() in storage("inspect", path)
        storage("backup", path, backup)
        storage("verify", backup)
        storage("restore", backup, copy)
        storage("restore", backup, copy, fail=True)
        for i in range(2):
            t = time.monotonic()
            with live([BIN], DATA_DIR=str(copy), PORT=str(native), EXPECTED_DB_ID=identity):
                wait(lambda: db("PING") == b"PONG")
                print("restart_ms", round((time.monotonic()-t)*1000,3))
                request("/ready", 200)
                now = json.loads(db("INFO"))
                assert now["keys"] == info["keys"] == 3 and now["db_id"] == identity
                assert db("GET","seq")==b"26" and db("GET","test")==b"yes"
                assert db("GET","ttl")==b"\0bytes" and abs(time.time()+db("TTL","ttl")-deadline)<2
                if not i:
                    print("backup-through-verified-read_ms", round((time.monotonic()-start)*1000,3))
        print("O06 PASS liveness, readiness, stopped backup, TTL, identity, WAL and restart")
        for name in ("flux.meta", "flux.snap", "flux.wal"):
            f = backup/name
            data = f.read_bytes()
            f.unlink()
            storage("verify", backup, fail=True)
            f.write_bytes(data[:-1])
            storage("verify", backup, fail=True)
            storage("inspect", backup, fail=True)
            assert f.read_bytes() == data[:-1]
            f.write_bytes(data)
        storage("verify", backup)
        print("O07 PASS missing and damaged files refused without repair")
    with live([BIN], **server, MAX_OUTPUT="4096", LATENCY_HISTOGRAM="0"):
        wait(lambda: db("PING") == b"PONG")
        db("SET", "wide", "a"*5000)
        rejected("GET","wide")
        assert db("PING")==b"PONG" and "latency_inf" not in json.loads(db("INFO"))
        print("O08 PASS output budget and optional histogram")


native, web = port(), port()
ro, rw = secrets.token_hex(32), secrets.token_hex(32)
with tempfile.TemporaryDirectory() as directory:
    run(Path(directory))

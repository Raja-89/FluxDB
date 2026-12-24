import concurrent.futures
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from flux import command, encode, read, CommandError


def available():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def eventually(check, limit=8):
    deadline = time.monotonic() + limit
    while time.monotonic() < deadline:
        try:
            if check():
                return
        except (OSError, CommandError):
            pass
        time.sleep(.05)
    raise AssertionError("timeout waiting for expected state")


primary, replica, http = available(), available(), available()
children = []


def launch(port, path, **extra):
    env = dict(os.environ, DATA_DIR=str(path), PORT=str(port), SYNC="always",
               BIND="127.0.0.1", PRIMARY="", EXPECTED_DB_ID="", SNAPSHOT_SEC="0", WORKERS="3")
    env.update(extra)
    proc = subprocess.Popen([sys.argv[1]], env=env)
    children.append(proc)
    eventually(lambda: command("PING", port=port) == b"PONG")
    return proc


def db(*args):
    return command(*args, port=primary)


def peer(*args):
    return command(*args, port=replica)


def test(base):
    path = base / "main"
    server = launch(primary, path)
    # No second same-user process may join the listener, even with a fresh data path.
    duplicate = subprocess.run([sys.argv[1]], env=dict(os.environ,
        PORT=str(primary), DATA_DIR=str(base / "other"), PRIMARY="", EXPECTED_DB_ID="",
        BIND="127.0.0.1", WORKERS="2"), capture_output=True, timeout=4)
    assert duplicate.returncode != 0 and b"listener" in duplicate.stderr
    assert db("PING") == b"PONG"
    identity = json.loads(db("INFO"))["db_id"]
    assert len(identity) == 36
    value = b"\x00test\r\n" * 6000
    with socket.create_connection(("127.0.0.1", primary), 3) as sock, sock.makefile("rb") as f:
        batch = encode("SET", "binary", value) + encode("GET", "binary") + b"EXISTS binary\n"
        for i in range(0, len(batch), 337):
            sock.sendall(batch[i:i+337])
        assert [read(f), read(f), read(f)] == [b"OK", value, 1]
        sock.sendall(encode("GET", "binary") * 40)
        assert all(read(f) == value for _ in range(40))
    for bad in [("SET","a","b","EX",0), ("INCR","binary"), ("GET",), ("BAD",)]:
        try:
            db(*bad)
            raise AssertionError("accepted invalid input")
        except CommandError:
            pass
    with concurrent.futures.ThreadPoolExecutor(12) as pool:
        results = list(pool.map(lambda _: db("INCR","counter"), range(120)))
        assert sorted(results) == list(range(1,121))
    db("SET","ttl","9","EX",2)
    assert db("INCR","ttl") == 10 and db("TTL","ttl") >= 0
    assert db("SAVE") == b"OK"
    db("SET","after","wal")
    server.kill()
    server.wait()
    with (path / "flux.wal").open("ab") as wal:
        wal.write(b"100 123\npartial")
    server = launch(primary, path)
    assert json.loads(db("INFO"))["db_id"] == identity
    assert db("GET","after") == b"wal" and db("GET","counter") == b"120"
    assert db("GET","binary") == value
    launch(replica, base / "peer", PRIMARY="127.0.0.1", PRIMARY_PORT=str(primary))
    eventually(lambda: peer("GET","binary") == value)
    try:
        peer("DEL","after")
        raise AssertionError("writable replica")
    except CommandError as err:
        assert "READONLY" in str(err)
    assert db("DEL","after") == 1
    eventually(lambda: peer("GET","after") is None)
    eventually(lambda: db("GET","ttl") is None and peer("GET","ttl") is None)
    server.terminate()
    server.wait(5)
    server = launch(primary, path, SNAPSHOT_SEC="1")
    db("SET","new","reconnected")
    eventually(lambda: peer("GET","new") == b"reconnected")
    api = subprocess.Popen([sys.executable, str(ROOT / "api.py")], env=dict(os.environ,
        FLUX_DEV="1", DB_PORT=str(primary), DB_HOST="127.0.0.1", HTTP_BIND="127.0.0.1", HTTP_PORT=str(http)))
    children.append(api)
    def request(path, method="GET", body=None):
        req = urllib.request.Request(f"http://127.0.0.1:{http}"+path, data=body, method=method)
        with urllib.request.urlopen(req, timeout=3) as r:
            return r.read()
    eventually(lambda: b"ok" in request("/health"))
    assert b"FluxDB" in request("/")
    assert json.loads(request("/stats"))["role"] == "primary"
    assert b"fluxdb_keys" in request("/metrics")
    request("/v1/keys/a%20b?ex=30","PUT",value)
    assert request("/v1/keys/a%20b") == value
    assert json.loads(request("/v1/keys/a%20b","DELETE"))["deleted"] == 1
    eventually(lambda: (path / "flux.wal").stat().st_size == 0)
    server.terminate()
    assert server.wait(5) == 0
    snap = path / "flux.snap"
    snap.write_bytes(snap.read_bytes()[:-1])
    damaged = subprocess.run([sys.argv[1]], env=dict(os.environ, DATA_DIR=str(path), PORT=str(primary)),timeout=4)
    assert damaged.returncode != 0


with tempfile.TemporaryDirectory() as d:
    try:
        test(Path(d))
    finally:
        for proc in reversed(children):
            if proc.poll() is None:
                proc.terminate()
                proc.wait(5)

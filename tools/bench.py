"""Local, isolated benchmark. Reports end-to-end batch latency, including queueing."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, ExitStack
import math
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("build", type=Path)
parser.add_argument("--clients", type=int, default=8)
parser.add_argument("--batches", type=int, default=500)
parser.add_argument("--depth", type=int, default=32)
parser.add_argument("--idle", type=int, default=0)
parser.add_argument("--compare", action="store_true")
args = parser.parse_args()
if min(args.clients, args.batches, args.depth) < 1:
    parser.error("positive counts required")


@contextmanager
def server(mode, workers, shards):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        addr = s.getsockname()
    with tempfile.TemporaryDirectory() as tmp:
        env = dict(os.environ, PORT=str(addr[1]), DATA_DIR=tmp, WORKERS=str(workers),
                   SHARDS=str(shards), SYNC="everysec", PRIMARY="", TRANSPORT=mode,
                   BIND="127.0.0.1", SNAPSHOT_SEC="0")
        binary = "baseline" if mode in ("blocking","threads") else "fluxdb"
        proc = subprocess.Popen([args.build / binary], env=env, stdout=subprocess.DEVNULL)
        try:
            for _ in range(100):
                try:
                    with socket.create_connection(addr, 1):
                        break
                except OSError:
                    time.sleep(.02)
            time.sleep(.1)
            yield addr, proc.pid
        finally:
            proc.terminate()
            proc.wait(10)


def rss(pid):
    line = next(x for x in Path(f"/proc/{pid}/status").read_text().splitlines() if x.startswith("VmHWM:"))
    return int(line.split()[1]) / 1024


def run(mode, workers, shards):
    with server(mode, workers, shards) as (addr, pid):
        def batch(i):
            start = time.perf_counter_ns()
            with socket.create_connection(addr, 10) as sock:
                sock.sendall(requests[i % len(requests)])
                data = sock.recv(len(expected), socket.MSG_WAITALL)
                if data != expected:
                    raise RuntimeError("incorrect pipeline response")
            return (time.perf_counter_ns()-start)/1e6
        requests = [(f"SET k{i} abcdefgh\r\nGET k{i}\r\n".encode() * args.depth) for i in range(256)]
        expected = b"+OK\r\n$8\r\nabcdefgh\r\n" * args.depth
        with ThreadPoolExecutor(args.clients) as pool:
            list(pool.map(batch, range(50)))
            start = time.perf_counter()
            latency = sorted(pool.map(batch, range(args.batches)))
            duration = time.perf_counter()-start
        p99 = latency[math.ceil(.99*len(latency))-1]
        print(f"{mode} workers={workers} shards={shards} {2*args.depth*args.batches/duration:,.0f} ops/s "
              f"batch p99={p99:.3f} ms peak RSS={rss(pid):.1f} MiB",flush=True)


if args.compare:
    for mode, workers in [("blocking",1), ("threads",1), ("epoll",1), ("epoll",4)]:
        run(mode,workers,1)
run("epoll",4,16)
if args.idle:
    with server("epoll",4,16) as (addr,pid), ExitStack() as stack:
        connections = [stack.enter_context(socket.create_connection(addr,5)) for _ in range(args.idle)]
        time.sleep(2)
        for sock in connections:
            sock.sendall(b"PING\r\n")
        for sock in connections:
            if sock.recv(7,socket.MSG_WAITALL) != b"+PONG\r\n":
                raise RuntimeError("lost connection")
        print(f"{len(connections)} idle sockets verified, peak RSS={rss(pid):.1f} MiB")

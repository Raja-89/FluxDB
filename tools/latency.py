"""Single-client persistent GET round trips over loopback, with response checks."""
import argparse
import math
from pathlib import Path
import os
import socket
import subprocess
import tempfile
import time

p = argparse.ArgumentParser(description=__doc__)
p.add_argument("binary", type=Path)
p.add_argument("--count", type=int, default=20000)
args = p.parse_args()
with tempfile.TemporaryDirectory() as tmp:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        addr = s.getsockname()
    env = dict(os.environ, PORT=str(addr[1]), DATA_DIR=tmp, BIND=addr[0], PRIMARY="")
    proc = subprocess.Popen([args.binary], env=env)
    try:
        for attempt in range(100):
            try:
                client = socket.create_connection(addr, timeout=3)
                break
            except OSError:
                time.sleep(.02)
        else:
            raise RuntimeError("startup failed")
        with client:
            client.sendall(b"SET test abcdefgh\r\n")
            assert client.recv(5,socket.MSG_WAITALL) == b"+OK\r\n"
            samples = []
            for i in range(args.count + 500):
                start = time.perf_counter_ns()
                client.sendall(b"GET test\r\n")
                response = client.recv(14, socket.MSG_WAITALL)
                elapsed = time.perf_counter_ns()-start
                if response != b"$8\r\nabcdefgh\r\n":
                    raise RuntimeError("unexpected response")
                if i >= 500:
                    samples.append(elapsed)
            samples.sort()
            for q in (.5,.95,.99):
                print(f"p{int(q*100)} {samples[math.ceil(q*len(samples))-1]/1e6:.4f} ms")
    finally:
        proc.terminate()
        proc.wait(5)

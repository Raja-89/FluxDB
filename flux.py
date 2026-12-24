#!/usr/bin/env python3
"""Minimal RESP client and interactive shell."""
import argparse
import os
import shlex
import socket
import sys


class CommandError(Exception):
    pass


def encode(*args):
    parts = [f"*{len(args)}\r\n".encode()]
    for arg in args:
        b = arg if isinstance(arg, bytes) else str(arg).encode()
        parts.extend([f"${len(b)}\r\n".encode(), b, b"\r\n"])
    return b"".join(parts)


def read(stream):
    line = stream.readline(1024)
    if not line.endswith(b"\r\n"):
        raise ConnectionError("incomplete response")
    kind, value = line[:1], line[1:-2]
    if kind == b"-":
        raise CommandError(value.decode())
    if kind == b":":
        return int(value)
    if kind == b"+":
        return value
    if kind != b"$":
        raise ConnectionError("invalid response")
    size = int(value)
    if size == -1:
        return None
    result = stream.read(size)
    if stream.read(2) != b"\r\n":
        raise ConnectionError("truncated value")
    return result


def command(*args, host=None, port=None):
    addr = (host or os.getenv("DB_HOST", "127.0.0.1"), port or int(os.getenv("DB_PORT", 6380)))
    with socket.create_connection(addr, timeout=4) as conn, conn.makefile("rb") as stream:
        conn.sendall(encode(*args))
        return read(stream)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--host")
    parser.add_argument("--port", type=int)
    parser.add_argument("args", nargs=argparse.REMAINDER)
    opts = parser.parse_args()
    while True:
        try:
            args = opts.args or shlex.split(input("flux> "))
            if not args:
                continue
            if args[0].lower() in ("quit", "exit"):
                break
            value = command(*args, host=opts.host, port=opts.port)
            print("(nil)" if value is None else value.decode(errors="replace") if isinstance(value, bytes) else value)
        except (KeyboardInterrupt, EOFError):
            break
        except (CommandError, OSError, ValueError) as exc:
            print(exc, file=sys.stderr)
            if opts.args:
                sys.exit(1)
        if opts.args:
            break

#!/usr/bin/env python3
"""Linux offline backup, verification, inspection and new-directory restore."""
import argparse
import fcntl
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

FILES = ("flux.meta", "flux.snap", "flux.wal")


def digests(directory):
    result = {}
    for name in FILES:
        path = directory / name
        if path.is_symlink() or not path.is_file():
            raise ValueError("Missing or unsafe " + name)
        h = hashlib.sha256()
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1048576), b""):
                h.update(chunk)
        result[name] = h.hexdigest()
    return result


def validate(path):
    subprocess.run([os.getenv("FLUXDB_BIN", "build/fluxdb"), "--verify"],
                   env=dict(os.environ, DATA_DIR=str(path), PRIMARY=""), check=True)


def sync(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def run(args):
    source = args.source.resolve(strict=True)
    lock = os.open(source, os.O_DIRECTORY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        expected = digests(source)
        if args.action in ("verify", "restore"):
            index = source / "SHA256.json"
            if index.is_symlink() or json.loads(index.read_bytes()) != expected:
                raise ValueError("Backup digest mismatch")
        # Verify on a private copy while holding the original directory lock.
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            for name in FILES:
                shutil.copyfile(source / name, path / name)
            if digests(path) != expected:
                raise ValueError("Source changed during copy")
            validate(path)
            if args.action in ("backup", "restore"):
                dest = args.destination
                if source == dest.resolve() or source in dest.resolve().parents:
                    raise ValueError("Destination must be outside source")
                dest.mkdir(mode=0o700, exist_ok=False)
                try:
                    for name in FILES:
                        shutil.copyfile(path / name, dest / name)
                        sync(dest / name)
                    if digests(dest) != expected:
                        raise ValueError("Destination digest mismatch")
                    if args.action == "backup":
                        index = dest / "SHA256.json"
                        index.write_text(json.dumps(expected, sort_keys=True))
                        sync(index)
                    sync(dest)
                    sync(dest.parent)
                except BaseException:
                    # Never remove existing storage or unrelated files.
                    for name in (*FILES, "SHA256.json"):
                        (dest / name).unlink(missing_ok=True)
                    dest.rmdir()
                    raise
    finally:
        os.close(lock)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("inspect", "backup", "verify", "restore"))
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path, nargs="?")
    args = parser.parse_args()
    if bool(args.destination) != (args.action in ("backup", "restore")):
        parser.error("Only backup and restore require a new destination")
    try:
        run(args)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        raise SystemExit(f"Offline operation refused: {exc}")

"""Startup-only configuration. Secrets are never echoed."""
import hmac
import ipaddress
import os
from pathlib import Path


def limit(name, default, high):
    value = int(os.getenv(name, default))
    if not 1 <= value <= high:
        raise SystemExit(f"Invalid {name}")
    return value


def secret(name):
    path = os.getenv(name + "_FILE")
    raw = os.getenv(name)
    if path and raw:
        raise SystemExit("Choose one secret source per role")
    value = Path(path).read_bytes().rstrip(b"\r\n") if path else (raw or "").encode()
    if not 32 <= len(value) <= 256 or any(c < 33 or c > 126 for c in value):
        raise SystemExit(f"Missing or invalid {name} (32–256 visible ASCII bytes required)")
    return value


BIND = os.getenv("HTTP_BIND", "127.0.0.1")
DEV = os.getenv("FLUX_DEV", "0") == "1"
if not ipaddress.ip_address(BIND).is_loopback:
    if DEV or os.getenv("ALLOW_PRIVATE_BIND") != "1":
        raise SystemExit("Non-loopback gateway requires authentication and ALLOW_PRIVATE_BIND=1")
PORT = limit("HTTP_PORT", 8080, 65535)
CLIENTS = limit("HTTP_CLIENTS", 32, 512)
TIMEOUT = limit("HTTP_TIMEOUT", 5, 60)
MAX_BODY = limit("HTTP_BYTES", 1000000, 1000000)
if not DEV:
    READ, WRITE = secret("READ_TOKEN"), secret("WRITE_TOKEN")
    if hmac.compare_digest(READ, WRITE):
        raise SystemExit("Distinct role credentials required")


def role(headers):
    if DEV:
        return "write"
    fields = headers.get_all("Authorization", [])
    if len(fields) != 1:
        return None
    auth = fields[0].encode("latin1")
    read = hmac.compare_digest(auth, b"Bearer " + READ)
    write = hmac.compare_digest(auth, b"Bearer " + WRITE)
    return "write" if write else "read" if read else None

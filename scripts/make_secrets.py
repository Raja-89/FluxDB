"""Create disposable Compose secrets once, without writing tokens to stdout."""
import os
import secrets
import sys
from pathlib import Path

root = Path(sys.argv[1] if len(sys.argv) > 1 else "secrets")
root.mkdir(mode=0o700)
for name in ("read", "write", "grafana"):
    path = root/name
    with path.open("x") as f:
        f.write(secrets.token_hex(32)+"\n")
    # Compose bind-mounts each individual file to distinct container UIDs.
    # The enclosing directory on the host is owner-only.
    os.chmod(path, 0o444)

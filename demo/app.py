"""Bounded portfolio adapter. The browser never receives a gateway credential."""
import http.client
import json
import os
import re
import secrets
import signal
import threading
import time
import mimetypes
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PAGE = Path(__file__).with_name("index.html").read_bytes()
TOKEN = Path(os.environ["WRITE_TOKEN_FILE"]).read_text().strip()
if not re.fullmatch(r"[a-f0-9]{64}", TOKEN):
    raise SystemExit("Use the generated demo credential file")
HOST = os.getenv("API_HOST", "api")
PORT = int(os.getenv("API_PORT", "8080"))
SESSIONS = {}
LOCK = threading.Lock()
SLOTS = ("fruit", "planet", "city")
SAMPLES = ("Mango", "Saturn", "Jaipur")


class Session:
    def __init__(self):
        self.until = time.monotonic() + 600
        self.left = 40
        self.prefix = "play-" + secrets.token_hex(16) + "-"
        self.rows = {}
        self.lock = threading.Lock()
        self.commands = 0


def session(cookie, create):
    jar = SimpleCookie()
    try:
        jar.load(cookie)
    except CookieError:
        return None, None
    key = jar["flux"].value if "flux" in jar else ""
    with LOCK:
        now = time.monotonic()
        for token in [k for k, v in SESSIONS.items() if v.until <= now]:
            del SESSIONS[token]
        if key not in SESSIONS:
            if not create or len(SESSIONS) >= 256:
                return None, None
            key = secrets.token_hex(24)
            SESSIONS[key] = Session()
        state = SESSIONS[key]
        if state.left < 1:
            return None, None
        state.left -= 1
        return key, state


def call(op, key="", value=None, ttl=None):
    conn = http.client.HTTPConnection(HOST, PORT, timeout=3)
    try:
        data = json.dumps(dict(op=op, key=key, value=value, ttl=ttl))
        conn.request("POST", "/v1/play", data, {"Authorization": "Bearer "+TOKEN,
                                               "Content-Type": "application/json"})
        response = conn.getresponse()
        if response.status == 400:
            raise ValueError("Expected an integer within signed 64-bit range.")
        if response.status != 200:
            raise ConnectionError()
        return json.loads(response.read(4096))
    finally:
        conn.close()


def execute(state, args):
    if not isinstance(args, list) or not args or not all(isinstance(a, str) for a in args):
        raise ValueError("Enter a command and its arguments.")
    op = args[0].upper()
    now = time.monotonic()
    for name in [name for name, row in state.rows.items() if row["deadline"] <= now]:
        del state.rows[name]
    if op in ("RESET", "REFRESH", "PING") and len(args) == 1:
        if op == "RESET":
            # Retire the namespace without renewing the cookie, quota or session lifetime.
            state.prefix = "play-" + secrets.token_hex(16) + "-"
            state.rows.clear()
            return "Session cleared"
        result = call("PING")["result"]
        if op == "REFRESH":
            for name, row in list(state.rows.items()):
                data = call("GET", state.prefix+name)
                if data["result"] is None:
                    del state.rows[name]
                else:
                    row["value"] = data["result"]
            return "Refreshed"
        state.commands += 1
        return result
    if op == "EXPIRE":
        raise ValueError("EXPIRE is unavailable. Use SET key value EX seconds.")
    if (op not in ("SET", "GET", "DEL", "EXISTS", "TTL", "INCR")
            or len(args) not in ((3, 5) if op == "SET" else (2,))):
        raise ValueError("Unsupported command or arguments. Enter HELP for syntax.")
    name = args[1]
    if not re.fullmatch(r"[a-zA-Z0-9_.:-]{1,40}", name):
        raise ValueError("Use 1–40 letters, numbers, dots, colons, underscores or hyphens.")
    if op in ("SET", "INCR") and name not in state.rows and len(state.rows) >= 12:
        raise ValueError("Limit of 12 keys reached. Delete a key or wait for expiry.")
    ttl, value = 120, None
    if op == "SET":
        value = args[2]
        if len(value.encode()) > 128:
            raise ValueError("Values are limited to 128 UTF-8 bytes.")
        if len(args) == 5:
            if args[3].upper() != "EX" or not re.fullmatch(r"[0-9]{1,3}", args[4]) or not 1 <= int(args[4]) <= 120:
                raise ValueError("Use SET key value EX seconds with 1–120 seconds.")
            ttl = int(args[4])
    data = call(op, state.prefix+name, value, ttl)
    state.commands += 1
    result = data["result"]
    if op in ("SET", "INCR"):
        deadline = now + ttl
        if op == "INCR" and name in state.rows:
            deadline = state.rows[name]["deadline"]
        state.rows[name] = dict(value=value if op=="SET" else result, shard=data["shard"],
                                deadline=deadline, updated=int(time.time()*1000))
    elif op == "DEL" or result is None or (op == "EXISTS" and result == 0) or (op == "TTL" and result == -2):
        state.rows.pop(name, None)
    return result


def snapshot(state):
    now = time.monotonic()
    items = [dict(key=k, value=v["value"], shard=v["shard"], updated=v["updated"],
                  ms=round((v["deadline"]-now)*1000)) for k,v in state.rows.items() if v["deadline"]>now]
    return dict(rows=items, remaining=state.left, lifetime=max(0,int(state.until-now)),
                commands=state.commands)


ASSETS = {"/assets/"+p.name:p for p in Path(__file__).with_name("assets").iterdir()
          if p.suffix in {".js",".css",".svg",".woff2",".json"} and p.is_file() and not p.is_symlink()}


# Only packaged browser files are public. Never resolve a request against the filesystem.
AGENT_DIR = Path(__file__).with_name("agents")
AGENT_FILES = {
    "/agents/" + p.relative_to(AGENT_DIR).as_posix(): p
    for p in AGENT_DIR.rglob("*")
    if p.suffix in {".html", ".json", ".css", ".mjs", ".js"}
    and p.is_file() and not p.is_symlink()
}
AGENT_CSP = ("default-src 'none'; script-src 'self'; worker-src 'self'; "
             "connect-src 'self' https://api.otari.ai https://eu.api.otari.ai https://openrouter.ai "
             "https://api.openai.com https://generativelanguage.googleapis.com https://api.groq.com "
             "https://api.anthropic.com; "
             "style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; "
             "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, code, message, token=None, agent=False):
        body = PAGE if token else json.dumps(message).encode()
        if agent:
            body = AGENT_FILES["/agents/index.html"].read_bytes()
        self.send_response(code)
        self.send_header("Content-Type", "text/html; charset=utf-8" if token else "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", AGENT_CSP if agent else "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'")
        if token:
            self.send_header("Set-Cookie", f"flux={token}; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Strict")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_checkpoint(self):
        # A read-only URL so browsers and agent clients can distinguish reads from writes.
        if self.headers.get("X-Flux-Demo") != "1":
            return self.reply(403, "Use the demo page")
        _, state = session(self.headers.get("Cookie", ""), False)
        if not state:
            return self.reply(429, "Session expired or quota reached")
        with state.lock:
            key = "agent.checkpoint"
            try:
                value = execute(state, ["GET", key])
            except (OSError, ValueError, http.client.HTTPException):
                return self.reply(503, "Database unavailable")
            rows = [row for row in snapshot(state)["rows"] if row["key"] == key]
            return self.reply(200, dict(result=value, rows=rows, remaining=state.left))

    def do_GET(self):
        if self.path == "/agents/checkpoint":
            return self.read_checkpoint()
        path = self.path.partition("?")[0]
        agent = path in ("/agents/", "/agents/index.html")
        if not agent and path in AGENT_FILES:
            asset = AGENT_FILES[path]
            body = asset.read_bytes()
            self.send_response(200)
            mime = {".js": "text/javascript", ".mjs": "text/javascript",
                    ".json": "application/json", ".css": "text/css", ".html": "text/html"}
            self.send_header("Content-Type", mime[asset.suffix] + "; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "no-cache")
            if asset.suffix == ".json":
                self.send_header("Access-Control-Allow-Origin", "*")
            if asset.suffix == ".html":
                self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'")
            self.end_headers()
            return self.wfile.write(body)
        if self.path in ASSETS:
            asset = ASSETS[self.path]
            body = asset.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", mimetypes.guess_type(asset.name)[0] or "application/octet-stream")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            return self.wfile.write(body)
        if self.path != "/" and not agent:
            return self.reply(404, "Unknown route")
        sid, state = session(self.headers.get("Cookie", ""), True)
        if not sid:
            return self.reply(429, "Demo at capacity. Try later.")
        self.reply(200, None, sid, agent)

    def do_POST(self):
        if self.path != "/play" or self.headers.get("X-Flux-Demo") != "1":
            return self.reply(403, "Use the demo page")
        sid, state = session(self.headers.get("Cookie", ""), False)
        if not sid:
            return self.reply(429, "Session expired or quota reached")
        try:
            size = int(self.headers.get("Content-Length", -1))
            if not 1 <= size <= 256 or self.headers.get("Transfer-Encoding") is not None:
                raise ValueError()
            payload = json.loads(self.rfile.read(size))
            if isinstance(payload, dict) and "args" in payload:
                with state.lock:
                    try:
                        result = execute(state, payload["args"])
                        return self.reply(200, dict(snapshot(state), result=result))
                    except ValueError as exc:
                        return self.reply(400, dict(snapshot(state), error=str(exc)))
                    except (OSError, http.client.HTTPException):
                        return self.reply(503, dict(snapshot(state), error="Database unavailable. Refresh to reconnect."))
            action, slot = payload["action"], payload["slot"]
            if action not in ("GET", "PUT", "DELETE") or slot not in SLOTS:
                raise ValueError()
        except (ValueError, KeyError, TypeError):
            return self.reply(400, "Choose a sample and command")
        path = f"/v1/keys/demo-{state.prefix}-{slot}"
        value = None
        if action == "PUT":
            value = SAMPLES[SLOTS.index(slot)]
            path += "?ex=120"
        conn = http.client.HTTPConnection(HOST, PORT, timeout=3)
        try:
            conn.request(action, path, value, {"Authorization": "Bearer "+TOKEN})
            res = conn.getresponse()
            data = res.read(1024)
            if res.status == 404:
                return self.reply(200, "Key absent")
            if res.status != 200:
                return self.reply(503, "Database unavailable")
            self.reply(200, data.decode() if action == "GET" else json.loads(data))
        except (OSError, ValueError, http.client.HTTPException):
            self.reply(503, "Database unavailable")
        finally:
            conn.close()


class Server(ThreadingHTTPServer):
    daemon_threads = False  # Let server_close drain bounded in-flight requests.
    slots = threading.BoundedSemaphore(12)

    def get_request(self):
        sock, addr = super().get_request()
        sock.settimeout(4)
        return sock, addr

    def process_request(self, sock, addr):
        if not self.slots.acquire(False):
            self.shutdown_request(sock)
            return
        try:
            super().process_request(sock, addr)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, sock, addr):
        try:
            super().process_request_thread(sock, addr)
        finally:
            self.slots.release()


if __name__ == "__main__":
    bind = "0.0.0.0" if os.getenv("DEMO_INTERNAL") == "1" else "127.0.0.1"
    with Server((bind, int(os.getenv("DEMO_PORT", "8090"))), Handler) as server:
        def stop(*_):
            # shutdown() must run on a thread other than serve_forever().
            threading.Thread(target=server.shutdown, daemon=True).start()

        signal.signal(signal.SIGTERM, stop)
        signal.signal(signal.SIGINT, stop)
        server.serve_forever(poll_interval=0.1)

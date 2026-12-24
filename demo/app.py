"""Bounded portfolio adapter. The browser never receives a gateway credential."""
import http.client
import json
import os
import re
import secrets
import threading
import time
from http.cookies import SimpleCookie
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


def session(cookie, create):
    jar = SimpleCookie()
    jar.load(cookie)
    key = jar["flux"].value if "flux" in jar else ""
    with LOCK:
        now = time.monotonic()
        for token in [k for k, v in SESSIONS.items() if v[0] <= now]:
            del SESSIONS[token]
        if key not in SESSIONS:
            if not create or len(SESSIONS) >= 256:
                return None
            key = secrets.token_hex(24)
            SESSIONS[key] = [now+600, 40]
        if SESSIONS[key][1] <= 0:
            return None
        SESSIONS[key][1] -= 1
        return key


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, code, message, token=None):
        body = PAGE if token else json.dumps(message).encode()
        self.send_response(code)
        self.send_header("Content-Type", "text/html; charset=utf-8" if token else "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
        if token:
            self.send_header("Set-Cookie", f"flux={token}; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Strict")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != "/":
            return self.reply(404, "Unknown route")
        sid = session(self.headers.get("Cookie", ""), True)
        if not sid:
            return self.reply(429, "Demo at capacity. Try later.")
        self.reply(200, None, sid)

    def do_POST(self):
        if self.path != "/play" or self.headers.get("X-Flux-Demo") != "1":
            return self.reply(403, "Use the demo page")
        sid = session(self.headers.get("Cookie", ""), False)
        if not sid:
            return self.reply(429, "Session expired or quota reached")
        try:
            size = int(self.headers.get("Content-Length", -1))
            if not 1 <= size <= 256 or self.headers.get("Transfer-Encoding") is not None:
                raise ValueError()
            payload = json.loads(self.rfile.read(size))
            action, slot = payload["action"], payload["slot"]
            if action not in ("GET", "PUT", "DELETE") or slot not in SLOTS:
                raise ValueError()
        except (ValueError, KeyError, TypeError):
            return self.reply(400, "Choose a sample and command")
        path = f"/v1/keys/demo-{sid}-{slot}"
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
    Server((bind, int(os.getenv("DEMO_PORT", "8090"))), Handler).serve_forever()

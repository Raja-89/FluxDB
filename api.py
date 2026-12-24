import json
import re
import signal
import threading
import gateway_config as cfg
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote_to_bytes, parse_qs, urlsplit
from flux import command, CommandError

PAGE = Path(__file__).with_name("web").joinpath("index.html").read_bytes()


draining = threading.Event()
lock = threading.Lock()
errors = 0


class Server(ThreadingHTTPServer):
    # One backend socket per request at a time. Bound admission before spawning.
    daemon_threads = False
    slots = threading.BoundedSemaphore(cfg.CLIENTS)

    def get_request(self):
        conn, addr = super().get_request()
        conn.settimeout(cfg.TIMEOUT)
        return conn, addr

    def process_request(self, request, addr):
        global errors
        if not self.slots.acquire(False):
            with lock:
                errors += 1
            try:
                request.sendall(b"HTTP/1.0 503 Busy\r\nContent-Length: 0\r\n\r\n")
            finally:
                self.shutdown_request(request)
            return
        try:
            super().process_request(request, addr)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, request, addr):
        try:
            super().process_request_thread(request, addr)
        finally:
            self.slots.release()

    def handle_error(self, request, addr):
        # No request text, headers or exception arguments in logs.
        global errors
        with lock:
            errors += 1


def prometheus(stats):
    lines = []
    for key, value in stats.items():
        if isinstance(value, int) and not key.startswith("latency_"):
            lines.append(f"fluxdb_{key} {value}")
    lines.append('fluxdb_build_info{version="0.8.0"} 1')
    with lock:
        lines.append(f"fluxdb_gateway_errors_total {errors}")
    if "latency_inf" in stats:
        name = "fluxdb_request_duration_seconds"
        lines.append(f"# TYPE {name} histogram")
        for key, value in stats.items():
            if key.startswith("latency_") and key != "latency_sum_us":
                bound = "+Inf" if key == "latency_inf" else str(int(key[8:]) / 1e6)
                lines.append(f'{name}_bucket{{le="{bound}"}} {value}')
        lines.extend([f"{name}_count {stats['latency_inf']}", f"{name}_sum {stats['latency_sum_us']/1e6}"])
    return ("\n".join(lines) + "\n").encode()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send_response(self, code, message=None):
        global errors
        if code >= 400:
            with lock:
                errors += 1
        super().send_response(code, message)
        if code == 401:
            self.send_header("WWW-Authenticate", "Bearer")


    def reply(self, status, body, mime="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def route(self):
        if draining.is_set():
            return self.reply(503, {"status": "draining"})
        if len(self.path) > 8192:
            return self.reply(414, {"error": "URI too long"})
        url = urlsplit(self.path)
        path = url.path
        if self.command == "GET":
            if path == "/":
                return self.reply(200, PAGE, "text/html; charset=utf-8")
            if path == "/health":
                if cfg.DEV and command("PING") != b"PONG":
                    raise ConnectionError()
                return self.reply(200, {"status": "ok"})
            if path == "/ready":
                info = json.loads(command("INFO"))
                expected = os.getenv("EXPECTED_DB_ID")
                if (info["role"] != "primary" or not info["db_id"]
                        or (expected and expected != info["db_id"])):
                    raise ConnectionError()
                return self.reply(200, {"status": "ready"})
        role = cfg.role(self.headers)
        if not role:
            return self.reply(401, {"error": "bearer credential required"})
        if role != "write" and self.command != "GET":
            return self.reply(403, {"error": "write permission required"})
        if self.command == "GET":
            if path in ("/stats", "/info", "/metrics"):
                stats = json.loads(command("INFO"))
                if os.getenv("REPLICA_HOST"):
                    try:
                        peer = json.loads(command("INFO", host=os.environ["REPLICA_HOST"]))
                        stats["replica_age_ms"] = peer["heartbeat_ms"]
                        stats["replica_connected"] = int(0 <= peer["heartbeat_ms"] <= 5000)
                        stats["replica_lag"] = max(0, stats["offset"] - peer["offset"])
                    except (CommandError, OSError):
                        stats["replica_connected"] = 0
                        stats["replica_age_ms"] = -1
                        stats["replica_lag"] = -1
                if path == "/metrics":
                    return self.reply(200, prometheus(stats), "text/plain; version=0.0.4")
                return self.reply(200, stats)
        if path == "/v1/play" and self.command == "POST" and os.getenv("FLUX_PLAYGROUND") == "1":
            if cfg.DEV or role != "write":
                return self.reply(403, {"error": "protected adapter only"})
            return self.play()
        if not path.startswith("/v1/keys/") or len(path) <= 9:
            return self.reply(404, {"error": "unknown route"})
        key = unquote_to_bytes(path[9:])
        if self.command == "GET":
            result = command("GET", key)
            if result is None:
                return self.reply(404, {"error": "key not found"})
            return self.reply(200, result, "application/octet-stream")
        if self.command == "DELETE":
            return self.reply(200, {"deleted": command("DEL", key)})
        if len(self.headers.get_all("Content-Length", [])) > 1:
            return self.reply(400, {"error": "ambiguous length"})
        length = int(self.headers.get("Content-Length", "-1"))
        if length < 0 or self.headers.get("Transfer-Encoding") is not None:
            return self.reply(411, {"error": "Content-Length required"})
        if length + len(key) > cfg.MAX_BODY:
            return self.reply(413, {"error": "request too large"})
        body = self.rfile.read(length)
        if len(body) != length:
            raise ValueError()
        query = parse_qs(url.query, keep_blank_values=True)
        opts = ["EX", query["ex"][0]] if "ex" in query else []
        command("SET", key, body, *opts)
        self.reply(200, {"stored": True})

    def play(self):
        """Private adapter contract. Translate only validated verbs and scoped keys."""
        size = int(self.headers.get("Content-Length", "-1"))
        if (len(self.headers.get_all("Content-Length", [])) != 1 or
                self.headers.get("Transfer-Encoding") is not None or not 1 <= size <= 2048):
            raise ValueError()
        req = json.loads(self.rfile.read(size))
        if not isinstance(req, dict):
            raise ValueError()
        op, key = req.get("op"), req.get("key")
        if op == "PING":
            return self.reply(200, {"result": command("PING").decode()})
        if not isinstance(key, str) or not re.fullmatch(r"play-[a-f0-9]{32}-[a-zA-Z0-9_.:-]{1,40}", key):
            raise ValueError()
        if op == "SET":
            value, ttl = req.get("value"), req.get("ttl")
            if (not isinstance(value, str) or len(value.encode()) > 128
                    or type(ttl) is not int or not 1 <= ttl <= 120):
                raise ValueError()
            result = command("SET", key, value, "EX", ttl)
        elif op == "INCR":
            result = str(command("DEMO_INCR", key))
        elif op in ("EXISTS", "GET", "TTL", "DEL"):
            result = command(op, key)
        else:
            raise ValueError()
        if isinstance(result, bytes):
            result = result.decode()
        response = {"result": result}
        if op in ("SET", "INCR", "GET") and result is not None:
            response["shard"] = command("DEMO_SHARD", key)
        return self.reply(200, response)

    def do_POST(self):
        if urlsplit(self.path).path != "/v1/play" or os.getenv("FLUX_PLAYGROUND") != "1":
            return self.send_error(501)
        self.do_GET()

    def do_GET(self):
        try:
            self.route()
        except CommandError as exc:
            self.reply(400, {"error": str(exc)})
        except ValueError:
            self.reply(400, {"error": "invalid request"})
        except OSError:
            self.reply(503, {"error": "database unavailable"})

    do_PUT = do_DELETE = do_GET


if __name__ == "__main__":
    with Server((cfg.BIND, cfg.PORT), Handler) as server:
        def stop(*_):
            if not draining.is_set():
                draining.set()
                threading.Thread(target=server.shutdown, daemon=True).start()
        signal.signal(signal.SIGTERM, stop)
        signal.signal(signal.SIGINT, stop)
        server.serve_forever(poll_interval=0.1)

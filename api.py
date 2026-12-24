import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote_to_bytes, parse_qs, urlsplit
from flux import command, CommandError

PAGE = Path(__file__).with_name("web").joinpath("index.html").read_bytes()


class Handler(BaseHTTPRequestHandler):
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
        self.connection.settimeout(5)
        url = urlsplit(self.path)
        path = url.path
        if self.command == "GET":
            if path == "/":
                return self.reply(200, PAGE, "text/html; charset=utf-8")
            if path == "/health":
                if command("PING") != b"PONG":
                    raise ConnectionError()
                return self.reply(200, {"status": "ok"})
            if path in ("/stats", "/metrics"):
                stats = json.loads(command("INFO"))
                if os.getenv("REPLICA_HOST"):
                    try:
                        peer = json.loads(command("INFO", host=os.environ["REPLICA_HOST"]))
                        stats["replica_age_ms"] = peer["heartbeat_ms"]
                        stats["replica_lag"] = max(0, stats["offset"] - peer["offset"])
                    except (CommandError, OSError):
                        stats["replica_age_ms"] = -1
                        stats["replica_lag"] = -1
                if path == "/metrics":
                    lines = [f"fluxdb_{k} {v}\n" for k, v in stats.items() if isinstance(v, int)]
                    return self.reply(200, "".join(lines).encode(), "text/plain; version=0.0.4")
                return self.reply(200, stats)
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
        length = int(self.headers.get("Content-Length", "-1"))
        if length < 0 or self.headers.get("Transfer-Encoding"):
            return self.reply(411, {"error": "Content-Length required"})
        if length + len(key) > 1000000:
            return self.reply(413, {"error": "request too large"})
        body = self.rfile.read(length)
        if len(body) != length:
            raise ValueError()
        query = parse_qs(url.query, keep_blank_values=True)
        opts = ["EX", query["ex"][0]] if "ex" in query else []
        command("SET", key, body, *opts)
        self.reply(200, {"stored": True})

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
    addr = (os.getenv("HTTP_BIND", "127.0.0.1"), int(os.getenv("HTTP_PORT", 8080)))
    ThreadingHTTPServer(addr, Handler).serve_forever()

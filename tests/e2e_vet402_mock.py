#!/usr/bin/env python3
"""e2e only: a stand-in for vet402. The seller's host name decides the answer. Logs every request."""
import atexit
import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

IDS = {"good": "aa" * 32, "bad": "bb" * 32, "junk": "cc" * 32}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args) -> None:
        return

    def do_GET(self) -> None:
        with open(sys.argv[1], "a", encoding="utf-8") as log:
            log.write(f"{self.path} {self.headers.get('User-Agent')}\n")
        url, status, body = urlparse(self.path), 200, "{}"
        query = parse_qs(url.query)
        if url.path == "/api/v1/resolve":
            host = (urlparse(query["q"][0]).hostname or "").split(".")[0]
            if host.startswith("http"):
                status = int(host[4:])
            elif host in IDS:
                resource = {
                    "resource_id": IDS[host],
                    "canonical_url": query["q"][0],
                    "observatory_id": "obs1",
                    "method": query.get("method", ["GET"])[0],
                }
                body = json.dumps({"resource": resource, "endpoints": [{}]})
            else:
                body = json.dumps({"resource": None, "endpoints": []})
        elif IDS["junk"] in url.path:
            body = "<html>"
        elif url.path.startswith("/api/v1/resources/"):
            good = IDS["good"] in url.path
            body = json.dumps(
                {
                    "recommendation": "ALLOW" if good else "BLOCK",
                    "reason_codes": ["l0_pass" if good else "l0_fail"],
                    "rules_version": "e2e",
                    "facts": {"l1": {"n_attempts": 1, "n_settled": 1, "n_delivered": int(good)}},
                }
            )
        elif url.path == "/api/v1/find":
            found = [{"url": "https://good.example/weather", "delivered_30d": 1, "call_with": {"method": "GET"}}] if query.get("q") == ["weather"] else []
            body = json.dumps({"alternatives": found})
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body.encode())


server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)


def _shutdown() -> None:
    server.shutdown()


atexit.register(_shutdown)

print(server.server_address[1], flush=True)
server.serve_forever()

#!/usr/bin/env python3
"""
Full Digi Store — BFF (Backend for Frontend).
Serves the static site + proxies /api/auth/* and /api/rest/* to Supabase.
API keys never reach the browser.
"""
import json
import os
import urllib.error
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

SUPABASE_URL = os.environ.get(
    "SUPABASE_URL", "https://nkqrivuvxkorprnnzrhe.supabase.co"
)
PUBLISHABLE_KEY = os.environ.get(
    "SUPABASE_PUBLISHABLE_KEY",
    "sb_publishable_TKzGT1LOXdE-CfcqZ1CXAg_JwUYwxsk",
)
ROOT = os.path.dirname(os.path.abspath(__file__))
MAX_BODY = 256 * 1024  # 256 KB
HOP_BY_HOP = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailers", "transfer-encoding", "upgrade", "host", "content-length",
}


class BFFHandler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    # ---------- routing ----------
    def _route(self, method):
        path = self.path
        if path.startswith("/api/auth/"):
            target = "/auth/v1/" + path[len("/api/auth/"):]
            return self._proxy(target, method, forward_auth=True)
        if path.startswith("/api/rest/"):
            target = "/rest/v1/" + path[len("/api/rest/"):]
            return self._proxy(target, method, forward_auth=True)
        if path.startswith("/api/"):
            return self._send_json(404, {"error": "unknown_api_route"})
        clean = path.split("?")[0]
        if clean.endswith(".py") or clean.endswith(".env") or "/." in clean:
            return self._send_json(404, {"error": "not_found"})
        return super().do_GET() if method == "GET" else self._send_json(405, {"error": "method_not_allowed"})

    def do_GET(self):
        self._route("GET")

    def do_POST(self):
        self._route("POST")

    def do_PUT(self):
        self._route("PUT")

    def do_PATCH(self):
        self._route("PATCH")

    def do_DELETE(self):
        self._route("DELETE")

    def do_OPTIONS(self):
        # Same-origin app: no CORS needed, but answer preflight safely.
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, Prefer, Range")
        self.send_header("Content-Length", "0")
        self.end_headers()

    # ---------- proxy ----------
    def _proxy(self, target, method, forward_auth=True):
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            return self._send_json(413, {"error": "payload_too_large"})
        body = self.rfile.read(length) if length else None

        headers = {
            "apikey": PUBLISHABLE_KEY,
            "Accept": "application/json",
        }
        if body is not None:
            headers["Content-Type"] = "application/json"
        if forward_auth:
            auth = self.headers.get("Authorization")
            if auth:
                headers["Authorization"] = auth
        prefer = self.headers.get("Prefer")
        if prefer:
            headers["Prefer"] = prefer

        url = SUPABASE_URL + target
        req = urllib.request.Request(url, data=body, headers=headers, method=method)

        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = resp.read()
                self.send_response(resp.status)
                self._copy_headers(resp.headers)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
        except urllib.error.HTTPError as e:
            data = e.read()
            self.send_response(e.code)
            self._copy_headers(e.headers)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except Exception as e:  # network failure, timeout...
            self._send_json(502, {"error": "upstream_unavailable", "detail": str(e)})

    def _copy_headers(self, hdrs):
        for k, v in hdrs.items():
            if k.lower() in HOP_BY_HOP or k.lower() == "content-type":
                continue
            self.send_header(k, v)
        ct = hdrs.get("Content-Type")
        if ct:
            self.send_header("Content-Type", ct)
        elif hdrs.get("content-range"):
            self.send_header("Content-Type", "application/json")

    def _send_json(self, status, obj):
        data = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, fmt, *args):
        # Quieter, method+path+status style logs
        print("[fds] %s - %s" % (self.address_string(), fmt % args), flush=True)


def main():
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer(("0.0.0.0", port), BFFHandler)
    print(f"[fds] Full Digi Store BFF on :{port} -> {SUPABASE_URL}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

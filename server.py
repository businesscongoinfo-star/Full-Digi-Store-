#!/usr/bin/env python3
"""
Full Digi Store — BFF (Backend for Frontend).
Serves the static site + proxies /api/auth/* and /api/rest/* to Supabase,
and hosts the Monerails payment rail (/api/pay/*): API keys never reach the
browser. Webhooks are verified (HMAC-SHA256 t.v1) and deposits are credited
idempotently through a service-role RPC.
"""
import hashlib
import hmac
import json
import os
import time
import urllib.error
import urllib.request
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

SUPABASE_URL = os.environ.get(
    "SUPABASE_URL", "https://nkqrivuvxkorprnnzrhe.supabase.co"
)
PUBLISHABLE_KEY = os.environ.get(
    "SUPABASE_PUBLISHABLE_KEY",
    "sb_publishable_TKzGT1LOXdE-CfcqZ1CXAg_JwUYwxsk",
)
SERVICE_KEY = os.environ.get("SUPABASE_SERVICE_KEY", "")

# Monerails (https://monerails.com — collections, cards)
MONERAIL_KEY = os.environ.get("MONERAIL_KEY", "")            # mr_test_… / mr_live_…
MONERAIL_WEBHOOK_SECRET = os.environ.get("MONERAIL_WEBHOOK_SECRET", "")  # whsec_…
MR_BASE = "https://api.monerails.com/v1"
MR_CURRENCIES = {"XAF", "XOF", "GNF", "CDF", "KES", "GHS", "UGX", "TZS", "RWF"}
# Monerails sends WHOLE francs for these (x1); our internal scale is always x100.
MR_WHOLE_UNIT = {"XAF", "XOF", "GNF"}
WEBHOOK_TOLERANCE = 300  # seconds

ROOT = os.path.dirname(os.path.abspath(__file__))
MAX_BODY = 256 * 1024  # 256 KB
HOP_BY_HOP = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailers", "transfer-encoding", "upgrade", "host", "content-length",
}


def mr_to_our_minor(amount, currency):
    """Monerails amount -> Full Digi Store local minor units (major x100)."""
    amount = int(amount or 0)
    return amount * 100 if currency in MR_WHOLE_UNIT else amount


def verify_monerail_signature(raw_body, header, secret, now=None):
    """HMAC-SHA256 of `t + '.' + raw body`, constant-time, +/-300s tolerance."""
    parts = {}
    for item in (header or "").split(","):
        i = item.find("=")
        if i > 0:
            parts[item[:i].strip()] = item[i + 1:].strip()
    try:
        t = int(parts.get("t", ""))
    except ValueError:
        return False
    now = time.time() if now is None else now
    if abs(now - t) > WEBHOOK_TOLERANCE:
        return False
    expected = hmac.new(
        secret.encode(), (parts["t"] + ".").encode() + raw_body, hashlib.sha256
    ).hexdigest()
    return hmac.compare_digest(expected, parts.get("v1", ""))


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
        if path.startswith("/api/pay/webhook") and method == "POST":
            return self._pay_webhook()
        if path.startswith("/api/pay/status") and method == "GET":
            return self._pay_status()
        if path.startswith("/api/pay/collection"):
            if method == "POST":
                return self._pay_collection_create()
            if method == "GET":
                return self._pay_collection_get()
            return self._send_json(405, {"error": "method_not_allowed"})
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
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, Prefer, Range")
        self.send_header("Content-Length", "0")
        self.end_headers()

    # ---------- generic helpers ----------
    def _read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            return None
        return self.rfile.read(length) if length else b""

    def _http(self, url, method="GET", body=None, headers=None, timeout=30):
        data = json.dumps(body).encode() if isinstance(body, (dict, list)) else body
        h = {"Accept": "application/json"}
        if data is not None:
            h["Content-Type"] = "application/json"
        if headers:
            h.update(headers)
        req = urllib.request.Request(url, data=data, headers=h, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
                return resp.status, (json.loads(raw) if raw else None)
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                return e.code, (json.loads(raw) if raw else None)
            except Exception:
                return e.code, {"error": raw.decode("utf-8", "replace")[:300]}
        except Exception as e:
            return 0, {"error": "upstream_unavailable", "detail": str(e)[:200]}

    def _resolve_user(self):
        """Authorization header -> {uid, role, full_name, country, email} | None."""
        auth = self.headers.get("Authorization")
        if not auth:
            return None
        st, user = self._http(
            SUPABASE_URL + "/auth/v1/user",
            headers={"apikey": PUBLISHABLE_KEY, "Authorization": auth},
        )
        if st != 200 or not user or not user.get("id"):
            return None
        uid = user["id"]
        st2, rows = self._http(
            SUPABASE_URL + "/rest/v1/profiles?id=eq.%s&select=role,full_name,country,email&limit=1" % uid,
            headers={"apikey": PUBLISHABLE_KEY, "Authorization": auth},
        )
        profile = (rows or [None])[0] if st2 == 200 and rows else None
        return {
            "uid": uid,
            "role": (profile or {}).get("role", "user"),
            "full_name": (profile or {}).get("full_name") or (user.get("user_metadata") or {}).get("full_name") or "",
            "country": (profile or {}).get("country") or "",
            "email": (profile or {}).get("email") or user.get("email") or "",
        }

    def _service_rpc(self, fn, payload):
        """Call a SECURITY DEFINER RPC with the service-role key (server-side only)."""
        if not SERVICE_KEY:
            return 0, {"error": "service_key_not_configured"}
        return self._http(
            SUPABASE_URL + "/rest/v1/rpc/" + fn,
            method="POST",
            body=payload,
            headers={"apikey": SERVICE_KEY, "Authorization": "Bearer " + SERVICE_KEY},
        )

    def _mr(self, method, path, body=None, idem=None):
        if not MONERAIL_KEY:
            return 0, {"error": "payments_not_configured"}
        headers = {"Authorization": "Bearer " + MONERAIL_KEY}
        if idem:
            headers["Idempotency-Key"] = idem
        return self._http(MR_BASE + path, method=method, body=body, headers=headers)

    # ---------- proxy ----------
    def _proxy(self, target, method, forward_auth=True):
        body = self._read_body()
        if body is None:
            return self._send_json(413, {"error": "payload_too_large"})

        headers = {
            "apikey": PUBLISHABLE_KEY,
            "Accept": "application/json",
        }
        if body:
            headers["Content-Type"] = "application/json"
        if forward_auth:
            auth = self.headers.get("Authorization")
            if auth:
                headers["Authorization"] = auth
        prefer = self.headers.get("Prefer")
        if prefer:
            headers["Prefer"] = prefer

        url = SUPABASE_URL + target
        req = urllib.request.Request(url, data=body if body else None, headers=headers, method=method)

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
        except Exception as e:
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

    # ---------- payments: status ----------
    def _pay_status(self):
        viewer = self._resolve_user()
        is_admin = bool(viewer and viewer["role"] in ("admin", "super_admin"))
        host = self.headers.get("Host", "")
        status = {
            "configured": bool(MONERAIL_KEY),
            "mode": ("test" if MONERAIL_KEY.startswith("mr_test_")
                     else "live" if MONERAIL_KEY.startswith("mr_live_") else None),
            "currencies": sorted(MR_CURRENCIES),
            "min_amount": 100,
        }
        if is_admin:
            status.update({
                "key_hint": (MONERAIL_KEY[:12] + "…") if MONERAIL_KEY else None,
                "webhook_secret_set": bool(MONERAIL_WEBHOOK_SECRET),
                "service_key_set": bool(SERVICE_KEY),
                "webhook_url": ("https://%s/api/pay/webhook" % host) if host else None,
                "balance": None,
            })
            if MONERAIL_KEY:
                st, bal = self._mr("GET", "/balance")
                if st == 200:
                    status["balance"] = bal
                else:
                    status["balance_error"] = bal
        return self._send_json(200, status)

    # ---------- payments: create a real mobile-money deposit ----------
    def _pay_collection_create(self):
        viewer = self._resolve_user()
        if not viewer:
            return self._send_json(401, {"error": "not_authenticated"})
        if not MONERAIL_KEY:
            return self._send_json(501, {"error": "payments_not_configured"})
        body = self._read_body()
        try:
            payload = json.loads(body or b"{}")
        except Exception:
            return self._send_json(400, {"error": "invalid_json"})

        try:
            amount = int(payload.get("amount"))
        except (TypeError, ValueError):
            return self._send_json(400, {"error": "invalid_amount"})
        currency = str(payload.get("currency") or "XAF").upper()
        phone = str(payload.get("phone") or "").strip()
        operator = str(payload.get("operator") or "").strip().upper()
        country_iso = str(payload.get("country_iso") or "").strip().upper()

        if amount < 100 or amount > 50_000_000:
            return self._send_json(400, {"error": "invalid_amount"})
        if currency not in MR_CURRENCIES:
            return self._send_json(400, {"error": "currency_unsupported"})
        if len(phone) < 6 or not phone.replace("+", "").replace(" ", "").isdigit():
            return self._send_json(400, {"error": "phone_invalid"})
        if not operator:
            return self._send_json(400, {"error": "operator_required"})
        if not (len(viewer["full_name"]) >= 2):
            viewer["full_name"] = (viewer["full_name"] or viewer["email"] or "Client FDS")[:80]
            if len(viewer["full_name"]) < 2:
                viewer["full_name"] = "Client FDS"

        customer = {"name": viewer["full_name"][:80]}
        if len(country_iso) == 2 and country_iso.isalpha():
            customer["country"] = country_iso

        uid = viewer["uid"]
        client_ref = "fds_%s_%s" % (uid, uuid.uuid4().hex[:8])
        mr_body = {
            "amount": amount,
            "currency": currency,
            "phone": phone,
            "operator": operator,
            "customer": customer,
            "description": "Full Digi Store - depot",
            "client_reference": client_ref,
            "metadata": {"user_id": uid, "platform": "full-digi-store"},
        }
        st, data = self._mr("POST", "/collections", mr_body, idem=uuid.uuid4().hex)
        if st in (200, 201, 202):
            return self._send_json(st, data)
        return self._send_json(st or 502, data)

    # ---------- payments: poll one collection (ownership-checked) ----------
    def _pay_collection_get(self):
        viewer = self._resolve_user()
        if not viewer:
            return self._send_json(401, {"error": "not_authenticated"})
        q = self.path.split("?", 1)[1] if "?" in self.path else ""
        cid = ""
        for kv in q.split("&"):
            if kv.startswith("id="):
                cid = kv[3:]
        if not cid or len(cid) > 64:
            return self._send_json(400, {"error": "invalid_id"})
        st, data = self._mr("GET", "/collections/" + cid)
        if st != 200 or not data:
            return self._send_json(st or 502, data)
        ref = str(data.get("client_reference") or "")
        if not ref.startswith("fds_%s_" % viewer["uid"]):
            return self._send_json(404, {"error": "not_found"})

        result = {
            "status": data.get("status"),
            "amount": data.get("amount"),
            "currency": data.get("currency"),
            "failure_code": data.get("failure_code"),
            "failure_message": data.get("failure_message"),
            "next_action": data.get("next_action"),
            "credited": False,
        }
        if data.get("status") == "succeeded":
            if not SERVICE_KEY:
                result["credit_error"] = "service_key_missing"
            else:
                st2, res = self._service_rpc("credit_monerails_deposit", {
                    "p_user_id": viewer["uid"],
                    "p_ext_ref": data.get("id"),
                    "p_amount_local_minor": mr_to_our_minor(data.get("amount"), data.get("currency")),
                    "p_currency": data.get("currency"),
                })
                if st2 in (200, 201):
                    result["credited"] = True
                    if isinstance(res, list) and res and isinstance(res[0], dict):
                        result["balance_minor"] = res[0].get("balance_minor")
                else:
                    msg = json.dumps(res)
                    permanent = any(k in msg for k in (
                        "no_card", "card_not_active", "unsupported_currency",
                        "amount_too_small", "invalid_"))
                    result["credit_error"] = "permanent" if permanent else "retry_later"
                    if not permanent:
                        return self._send_json(503, result)
        return self._send_json(200, result)

    # ---------- payments: signed webhook ----------
    def _pay_webhook(self):
        raw = self._read_body()
        if raw is None:
            return self._send_json(413, {"error": "payload_too_large"})
        if not MONERAIL_WEBHOOK_SECRET:
            return self._send_json(503, {"error": "webhook_secret_not_configured"})
        header = self.headers.get("Monerail-Signature", "")
        if not verify_monerail_signature(raw, header, MONERAIL_WEBHOOK_SECRET):
            print("[fds] webhook refused: invalid signature", flush=True)
            return self._send_json(401, {"error": "invalid_signature"})
        try:
            event = json.loads(raw.decode("utf-8"))
        except Exception:
            return self._send_json(400, {"error": "invalid_json"})

        etype = str(event.get("type") or "")
        if etype != "collection.succeeded":
            return self._send_json(200, {"received": True, "ignored": etype})

        obj = ((event.get("data") or {}).get("object")) or {}
        ref = str(obj.get("client_reference") or "")
        if not ref.startswith("fds_"):
            return self._send_json(200, {"received": True, "ignored": "external_collection"})
        parts = ref.split("_")
        uid = parts[1] if len(parts) >= 2 else ""
        if not uid:
            return self._send_json(400, {"error": "bad_client_reference"})

        if not SERVICE_KEY:
            # Ask Monerails to retry until the service key is configured.
            return self._send_json(503, {"error": "service_key_missing"})

        st, res = self._service_rpc("credit_monerails_deposit", {
            "p_user_id": uid,
            "p_ext_ref": obj.get("id"),
            "p_amount_local_minor": mr_to_our_minor(obj.get("amount"), obj.get("currency")),
            "p_currency": obj.get("currency"),
        })
        if st in (200, 201):
            return self._send_json(200, {"received": True, "credited": True})
        msg = json.dumps(res)
        permanent = any(k in msg for k in (
            "no_card", "card_not_active", "unsupported_currency",
            "amount_too_small", "invalid_"))
        if permanent:
            print("[fds] webhook credit permanent failure: %s" % msg[:200], flush=True)
            return self._send_json(200, {"received": True, "credited": False, "reason": "permanent"})
        return self._send_json(503, {"error": "credit_unavailable"})

    def log_message(self, fmt, *args):
        print("[fds] %s - %s" % (self.address_string(), fmt % args), flush=True)


def main():
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer(("0.0.0.0", port), BFFHandler)
    print(f"[fds] Full Digi Store BFF on :{port} -> {SUPABASE_URL}", flush=True)
    print(f"[fds] Monerails: key={'set' if MONERAIL_KEY else 'unset'} "
          f"webhook_secret={'set' if MONERAIL_WEBHOOK_SECRET else 'unset'} "
          f"service_key={'set' if SERVICE_KEY else 'unset'}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

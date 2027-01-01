"""Read-only Antares proxy for a small, anonymized academic demo."""
import hmac
import json
import math
import mimetypes
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
HOST = os.getenv("HOST", "0.0.0.0" if os.getenv("PORT") else "127.0.0.1")
PORT = int(os.getenv("PORT", "8000"))
BASE = "https://platform.antares.id:8443/~/antares-cse/antares-id"
FILES = {"/": "index.html", "/index.html": "index.html", "/app.js": "app.js", "/config.js": "config.js"}
PROTOCOL = "rest_wrist_3_12hz_v1"


def numeric(v):
    if isinstance(v, bool) or v is None:
        return None
    try:
        n = float(v)
        return n if math.isfinite(n) else None
    except (ValueError, TypeError, OverflowError):
        return None


def parse_data(raw):
    cin = raw.get("m2m:cin")
    if not isinstance(cin, dict):
        raise ValueError("Missing content instance")
    obj = cin.get("con")
    if isinstance(obj, str):
        obj = json.loads(obj)
    if not isinstance(obj, dict):
        raise ValueError("Invalid content")
    rn = cin.get("rn")
    if not isinstance(rn, str) or not rn:
        raise ValueError("Missing content identifier")
    # Whitelist: do not disclose the original Antares record, account, identifiers of
    # human participants, arbitrary text fields or any credentials.
    safe = {"rn": rn[:128], "timestamp": str(cin.get("ct") or "")[:40]}
    for name, fallback in (("roll", "roll_deg"), ("pitch", "pitch_deg"),
                           ("dyn_accel", None), ("gyro_dps", None),
                           ("piezo_pct", None), ("piezo_mv", None),
                           ("tremor_mean_accel_g", None)):
        safe[name] = numeric(obj.get(name, obj.get(fallback) if fallback else None))
    if safe["piezo_pct"] is None and safe["piezo_mv"] is not None:
        safe["piezo_pct"] = max(0, min(100, safe["piezo_mv"] / 3300 * 100))
    safe["tremor_protocol"] = PROTOCOL if obj.get("tremor_protocol") == PROTOCOL else None
    return safe


def get_latest():
    access_key = os.getenv("ANTARES_ACCESS_KEY", "")
    if not access_key:
        raise RuntimeError("Antares not configured")
    app = quote(os.getenv("ANTARES_APP_NAME", "SmartTremorMonitor"), safe="")
    device = quote(os.getenv("ANTARES_DEVICE_NAME", "smart-tremor-monitor"), safe="")
    req = Request(f"{BASE}/{app}/{device}/la",
                  headers={"X-M2M-Origin": access_key, "Accept": "application/json"})
    with urlopen(req, timeout=8) as response:
        data = response.read(1_000_001)
        if len(data) > 1_000_000:
            raise ValueError("Payload too large")
    return parse_data(json.loads(data))


class AntaresProxyHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def send_bytes(self, code, body=b"", content_type="application/json; charset=utf-8"):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        allowed = os.getenv("FRONTEND_ORIGIN", "").rstrip("/")
        if allowed and self.headers.get("Origin") == allowed:
            self.send_header("Access-Control-Allow-Origin", allowed)
            self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "X-Demo-Token")
            self.send_header("Vary", "Origin")
        self.end_headers()
        if body:
            self.wfile.write(body)

    def send_json(self, code, data):
        self.send_bytes(code, json.dumps(data, allow_nan=False).encode())

    def do_OPTIONS(self):
        if urlparse(self.path).path not in ("/antares", "/api/antares"):
            self.send_json(404, {"error": "Not found"})
            return
        self.send_bytes(204)

    def do_GET(self):
        path = urlparse(self.path).path
        if path in FILES:
            file = ROOT / FILES[path]
            content_type = mimetypes.guess_type(file.name)[0] or "text/plain"
            self.send_bytes(200, file.read_bytes(), content_type + "; charset=utf-8")
            return
        if path == "/health":
            self.send_json(200, {"status": "ok"})
            return
        if path not in ("/antares", "/api/antares"):
            self.send_json(404, {"error": "Not found"})
            return
        # Only a fixed device, only read, and a separate access code is required.
        # Browser requests cannot override the Antares key, app or device.
        expected = os.getenv("DEMO_ACCESS_TOKEN", "")
        if not expected or not os.getenv("ANTARES_ACCESS_KEY"):
            self.send_json(503, {"error": "Server not configured"})
            return
        supplied = self.headers.get("X-Demo-Token", "")
        if not hmac.compare_digest(supplied.encode(), expected.encode()):
            self.send_json(401, {"error": "Unauthorized"})
            return
        try:
            self.send_json(200, get_latest())
        except (HTTPError, URLError, TimeoutError, ValueError, TypeError, RuntimeError, OSError):
            # Do not forward upstream response bodies, URLs or credentials.
            self.send_json(502, {"error": "Could not retrieve Antares data"})

    def log_message(self, fmt, *args):
        # Avoid logging request headers, URLs, secrets or data.
        pass


def main():
    server = ThreadingHTTPServer((HOST, PORT), AntaresProxyHandler)
    print(f"Smart Tremor Monitor listening on {HOST}:{PORT}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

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
MODES = {"normal", "ringan", "sedang", "berat", "invalid"}
QUALITIES = {"ok", "sample_invalid", "gyro_saturation", "nonperiodic"}
SUBJECTS = {"LIVE", "S01", "S02", "S03", "S04"}
CONDITIONS = {"live", "normal", "ringan", "sedang", "berat"}


def numeric(v):
    if isinstance(v, bool) or v is None:
        return None
    try:
        n = float(v)
        return n if math.isfinite(n) else None
    except (ValueError, TypeError, OverflowError):
        return None


def parse_data(raw):
    if not isinstance(raw, dict):
        raise ValueError("Invalid Antares response")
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
    # Forward only the fields needed by the dashboard. Never return arbitrary
    # Antares content, names, raw topic strings, account keys or passwords.
    safe = {"rn": rn[:128], "timestamp": str(cin.get("ct") or "")[:40]}
    for name, fallback in (
        ("roll", "roll_deg"), ("pitch", "pitch_deg"),
        ("dyn_accel", None), ("gyro_dps", None), ("gyro_peak_x_dps", None),
        ("frequency_hz", None), ("piezo_pct", None), ("piezo_mv", None),
        ("piezo_rms_adc", None), ("spectral_share", None)
    ):
        safe[name] = numeric(obj.get(name, obj.get(fallback) if fallback else None))

    # Do not interpret missing flags in an old firmware record as a valid test.
    for name in ("sample_valid", "frequency_valid", "classification_valid", "gyro_clipped"):
        value = obj.get(name)
        safe[name] = value if type(value) is bool else None
    for name in ("boot_id", "session_id", "window_index", "window_seconds", "sampling_rate",
                 "sample_count", "missed_samples", "imu_failures", "max_lag_us",
                 "raw_log_lost", "piezo_rail_low", "piezo_rail_high"):
        value = numeric(obj.get(name))
        safe[name] = int(value) if value is not None and 0 <= value <= 4294967295 and value.is_integer() else None
    for name, allowed in (("mode", MODES), ("quality", QUALITIES),
                          ("subjek", SUBJECTS), ("kondisi_uji", CONDITIONS)):
        value = obj.get(name)
        safe[name] = value if isinstance(value, str) and value in allowed else None

    # Frequency zero in the firmware means no valid band detection, not 0 Hz measured.
    if safe["frequency_valid"] is not True or safe["frequency_hz"] is None or not 3 <= safe["frequency_hz"] <= 12:
        safe["frequency_hz"] = None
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

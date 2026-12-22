#!/usr/bin/env python3
"""Локальный демо-стенд «Тренировок» без личных данных.

Запуск из корня репозитория:
    python3 handoff/demo-server.py --no-open

Изменения живут только в памяти и сбрасываются после остановки. Настоящий
дневник на Маке и в закрытом хранилище этот сервер не читает.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import threading
import time
import urllib.parse
import webbrowser
from copy import deepcopy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HANDOFF = Path(__file__).resolve().parent
ROOT = HANDOFF.parent
DATA = HANDOFF / "demo-data"
COLS = ("exercises", "workouts", "plans", "days", "body", "settings", "products")
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".png": "image/png",
    ".txt": "text/plain; charset=utf-8",
    ".gz": "application/gzip",
}


def rev(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()[:16]


def load() -> dict:
    out = {col: [] for col in COLS}
    for col in COLS:
        for path in sorted((DATA / col).glob("*.json")):
            raw = path.read_bytes()
            out[col].append({
                "id": path.stem,
                "rev": rev(raw),
                "data": json.loads(raw),
            })
    manifest = "\n".join(
        f"{col}/{row['id']}:{row['rev']}" for col in COLS for row in out[col]
    )
    out.update({
        "errors": [],
        "sync": None,
        "version": hashlib.sha256(manifest.encode()).hexdigest(),
        "peer": None,
    })
    return out


STATE = load()
LOCK = threading.RLock()


def json_bytes(value) -> bytes:
    return json.dumps(value, ensure_ascii=False).encode("utf-8")


class Handler(BaseHTTPRequestHandler):
    server_version = "TrenirovkiDemo/1.0"

    def log_message(self, fmt, *args):
        print("%s %s" % (self.address_string(), fmt % args))

    def send(self, code: int, body, ctype: str = "application/json; charset=utf-8"):
        if not isinstance(body, (bytes, bytearray)):
            body = json_bytes(body)
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if self.path.split("?", 1)[0] == "/api/all":
            self.send_header("X-Sync-At", str(int(time.time() * 1000)))
            self.send_header("X-Sync-State", "ok")
        self.end_headers()
        self.wfile.write(body)

    def local(self) -> bool:
        host = self.headers.get("Host", "")
        port = self.server.server_address[1]
        if host not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            self.send(403, {"code": "чужой адрес"})
            return False
        return True

    def do_GET(self):
        if not self.local():
            return
        path = urllib.parse.urlsplit(self.path).path
        if path == "/api/all":
            with LOCK:
                return self.send(200, STATE)
        if path == "/api/health":
            return self.send(200, {"ok": True, "demo": True})
        if path == "/":
            path = "/index.html"
        if path in ("/inbody.js", "/ocr/tesseract.min.js", "/ocr/worker.min.js",
                    "/ocr/tesseract-core-lstm.wasm.js", "/ocr/eng.traineddata.gz",
                    "/ocr/LICENSE", "/ocr/README.txt"):
            rel = "app" + path
        elif path in ("/energy.js", "/manifest.webmanifest", "/sw.js",
                      "/icon-180.png", "/icon-512.png", "/zxing-browser.min.js",
                      "/zxing-browser.LICENSE.txt", "/trenirovki-steps.apk"):
            rel = path.lstrip("/")
        elif path == "/index.html":
            rel = "index.html"
        else:
            return self.send(404, {"code": "не найдено"})
        file = (ROOT / rel).resolve()
        if not file.is_file() or ROOT not in file.parents:
            return self.send(404, {"code": "не найдено"})
        ctype = TYPES.get(file.suffix, "application/octet-stream")
        return self.send(200, file.read_bytes(), ctype)

    def _read_json(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return None
        if not 0 < n < 1_000_000:
            return None
        try:
            return json.loads(self.rfile.read(n))
        except (ValueError, UnicodeDecodeError):
            return None

    def do_PUT(self):
        if not self.local():
            return
        path = urllib.parse.urlsplit(self.path).path
        parts = path.strip("/").split("/")
        if len(parts) != 3 or parts[0] != "api" or parts[1] not in COLS:
            return self.send(404, {"code": "не найдено"})
        col, rid = parts[1], parts[2]
        if not rid or not rid.replace("-", "").replace("_", "").isalnum():
            return self.send(400, {"code": "неверный id"})
        req = self._read_json()
        if not isinstance(req, dict) or not isinstance(req.get("data"), dict):
            return self.send(400, {"code": "неверная запись"})
        with LOCK:
            rows = STATE[col]
            current = next((row for row in rows if row["id"] == rid), None)
            if (current["rev"] if current else None) != req.get("rev"):
                return self.send(409, {"code": "conflict"})
            data = deepcopy(req["data"])
            data["updatedBy"] = "app"
            data["updatedAt"] = time.strftime("%Y-%m-%dT%H:%M:%S")
            raw = (json.dumps(data, ensure_ascii=False, indent=1) + "\n").encode()
            if current:
                current["data"], current["rev"] = data, rev(raw)
            else:
                rows.append({"id": rid, "rev": rev(raw), "data": data})
        return self.send(200, {"rev": rev(raw)})

    def do_DELETE(self):
        if not self.local():
            return
        path = urllib.parse.urlsplit(self.path).path
        parts = path.strip("/").split("/")
        if len(parts) != 3 or parts[:2] != ["api", "workouts"]:
            return self.send(404, {"code": "не найдено"})
        req = self._read_json()
        if not isinstance(req, dict):
            return self.send(400, {"code": "неверный запрос"})
        rid = parts[2]
        with LOCK:
            rows = STATE["workouts"]
            current = next((row for row in rows if row["id"] == rid), None)
            if current and current["rev"] != req.get("rev"):
                return self.send(409, {"code": "conflict"})
            STATE["workouts"] = [row for row in rows if row["id"] != rid]
        return self.send(200, {})

    def do_POST(self):
        if not self.local():
            return
        if urllib.parse.urlsplit(self.path).path == "/api/refresh":
            return self.send(200, {"complete": True, "ok": True})
        return self.send(404, {"code": "не найдено"})


def main():
    parser = argparse.ArgumentParser(description="Демо-стенд «Тренировок»")
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--no-open", action="store_true")
    args = parser.parse_args()
    url = f"http://127.0.0.1:{args.port}/"
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print("Демо «Тренировок»: " + url, flush=True)
    print("Только вымышленные данные; правки не сохраняются после остановки.")
    print("Остановить: Ctrl+C", flush=True)
    if not args.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nДемо остановлено.")


if __name__ == "__main__":
    main()

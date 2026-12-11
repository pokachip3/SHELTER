"""Local static server for the ThinQ ON log analysis site (no accounts, no uploads).

Usage: python tools/serve.py [--port 8765] [--host 127.0.0.1] [--open-browser]

Serves the app/ folder with explicit MIME types (Windows registries sometimes map .js to
text/plain, which breaks ES modules) and no-cache headers so edits show on reload.
"""
from __future__ import annotations

import argparse
import pathlib
import sys
import threading
import webbrowser
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP_DIR = ROOT / "app"
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
    ".txt": "text/plain; charset=utf-8",
}


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, **TYPES}
    protocol_version = "HTTP/1.1"

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def do_POST(self) -> None:  # the site never posts; make that explicit
        self.send_error(HTTPStatus.METHOD_NOT_ALLOWED)

    def log_message(self, format: str, *args) -> None:
        if self.command != "GET" or not str(args[1] if len(args) > 1 else "").startswith("2"):
            super().log_message(format, *args)


def main() -> int:
    parser = argparse.ArgumentParser(description="ThinQ ON 로그 분석 정적 서버")
    parser.add_argument("--host", default="127.0.0.1", help="바인딩 주소 (같은 네트워크 공유: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--app", type=pathlib.Path, default=APP_DIR, help="정적 사이트 폴더 (index.html 포함)")
    parser.add_argument("--open-browser", action="store_true")
    args = parser.parse_args()
    if not args.app.is_dir():
        print(f"폴더를 찾을 수 없습니다: {args.app}", file=sys.stderr)
        return 2
    if not (args.app / "index.html").is_file():
        print(f"참고: {args.app} 에 index.html 이 없습니다. 하위 경로(예: /docs/ui-sketch/)로 접속하세요.", flush=True)
    try:
        server = ThreadingHTTPServer((args.host, args.port), partial(Handler, directory=str(args.app)))
    except OSError as error:
        print(f"{args.host}:{args.port} 에서 서버를 열 수 없습니다 ({error}). --port 로 다른 포트를 지정하세요.", file=sys.stderr)
        return 1
    shown_host = "127.0.0.1" if args.host in ("0.0.0.0", "") else args.host
    origin = f"http://{shown_host}:{server.server_address[1]}"
    print(f"ThinQ ON 로그 분석: {origin}/  (종료: Ctrl+C)", flush=True)
    if args.open_browser:
        threading.Thread(target=webbrowser.open, args=(origin + "/",), daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

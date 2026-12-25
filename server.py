#!/usr/bin/env python3
"""墨卷阅读 · 本地静态服务器（仅监听 127.0.0.1）。

用法：
  python server.py                 # 启动服务，手动打开浏览器
  python server.py --open          # 启动服务，并以独立窗口打开阅读器
  python server.py --port 8766 --open
"""
from __future__ import annotations

import argparse
import functools
import os
import shutil
import subprocess
import sys
import threading
import time
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEFAULT_PORT = int(os.environ.get("MOJUAN_PORT", "8765"))


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".webmanifest": "application/manifest+json; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".epub": "application/epub+zip",
    }

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def log_message(self, fmt: str, *args) -> None:
        # 安静运行；只在异常时保留信息。
        if args and str(args[1] if len(args) > 1 else "").startswith(("4", "5")):
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


def find_browser() -> str | None:
    candidates = []
    for env_name in ("ProgramFiles(x86)", "ProgramFiles", "LocalAppData"):
        base = os.environ.get(env_name)
        if not base:
            continue
        candidates.extend([
            Path(base) / "Microsoft" / "Edge" / "Application" / "msedge.exe",
            Path(base) / "Google" / "Chrome" / "Application" / "chrome.exe",
        ])
    for candidate in candidates:
        if candidate.exists():
            return str(candidate)
    for command in ("msedge", "chrome", "chromium", "chromium-browser", "google-chrome"):
        found = shutil.which(command)
        if found:
            return found
    return None


def open_app_window(url: str) -> None:
    browser = find_browser()
    if browser:
        profile = ROOT / ".browser-profile"
        profile.mkdir(exist_ok=True)
        args = [
            browser,
            f"--app={url}",
            f"--user-data-dir={profile}",
            "--window-size=1320,900",
            "--no-first-run",
            "--no-default-browser-check",
        ]
        try:
            subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return
        except OSError:
            pass
    webbrowser.open(url)


def main() -> int:
    parser = argparse.ArgumentParser(description="墨卷阅读本地服务")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"监听端口（默认 {DEFAULT_PORT}）")
    parser.add_argument("--open", action="store_true", help="启动后打开独立的浏览器应用窗口")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址（建议保持 127.0.0.1）")
    args = parser.parse_args()

    handler = functools.partial(Handler, directory=str(ROOT))
    ThreadingHTTPServer.allow_reuse_address = True
    try:
        server = ThreadingHTTPServer((args.host, args.port), handler)
    except OSError as exc:
        print(f"端口 {args.port} 已被占用或无法监听：{exc}", file=sys.stderr)
        print(f"换一个端口试试：python server.py --port {args.port + 1} --open", file=sys.stderr)
        return 1

    url = f"http://{args.host}:{args.port}/"
    print("墨卷阅读 已启动")
    print(f"  地址：{url}")
    print("  关闭这个窗口即可停止本地服务。")
    print("  书籍与进度保存在当前浏览器配置中，不会上传到网络。")
    sys.stdout.flush()

    if args.open:
        threading.Thread(target=lambda: (time.sleep(0.35), open_app_window(url)), daemon=True).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n墨卷阅读已停止。")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

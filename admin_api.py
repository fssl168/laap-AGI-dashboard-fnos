#!/usr/bin/env python3
"""
LAAP Admin API 服务器

为 admin_dashboard.html 提供 HTTP API 桥接：
  /api/v1/service/* → 调用 service-api.sh（启动/停止/重启/状态/日志）
  /api/v1/update/*  → 调用 update_manager.py（检查/拉取/应用/回滚/状态）

设计原则：
  - 仅使用 Python 标准库（http.server），无需安装 FastAPI/Flask
  - 所有响应统一 JSON 格式 {code, message, data?}
  - 子进程输出原样透传（service-api.sh 和 update_manager.py 已输出 JSON）
  - 默认监听 127.0.0.1:15173（仅本机访问，需 admin token 鉴权可后续叠加）

启动：
  python3 admin_api.py
  python3 admin_api.py --port 15173 --host 0.0.0.0

环境变量：
  LAAP_ADMIN_PORT  : 监听端口（默认 15173）
  LAAP_ADMIN_HOST  : 监听地址（默认 127.0.0.1）
  LAAP_ROOT        : 项目根目录（自动探测）
"""

import argparse
import json
import os
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs


# ── 配置 ────────────────────────────────────────────────
def _detect_root():
    p = Path(__file__).resolve().parent
    for _ in range(5):
        if (p / ".git").exists() or (p / ".gitignore").exists():
            return p
        if p.parent == p:
            break
        p = p.parent
    return Path(__file__).resolve().parent.parent


LAAP_ROOT = Path(os.environ.get("LAAP_ROOT") or _detect_root())
CMD_DIR = Path(__file__).resolve().parent  # 项目根目录（本脚本所在）
# service-api.sh 仍位于 fnpack/cmd/（未跟随 .py 迁移至根目录）
SERVICE_API = LAAP_ROOT / "fnpack" / "cmd" / "service-api.sh"
UPDATE_MGR = LAAP_ROOT / "update_manager.py"


# ── 子进程调用 ──────────────────────────────────────────
def run_subproc(cmd, timeout=300):
    """运行子进程并返回 (rc, stdout, stderr)"""
    try:
        # shell=True 便于组合 bash/python 命令；cwd 设为 LAAP_ROOT 保证 git 上下文正确
        r = subprocess.run(
            cmd, cwd=str(LAAP_ROOT), shell=True,
            capture_output=True, text=True, timeout=timeout,
        )
        return r.returncode, (r.stdout or "").strip(), (r.stderr or "").strip()
    except subprocess.TimeoutExpired:
        return 124, "", f"命令超时: {cmd}"
    except Exception as e:
        return 125, "", str(e)


def relay_json(out, err, fallback_msg):
    """把子进程 JSON 输出原样转发；若不是 JSON 则包装为统一格式"""
    out = (out or "").strip()
    if not out:
        # 没有标准输出 → 用 stderr 或 fallback
        msg = err or fallback_msg
        return {"code": 1, "message": msg}
    try:
        return json.loads(out)
    except json.JSONDecodeError:
        # 非结构化输出（如 service-api.sh logs 的纯文本）
        return {"code": 0, "message": "ok", "data": {"text": out}}


# ── HTTP Handler ────────────────────────────────────────
class AdminHandler(BaseHTTPRequestHandler):
    # 静音默认访问日志（自己实现精简日志）
    def log_message(self, fmt, *args):
        sys.stderr.write(f"[{time.strftime('%H:%M:%S')}] {self.address_string()} {fmt % args}\n")

    # ── 路由分发 ──
    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_OPTIONS(self):
        # CORS 预检
        self._send_cors(204)
        self.end_headers()

    def _dispatch(self, method):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        # CORS（admin 面板与 API 同源时无害；跨域时允许）
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

        # 路由表：handler 统一接收 qs（dict），可忽略
        routes = {
            # 服务控制（透传 service-api.sh）
            ("GET",  "/api/v1/service/status"): lambda qs: self._service_action("status"),
            ("GET",  "/api/v1/service/logs"):    self._service_logs,
            ("POST", "/api/v1/service/start"):   lambda qs: self._service_action("start"),
            ("POST", "/api/v1/service/stop"):    lambda qs: self._service_action("stop"),
            ("POST", "/api/v1/service/restart"): lambda qs: self._service_action("restart"),
            # 远程更新（透传 update_manager.py）
            ("POST", "/api/v1/update/check"):    lambda qs: self._update_action("check"),
            ("POST", "/api/v1/update/pull"):     lambda qs: self._update_action("pull"),
            ("POST", "/api/v1/update/apply"):    lambda qs: self._update_action("apply"),
            ("POST", "/api/v1/update/rollback"): lambda qs: self._update_action("rollback"),
            ("GET",  "/api/v1/update/status"):   lambda qs: self._update_action("status"),
        }

        handler = routes.get((method, path))
        if handler:
            try:
                payload = handler(qs)
                self._json(200, payload)
            except Exception as e:
                self._json(200, {"code": 1, "message": f"内部错误: {e}"})
        else:
            self._json(404, {"code": 404, "message": f"路由不存在: {method} {path}"})

    # ── 服务控制 ──
    def _service_action(self, action):
        if not SERVICE_API.exists():
            return {"code": 1, "message": f"service-api.sh 不存在: {SERVICE_API}"}
        rc, out, err = run_subproc(f"bash {SERVICE_API} {action}", timeout=60)
        return relay_json(out, err, f"服务 {action} 失败 (rc={rc})")

    def _service_logs(self, qs):
        tail = (qs.get("tail", ["100"])[0]) if qs else "100"
        if not SERVICE_API.exists():
            return {"code": 1, "message": "service-api.sh 不存在"}
        rc, out, err = run_subproc(f"bash {SERVICE_API} logs {tail}", timeout=30)
        # logs 输出是纯文本，直接包装
        return {"code": 0, "message": "ok", "data": {"text": out or err or "暂无日志"}}

    # ── 远程更新 ──
    def _update_action(self, action):
        if not UPDATE_MGR.exists():
            return {"code": 1, "message": f"update_manager.py 不存在: {UPDATE_MGR}"}
        # status/check 较快，apply/pull/rollback 可能慢，给足超时
        timeout = 600 if action in ("apply", "pull", "rollback") else 180
        rc, out, err = run_subproc(f"python3 {UPDATE_MGR} {action}", timeout=timeout)
        return relay_json(out, err, f"更新 {action} 失败 (rc={rc})")

    # ── 工具 ──
    def _send_cors(self, status):
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def _json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)


# ── 入口 ────────────────────────────────────────────────
def main():
    parser = argparse.ArgumentParser(description="LAAP Admin API Server")
    parser.add_argument("--host", default=os.environ.get("LAAP_ADMIN_HOST", "127.0.0.1"),
                        help="监听地址（默认 127.0.0.1）")
    parser.add_argument("--port", type=int, default=int(os.environ.get("LAAP_ADMIN_PORT", "15173")),
                        help="监听端口（默认 15173）")
    args = parser.parse_args()

    print("=" * 60)
    print(" LAAP Admin API Server")
    print("=" * 60)
    print(f"  Root:  {LAAP_ROOT}")
    print(f"  Host:  {args.host}")
    print(f"  Port:  {args.port}")
    print(f"  Service API: {SERVICE_API} ({'OK' if SERVICE_API.exists() else 'MISSING'})")
    print(f"  Update Mgr:  {UPDATE_MGR} ({'OK' if UPDATE_MGR.exists() else 'MISSING'})")
    print()
    print("  Routes:")
    print("    GET  /api/v1/service/status   → bash service-api.sh status")
    print("    GET  /api/v1/service/logs      → bash service-api.sh logs")
    print("    POST /api/v1/service/start     → bash service-api.sh start")
    print("    POST /api/v1/service/stop      → bash service-api.sh stop")
    print("    POST /api/v1/service/restart   → bash service-api.sh restart")
    print("    POST /api/v1/update/check      → python3 update_manager.py check")
    print("    POST /api/v1/update/pull       → python3 update_manager.py pull")
    print("    POST /api/v1/update/apply      → python3 update_manager.py apply")
    print("    POST /api/v1/update/rollback   → python3 update_manager.py rollback")
    print("    GET  /api/v1/update/status     → python3 update_manager.py status")
    print("=" * 60)
    print(f"Listening on http://{args.host}:{args.port}")
    print("Ctrl+C to stop")
    print()

    server = ThreadingHTTPServer((args.host, args.port), AdminHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n shutting down...")
        server.shutdown()


if __name__ == "__main__":
    main()

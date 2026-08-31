#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
LAAP AGI 飞牛网关 Unix Socket 代理
=================================
监听 ${TRIM_APPDEST}/web.sock，接收 fnOS 网关转发的带前缀请求，
剥离 /app/laap-AGI 前缀后按需分流：

  /app/laap-AGI/fngateway/health   → 网关健康检查（本进程应答）
  /app/laap-AGI/fngateway/status   → 网关状态页（反代到 dashboard 端口）
  /app/laap-AGI/fngateway/*        → 反代到 dashboard 端口（隐藏前端 15173）
  /app/laap-AGI/                   → 服务 fpk 自带前端（量化控制台）
  /app/laap-AGI/static/*           → 服务 fpk 自带静态资源
  /app/laap-AGI/v1/*, /ws, ...     → 反代到后端 API 端口（11546）

环境变量：
  LAAP_SOCK_PATH    web.sock 绝对路径（必填，由启动脚本注入）
  LAAP_PREFIX_PATH  网关前缀（默认 /app/laap-AGI）
  LAAP_WWW_ROOT     fpk 前端根目录（默认本进程所在目录的 ../app）
  LAAP_API_PORT     后端 API 端口（默认 11546）
  LAAP_ADMIN_PORT   dashboard 隐藏前端端口（默认 15173）
"""

import asyncio
import json
import mimetypes
import os
import sys
import time
from urllib.parse import urlsplit

from aiohttp import web, ClientSession, WSMsgType

# ── 配置（启动脚本注入）────────────────────────────────────────────
PREFIX = (os.environ.get("LAAP_PREFIX_PATH") or "/app/laap-AGI").rstrip("/")
SOCK_PATH = os.environ.get("LAAP_SOCK_PATH") or ""
API_PORT = int(os.environ.get("LAAP_API_PORT") or "11546")
ADMIN_PORT = int(os.environ.get("LAAP_ADMIN_PORT") or "15173")
BACKEND_HOST = "127.0.0.1"

# fpk 前端根目录：优先环境变量，其次脚本同级的 ../app（fpk 解压布局）
_HERE = os.path.dirname(os.path.abspath(__file__))
WWW_ROOT = os.environ.get("LAAP_WWW_ROOT") or os.path.normpath(
    os.path.join(_HERE, "..", "app"))

API_BASE = f"http://{BACKEND_HOST}:{API_PORT}"
ADMIN_BASE = f"http://{BACKEND_HOST}:{ADMIN_PORT}"

START_TIME = time.time()

_session = None


def log(msg: str) -> None:
    print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} [gateway] {msg}", flush=True)


def strip_prefix(path: str) -> str:
    """剥离网关前缀；无前缀则原样返回（直连兼容）。"""
    if path == PREFIX:
        return "/"
    if path.startswith(PREFIX + "/"):
        return path[len(PREFIX):]
    return path


# ── 网关自检端点 ──────────────────────────────────────────────────
async def handle_health(_request: web.Request) -> web.Response:
    return web.json_response({
        "status": "ok",
        "service": "laap-AGI",
        "uptime": int(time.time() - START_TIME),
    })


async def handle_status(_request: web.Request) -> web.Response:
    return web.json_response({
        "status": "running",
        "prefix": PREFIX,
        "sock": SOCK_PATH,
        "api_port": API_PORT,
        "admin_port": ADMIN_PORT,
        "www_root": WWW_ROOT,
        "uptime": int(time.time() - START_TIME),
    })


# ── 静态资源（fpk 自带前端）───────────────────────────────────────
async def handle_static(request: web.Request, path: str) -> web.Response:
    if path == "/":
        path = "/index.html"
    rel = path.lstrip("/")
    full = os.path.realpath(os.path.join(WWW_ROOT, rel))
    root = os.path.realpath(WWW_ROOT)
    if not full.startswith(root + os.sep) and full != root:
        return web.Response(status=403, text="Forbidden")
    if not os.path.isfile(full):
        return web.Response(status=404, text="Not Found")
    ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"

    # HTML 页面注入 <base> 标签，使浏览器相对路径基于网关前缀解析
    #（与 dsh-fnos rewriteFnGatewayHtml 行为一致）
    if "text/html" in ctype or rel == "index.html":
        try:
            body = open(full, "rb").read()
            if b"<base" not in body and b"</head>" in body:
                # 在 </head> 前注入 base 标签
                idx = body.index(b"</head>")
                prefix_bytes = f'<base href="{PREFIX}/">'.encode()
                body = body[:idx] + prefix_bytes + b"\n" + body[idx:]
                out_headers = dict({"Content-Type": ctype})
                return web.Response(body=body, status=200, headers=out_headers)
        except Exception:
            pass  # 注入失败不影响服务

    return web.FileResponse(full, headers={"Content-Type": ctype})


# ── HTTP 反向代理 ─────────────────────────────────────────────────
async def proxy_http(request: web.Request, base: str, path: str) -> web.StreamResponse:
    """把请求原样反代到 base+path，流式返回响应。"""
    query = request.query_string
    url = f"{base}{path}"
    if query:
        url += ("&" if "?" in url else "?") + query

    # 转发除 hop-by-hop 外的请求头；Host 由客户端重建
    headers = {
        k: v for k, v in request.headers.items()
        if k.lower() not in ("host", "content-length", "connection",
                             "keep-alive", "transfer-encoding", "upgrade")
    }

    body = await request.read()
    try:
        async with _session.request(
                request.method, url, data=body or None, headers=headers,
                allow_redirects=False, timeout=web.ClientTimeout(total=120)) as resp:
            resp_body = await resp.read()
            out_headers = {
                k: v for k, v in resp.headers.items()
                if k.lower() not in ("connection", "keep-alive", "transfer-encoding")
            }
            return web.Response(
                status=resp.status, body=resp_body, headers=out_headers)
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        log(f"反代失败 {request.method} {url}: {exc}")
        return web.json_response(
            {"error": "bad_gateway", "message": str(exc)}, status=502)


# ── WebSocket 反向代理 ────────────────────────────────────────────
async def proxy_ws(request: web.Request, base: str, path: str) -> web.WebSocketResponse:
    """双向桥接 WebSocket：客户端 <-> 后端。"""
    ws_server = web.WebSocketResponse(heartbeat=30, autoclose=True)
    await ws_server.prepare(request)

    url = base.replace("http", "ws", 1) + path
    try:
        async with _session.ws_connect(url, timeout=30) as ws_client:
            async def pump_client_to_server():
                async for msg in ws_client:
                    if msg.type == WSMsgType.TEXT:
                        await ws_server.send_str(msg.data)
                    elif msg.type == WSMsgType.BINARY:
                        await ws_server.send_bytes(msg.data)
                    elif msg.type == WSMsgType.CLOSE:
                        await ws_server.close()
                        break

            pump_task = asyncio.create_task(pump_client_to_server())
            try:
                async for msg in ws_server:
                    if msg.type == WSMsgType.TEXT:
                        await ws_client.send_str(msg.data)
                    elif msg.type == WSMsgType.BINARY:
                        await ws_client.send_bytes(msg.data)
                    elif msg.type == WSMsgType.CLOSE:
                        await ws_client.close()
                        break
            finally:
                pump_task.cancel()
                try:
                    await pump_task
                except (asyncio.CancelledError, Exception):
                    pass
    except Exception as exc:
        log(f"WebSocket 反代失败 {url}: {exc}")
    return ws_server


# ── 统一入口：路由分流 ────────────────────────────────────────────
async def router(request: web.Request) -> web.StreamResponse:
    raw_path = request.raw_path.split("?")[0] or "/"
    path = strip_prefix(raw_path)

    is_ws = request.headers.get("Upgrade", "").lower() == "websocket"

    # 1) 网关自检
    if path == "/fngateway/health":
        return await handle_health(request)
    if path == "/fngateway/status":
        return await handle_status(request)

    # 2) WebSocket 一律反代到后端 API
    if is_ws:
        return await proxy_ws(request, API_BASE, path)

    # 3) dashboard 隐藏前端（fngateway/）→ dashboard 端口
    if path == "/fngateway" or path.startswith("/fngateway/"):
        dash_path = path[len("/fngateway"):] or "/"
        return await proxy_http(request, ADMIN_BASE, dash_path)

    # 4) 后端 API（/v1/* 等）
    if path.startswith("/v1/") or path in ("/health", "/v1"):
        return await proxy_http(request, API_BASE, path)

    # 5) 其余 → fpk 自带前端（量化控制台 / 静态资源）
    return await handle_static(request, path)


async def main() -> None:
    global _session
    if not SOCK_PATH:
        log("LAAP_SOCK_PATH 未设置，退出")
        sys.exit(1)

    # 清理残留 socket 文件
    try:
        os.remove(SOCK_PATH)
    except FileNotFoundError:
        pass

    _session = ClientSession()

    app = web.Application()
    app.router.add_route("*", "/{tail:.*}", router)

    runner = web.AppRunner(app, access_log=None)
    try:
        await runner.setup()
        site = web.UnixSite(runner, SOCK_PATH)
        await site.start()
    except Exception as exc:
        log(f"UnixSocket 监听失败 [{SOCK_PATH}]: {exc}")
        await _session.close()
        sys.exit(1)

    # 放宽 socket 权限，保证 fnOS 网关进程可连接
    try:
        os.chmod(SOCK_PATH, 0o777)
    except OSError:
        pass

    log(f"网关代理已启动: {SOCK_PATH} -> API:{API_PORT} / Admin:{ADMIN_PORT}")
    log(f"  Prefix: {PREFIX}, WWW: {WWW_ROOT}")

    try:
        await asyncio.Event().wait()
    except (KeyboardInterrupt, asyncio.CancelledError):
        pass
    finally:
        await runner.cleanup()
        await _session.close()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass

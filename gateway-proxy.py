#!/usr/bin/env python3
"""
LAAP AGI 飞牛网关路由中间件

功能：
  - 剥离 /app/laap-AGI 前缀，转发到后端 API
  - 支持 WebSocket 升级（/ws → /v1/quant/events/ws）
  - 静态资源服务（/static/* → www/ 目录）
  - 模板渲染（/templates/* → templates/ 目录）

用法（在 laap_brain/api.py 中引入）：

    from gateway_proxy import GatewayMiddleware

    app = FastAPI()
    app = GatewayMiddleware(app, prefix="/app/laap-AGI")

或在 ASGI 启动时包装：

    uvicorn.run(GatewayMiddleware(app, prefix="/app/laap-AGI"), ...)

路由映射：
  /app/laap-AGI/                      → / (Dashboard 首页)
  /app/laap-AGI/v1/*                  → /v1/* (后端 API)
  /app/laap-AGI/ws                    → /v1/quant/events/ws (WebSocket)
  /app/laap-AGI/static/*              → /static/* (静态资源)
  /app/laap-AGI/templates/*           → /templates/* (模板渲染)
  /app/laap-AGI/fngateway/health      → 健康检查
  /app/laap-AGI/fngateway/status      → 服务状态
"""

import os
import json
import time
import asyncio
from urllib.parse import parse_qs, urlparse


class GatewayMiddleware:
    """ASGI 中间件：剥离飞牛网关前缀，路由到后端"""

    def __init__(self, app, prefix="/app/laap-AGI"):
        self.app = app
        self.prefix = prefix.rstrip("/")
        self.prefix_len = len(self.prefix)
        self.start_time = time.time()

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            await self._handle_http(scope, receive, send)
        elif scope["type"] == "websocket":
            await self._handle_ws(scope, receive, send)
        else:
            await self.app(scope, receive, send)

    async def _handle_http(self, scope, receive, send):
        path = scope.get("path", "/")

        # 健康检查 / 状态路由
        if path == f"{self.prefix}/fngateway/health":
            await self._json_response(send, 200, {
                "status": "ok",
                "service": "laap-AGI",
                "uptime": int(time.time() - self.start_time),
            })
            return

        if path == f"{self.prefix}/fngateway/status":
            await self._json_response(send, 200, {
                "status": "running",
                "prefix": self.prefix,
                "backend_port": os.environ.get("LAAP_API_PORT", "11546"),
                "admin_port": os.environ.get("LAAP_ADMIN_PORT", "15173"),
                "gateway_mode": os.environ.get("LAAP_GATEWAY_MODE", "auto"),
            })
            return

        # 剥离前缀
        if path.startswith(self.prefix):
            stripped = path[self.prefix_len:]
            if not stripped.startswith("/"):
                stripped = "/" + stripped
            scope = dict(scope)
            scope["path"] = stripped
            # 保留原始路径在 headers 中（供后端感知网关前缀）
            self._inject_header(scope, "X-Gateway-Prefix", self.prefix)
            self._inject_header(scope, "X-Forwarded-Prefix", self.prefix)
            await self.app(scope, receive, send)
        else:
            # 无前缀请求直通（直连模式）
            await self.app(scope, receive, send)

    async def _handle_ws(self, scope, receive, send):
        path = scope.get("path", "/")

        # /app/laap-AGI/ws → /v1/quant/events/ws
        if path == f"{self.prefix}/ws":
            scope = dict(scope)
            scope["path"] = "/v1/quant/events/ws"
            self._inject_header(scope, "X-Gateway-Prefix", self.prefix)
            await self.app(scope, receive, send)
        elif path.startswith(self.prefix):
            # 其他 WS 路径剥离前缀
            stripped = path[self.prefix_len:]
            if not stripped.startswith("/"):
                stripped = "/" + stripped
            scope = dict(scope)
            scope["path"] = stripped
            await self.app(scope, receive, send)
        else:
            await self.app(scope, receive, send)

    def _inject_header(self, scope, name, value):
        """注入 HTTP 头到 ASGI scope"""
        headers = scope.get("headers", [])
        headers = [[name.encode(), value.encode()] + h for h in headers]
        # 去重：移除同名旧头
        headers = [[k, v] for k, v in headers if k.decode().lower() != name.lower()]
        headers.append([name.encode(), value.encode()])
        scope["headers"] = headers

    async def _json_response(self, send, status, data):
        body = json.dumps(data, ensure_ascii=False).encode()
        await send({
            "type": "http.response.start",
            "status": status,
            "headers": [
                [b"content-type", b"application/json; charset=utf-8"],
                [b"content-length", str(len(body)).encode()],
            ],
        })
        await send({
            "type": "http.response.body",
            "body": body,
        })


class WSGIGatewayMiddleware:
    """WSGI 版本（用于 Flask / Django 等 WSGI 框架）

    用法：
        app = WSGIGatewayMiddleware(app, prefix="/app/laap-AGI")
    """

    def __init__(self, app, prefix="/app/laap-AGI"):
        self.app = app
        self.prefix = prefix.rstrip("/")
        self.prefix_len = len(self.prefix)

    def __call__(self, environ, start_response):
        path = environ.get("PATH_INFO", "/")

        # 剥离前缀
        if path.startswith(self.prefix):
            stripped = path[self.prefix_len:]
            if not stripped.startswith("/"):
                stripped = "/" + stripped
            environ["PATH_INFO"] = stripped
            environ["HTTP_X_GATEWAY_PREFIX"] = self.prefix
            environ["HTTP_X_FORWARDED_PREFIX"] = self.prefix

            # SCRIPT_INFO 调整
            script_name = environ.get("SCRIPT_NAME", "")
            environ["SCRIPT_NAME"] = script_name + self.prefix

        # WebSocket 升级路径映射
        if environ.get("PATH_INFO") == "/ws":
            environ["PATH_INFO"] = "/v1/quant/events/ws"

        return self.app(environ, start_response)


def init_routes(app, prefix="/app/laap-AGI"):
    """FastAPI 路由注册：网关健康检查 + 状态端点

    在 api.py 中调用：
        from gateway_proxy import init_routes
        init_routes(app, prefix=os.environ.get("LAAP_PREFIX_PATH", "/app/laap-AGI"))
    """
    try:
        from fastapi import Request
        from fastapi.responses import JSONResponse

        @app.get(f"{prefix}/fngateway/health")
        async def gateway_health():
            return JSONResponse({
                "status": "ok",
                "service": "laap-AGI",
                "timestamp": int(time.time()),
            })

        @app.get(f"{prefix}/fngateway/status")
        async def gateway_status():
            return JSONResponse({
                "status": "running",
                "prefix": prefix,
                "backend_port": os.environ.get("LAAP_API_PORT", "11546"),
                "admin_port": os.environ.get("LAAP_ADMIN_PORT", "15173"),
                "gateway_mode": os.environ.get("LAAP_GATEWAY_MODE", "auto"),
            })

    except ImportError:
        # FastAPI 不可用时跳过路由注册
        pass


if __name__ == "__main__":
    # 独立运行：反向代理模式
    import sys

    prefix = os.environ.get("LAAP_PREFIX_PATH", "/app/laap-AGI")
    backend = os.environ.get("LAAP_API_PORT", "11546")

    print(f"LAAP Gateway Proxy")
    print(f"  Prefix:  {prefix}")
    print(f"  Backend: http://127.0.0.1:{backend}")
    print(f"  Routes:")
    print(f"    {prefix}/                  → Dashboard")
    print(f"    {prefix}/v1/*               → Backend API")
    print(f"    {prefix}/ws                 → WebSocket")
    print(f"    {prefix}/fngateway/health   → Health check")
    print(f"    {prefix}/fngateway/status    → Status")

# LAAP AGI FPKG 项目创建完成

基于 `dsh-fpkg-builder` skill，为飞牛 fnOS 打造 LAAP 量化交易系统 FPKG 安装包。

## 📁 项目位置

`D:/laap-AGI-dashboard-fnos/`

---

## ✅ 已完成配置

### 1. FPKG 核心配置

| 文件 | 关键内容 |
|------|----------|
| `fnpack/manifest` | appname=laap-AGI, version=1.0.7, micro_app=true, install_dep_apps=python3 |
| `fnpack/config/privilege` | run-as=package, username=trim.laap（可选 root） |
| `fnpack/cmd/main` | PID管理 + pkill兜底 + 动态路径检测 |
| `fnpack/cmd/service-api.sh` | 服务启停 API（status/start/stop/restart/logs），被 admin_api.py 调用 |
| `admin_api.py` | Admin HTTP API 桥接服务器（`/api/v1/{service,update}/*`），监听 15173 |
| `update_manager.py` | 远程更新管理器（check/pull/apply/rollback），审计 + 事件推送 |
| `gateway-proxy.py` | 飞牛网关路由中间件（剥离 `/app/laap-AGI` 前缀，转发 WS） |
| `fnpack/wizard/install` | 双步骤向导：存储+权限+网关模式+模块选择 |
| `fnpack/wizard/uninstall` | 服务停止 + 符号链接清理 |

### 2. 多模式访问支持

```javascript
// access-config.js 实现三种访问模式
window.LAAP_ACCESS_MODE = 'auto' | 'gateway' | 'direct' | 'proxy'
window.LAAP_PREFIX_PATH = '/app/laap-AGI'  // 飞牛网关前缀
window.LAAP_API_BASE = window.LAAP_PREFIX_PATH
window.LAAP_ACCESS_CONFIG = {
  mode: 'gateway',
  prefix: '/app/laap-AGI',
  apiUrl: '/app/laap-AGI/v1',
  wsUrl: 'wss://host/app/laap-AGI/ws'
}
```

| 模式 | 说明 | URL 示例 |
|------|------|----------|
| **gateway** | 飞牛统一网关 | http://NAS:5667/app/laap-AGI/ |
| **direct** | 直连端口 | http://NAS:15173/ |
| **proxy** | 外部反代 | https://domain/laap/ |

### 3. 页面模板

| 模板 | 用途 | 特征 |
|------|------|------|
| `templates/auth_login.html` | 访问验证页 | 密码输入、锁定冷却、防暴力破解 |
| `templates/gateway_status.html` | 服务状态页 | 启动中/运行中/错误、自动刷新倒计时 |
| `templates/access_select.html` | 多模式选择页 | 三种访问方式可视化选择 |
| `templates/admin_dashboard.html` | LAAP Admin后台 | 系统概览、用户/模型管理、快捷操作 |

### 4. 功能模块

| 模块 | 说明 | 默认启用 |
|------|------|---------|
| LAAP Admin | 管理后台（系统配置、用户管理、模型管理） | ✅ |
| LAAP Dashboard | 量化交易面板（股票监控、策略回测、实盘模拟） | ✅ |
| LAAP Mobile | 移动端视图（响应式布局） | ✅ |

---

## 🚀 构建命令

```powershell
# Windows 本地构建
cd D:\laap-AGI-dashboard-fnos
bash build-local.sh                    # 同步 www + 检查文件
cd fnpack
.\fnpack-1.2.3-windows-amd64 build     # 打包 FPKG
# 产物: dist\laap-AGI-x86-v1.0.7.fpk
```

---

## 📦 部署步骤

### 1. 上传 FPKG

```bash
scp -P 18922 D:/laap-AGI-dashboard-fnos/dist/laap-AGI-x86-v1.0.7.fpk \
    wolf@192.168.88.251:/tmp/
```

### 2. Web UI 安装

访问飞牛 NAS WebUI，上传 `/tmp/laap-AGI-x86-v1.0.7.fpk`，按向导配置：
- 数据存储位置：data（默认）或 share
- 运行权限：package（默认，使用 trim.laap）
- 网关接入模式：auto（推荐）或 gateway/direct
- 功能模块：全部勾选

### 3. 后安装配置（NAS 上执行）

```bash
# 创建符号链接
sudo ln -sf /vol1/@appdata/trim.hermes/workspace/laap-AGI \
    /vol1/@appcenter/laap/laap-AGI

# 验证 Python venv
cd /vol1/@appcenter/laap/laap-AGI
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# 重启服务
sudo /etc/init.d/S99laap restart
```

---

## 🌐 访问地址

| 入口 | URL |
|------|-----|
| 飞牛网关 | `http://192.168.88.251:5667/app/laap-AGI/` |
| Admin 后台 | `http://192.168.88.251:15173/` |
| 后端 API | `http://127.0.0.1:11546/v1/status` |

---

## 📊 对比 DSH 参考项目

| 特性 | DSH | LAAP |
|------|-----|------|
| 后端语言 | Go | Python |
| 前端框架 | Vue 3 + TS | 原生 HTML/JS |
| 嵌入方式 | Go embed.FS | 独立 www/ 目录 |
| 权限配置 | root（默认） | trim.laap（Package） |
| 依赖应用 | nodejs_v24 | python3 |
| 网关适配 | fngateway.go | access-config.js |
| 模板引擎 | Go html/template | 静态 HTML + Jinja2 |

---

## ⚠️ 注意事项

1. **trim.laap 用户权限**：需确保用户对 laap-AGI 目录有读写权限
2. **Python venv**：需在 NAS 上手动创建虚拟环境并安装依赖
3. **符号链接**：如无法直接写入 @appdata，需通过符号链接间接访问
4. **防火墙**：确保端口 15173、11546 在 NAS 上开放

---

## 📝 后续优化建议

1. 添加 `templates/market_trending.html` - 实时行情展示模板
2. 实现 `api.py` 的 `/app/laap-AGI/fngateway/*` 路由匹配
3. 增加 WebSocket 重连机制（当前依赖 access-config.js 检测）
4. 优化 Service Worker 缓存策略（移动端离线访问）

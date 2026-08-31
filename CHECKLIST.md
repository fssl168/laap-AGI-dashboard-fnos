# LAAP AGI FPKG 项目创建完成

## 📁 项目位置

`D:/laap-AGI/laap-AGI-fnos/`

## ✅ 已完成配置

### 1. manifest（应用清单）
```
appname               = laap-AGI
version               = 1.0.6
display_name          = LAAP AGI 量化交易
micro_app             = true          # 飞牛微应用模式
install_dep_apps      = python3       # 依赖 Python 3
arch                  = x86_64
platform              = x86
```

### 2. privilege（权限配置）
```json
{
    "defaults": {
        "run-as": "root"
    }
}
```

### 3. cmd/main（生命周期管理）
- **启动**: 设置 M4+M2+每日量化环境变量，运行 `python -m laap_brain.api --port 11546`
- **停止**: SIGTERM → 10秒等待 → SIGKILL 兜底
- **PID 管理**: `${TRIM_PKGVAR}/app.pid`
- **日志**: `${TRIM_PKGVAR}/info.log`

### 3.5 根目录 .py 脚本（运维工具）
- **admin_api.py**: Admin HTTP API 桥接服务器（`/api/v1/{service,update}/*`），监听 `127.0.0.1:15173`
- **update_manager.py**: 远程更新管理器（check/pull/apply/rollback），审计日志写入 `update.log`，事件推送至 `updates/events.jsonl`
- **gateway-proxy.py**: 飞牛网关路由中间件，剥离 `/app/laap-AGI` 前缀并转发 WebSocket
- 调用关系：`admin_dashboard.html → admin_api.py → {service-api.sh, update_manager.py}`

### 4. www 资源
- 从 `D:/laap-AGI/dashboard/desktop/www/` 同步
- 包含完整的 LAAP 前端界面（index.html + static/）

### 5. wizard 模板
- `install`: 安装向导脚本
- `uninstall`: 卸载向导脚本

### 6. 图标文件
- `ICON.PNG` (128x128)
- `ICON_256.PNG` (256x256)

## 🚀 下一步操作

### 1. 构建 FPKG（Windows）

```powershell
# 方式1: 使用本地脚本
cd D:\laap-AGI\laap-AGI-fnos
bash build-local.sh

# 方式2: 手动构建
cd fnpack
.\fnpack-1.2.3-windows-amd64 build
```

### 2. 部署到 NAS

```bash
# 上传 FPKG
scp -P 18922 dist/laap-AGI-x86-v1.0.6.fpk wolf@192.168.88.251:/tmp/

# 在飞牛 Web UI 安装 /tmp/laap-AGI-x86-v1.0.6.fpk
```

### 3. 验证部署

访问地址：
- 飞牛网关: `http://192.168.88.251:5667/app/laap-AGI/`
- 直接端口: `http://192.168.88.251:15173/`

## 📋 项目结构

```
laap-AGI-fnos/
├── build-fpkg.sh           # macOS/Linux 构建脚本
├── build-local.sh          # Windows 本地构建脚本
├── admin_api.py             # Admin HTTP API 桥接服务器
├── update_manager.py        # 远程更新管理器（check/pull/apply/rollback）
├── gateway-proxy.py         # 飞牛网关路由中间件
├── README.md               # 项目文档
├── dist/                   # FPKG 产物目录
└── fnpack/
    ├── manifest            # 应用清单
    ├── config/
    │   └── privilege       # 权限配置
    ├── cmd/
    │   ├── main            # 生命周期管理
    │   ├── post-install.sh # 安装后配置脚本
    │   ├── service-api.sh  # 服务启停 API 脚本
    │   └── setup.sh        # 权限配置脚本
    ├── app/
    │   └── www/            # 前端资源
    ├── wizard/
    │   ├── install         # 安装向导
    │   └── uninstall       # 卸载向导
    ├── ICON.PNG            # 应用图标
    └── ICON_256.PNG        # 高清图标
```

## 🔧 技术要点

### 环境变量配置
| 变量 | 值 | 说明 |
|------|---|------|
| `LAAP_TRSI_ENABLED` | 1 | M4 递归推理引擎 |
| `LAAP_EVO_ENABLED` | 1 | M2 进化调度器 |
| `LAAP_EVO_INTERVAL` | 3600 | 调度间隔（秒） |
| `LAAP_QUANT_DAILY` | 1 | 每日量化管线 |
| `LAAP_QUANT_DAILY_INTERVAL` | 86400 | 每日管线间隔（秒） |

### 启动命令
```bash
python -m laap_brain.api --port 11546
```

### 访问端口
- **后端 API**: 11546（laap_brain.api）
- **Dashboard**: 15173（dashboard.server）

## ⚠️ 注意事项

1. **Python 虚拟环境**: 确保 `laap-AGI/.venv/bin/python` 存在且可用
2. **防火墙**: 开放 11546、15173 端口（如不使用网关）
3. **数据目录**: `/vol1/@appdata/trim.hermes/workspace/laap-AGI` 需存在
4. **依赖项**: 确认 `install_dep_apps = python3` 与 NAS 预装的 Python 版本兼容

## 📊 对比参考

基于 `dsh-fpkg-builder` skill 分析，LAAP FPKG 与 DeepSeek Harness 的差异：

| 特性 | DeepSeek Harness | LAAP AGI |
|------|------------------|----------|
| 后端语言 | Go | Python |
| 前端嵌入 | Go embed.FS | 独立 www/ 目录 |
| 通信方式 | Unix Socket | HTTP 端口 |
| 权限配置 | root | root |
| 依赖项 | nodejs_v24 | python3 |
| 架构模式 | 微应用 | 微应用 |

---

**创建时间**: 2026-09-01  
**Skill 来源**: dsh-fpkg-builder v1.1.0

# LAAP AGI Dashboard FPKG 项目

基于 `dsh-fpkg-builder` skill 为 LAAP AGI Dashboard 创建的飞牛 fnOS FPKG 安装包项目。

## 项目结构

```
laap-AGI-dashboard-fnos/
├── build-fpkg.sh          # macOS/Linux 构建脚本
├── build-local.sh         # Windows 本地构建脚本
├── admin_api.py            # Admin HTTP API 桥接服务器（service/update 控制）
├── update_manager.py       # 远程更新管理器（check/pull/apply/rollback）
├── gateway-proxy.py        # 飞牛网关路由中间件（ASGI/WSGI）
├── dist/                  # FPKG 产物目录
├── README.md              # 项目文档
└── fnpack/
    ├── manifest           # 应用清单
    ├── config/
    │   └── privilege      # 权限配置（package + trim.laap）
    ├── cmd/
    │   ├── main           # 生命周期管理
    │   ├── post-install.sh # 安装后配置脚本
    │   ├── service-api.sh # 服务启停 API 脚本（被 admin_api.py 调用）
    │   └── setup.sh       # 权限配置脚本
    ├── app/
    │   └── www/           # 前端资源（从 dashboard 同步）
    ├── wizard/
    │   ├── install        # 安装向导
    │   └── uninstall      # 卸载向导
    ├── ICON.PNG           # 应用图标（128x128）
    └── ICON_256.PNG       # 应用图标（256x256）
```

## 快速构建

### Windows 环境

```powershell
# 进入项目目录
cd D:\laap-AGI-dashboard-fnos

# 运行本地构建脚本（同步 www 并检查文件）
bash build-local.sh

# 进入 fnpack 目录并打包
cd fnpack
.\fnpack-1.2.3-windows-amd64 build
```

## 关键配置

### manifest

```
appname               = laap-AGI
version               = 1.0.6
display_name          = LAAP AGI 量化交易
platform              = x86
micro_app             = true          # 飞牛微应用模式
install_dep_apps      = python3       # 依赖 Python 3
arch                  = x86_64
os_min_version        = 0.9.26
```

### privilege（Package 级别，使用 trim.laap 用户）

```json
{
    "defaults": {
        "run-as": "package",
        "username": "trim.laap"
    }
}
```

### cmd/main

- **启动**: 自动检测应用位置，以 `trim.laap` 用户运行 `python -m laap_brain.api --port 11546`
- **停止**: SIGTERM → 10秒等待 → SIGKILL 兜底
- **PID 管理**: `${TRIM_PKGVAR}/app.pid`
- **日志**: `${TRIM_PKGVAR}/info.log`
- **工作目录**: 优先使用 `${TRIM_APPDEST}/../laap-AGI`（符号链接），回退到 `/vol1/@appdata/trim.hermes/workspace/laap-AGI`

### 根目录 .py 脚本

| 脚本 | 用途 | 启动 |
|------|------|------|
| `admin_api.py` | Admin HTTP API 桥接服务器（服务控制 + 远程更新） | `python3 admin_api.py` |
| `update_manager.py` | 远程更新管理器（check/pull/apply/rollback） | `python3 update_manager.py check` |
| `gateway-proxy.py` | 飞牛网关路由中间件（剥离 `/app/laap-AGI` 前缀） | 由主应用 ASGI 加载 |

- `admin_api.py` 默认监听 `127.0.0.1:15173`，路由前缀 `/api/v1/{service,update}/*`
- `update_manager.py` 通过 `admin_api.py` 调用，审计日志写入 `update.log`，事件推送至 `updates/events.jsonl`
- `gateway-proxy.py` 在 `laap_brain.api` 中以中间件形式加载，剥离飞牛网关前缀并转发 WebSocket

## 访问地址

| 方式 | URL |
|------|-----|
| 飞牛网关 | `http://<NAS_IP>:5667/app/laap-AGI/` |
| 直接端口 | `http://<NAS_IP>:15173/` |
| 后端 API | `http://<NAS_IP>:11546/v1/status` |

## 部署步骤

### 1. 构建 FPKG

```powershell
cd D:\laap-AGI-dashboard-fnos
bash build-local.sh
cd fnpack
.\fnpack-1.2.3-windows-amd64 build
```

### 2. 上传到 NAS

```bash
scp -P 18922 dist/laap-AGI-x86-v1.0.6.fpk wolf@192.168.88.251:/tmp/
```

### 3. Web UI 安装

1. 登录飞牛 Web UI
2. 安装应用 → 选择 `/tmp/laap-AGI-x86-v1.0.6.fpk`
3. 等待安装完成

### 4. 运行安装后配置

```bash
# SSH 登录 NAS
ssh wolf@192.168.88.251

# 执行安装后配置
sudo bash /vol1/@appcenter/laap/cmd/post-install.sh
```

或者手动执行：
```bash
# 创建符号链接
sudo ln -sf /vol1/@appdata/trim.hermes/workspace/laap-AGI /vol1/@appcenter/laap/laap-AGI

# 验证权限
ls -la /vol1/@appcenter/laap/laap-AGI
```

## 验证清单

- [ ] `manifest` 版本号正确（1.0.6）
- [ ] `privilege.run-as = package`, `username = trim.laap`
- [ ] `cmd/main` 可执行（chmod +x）
- [ ] `cmd/main` 使用 `su -s /bin/bash trim.laap` 启动服务
- [ ] 符号链接已创建: `/vol1/@appcenter/laap/laap-AGI` → `/vol1/@appdata/trim.hermes/workspace/laap-AGI`
- [ ] `app/www/index.html` 存在
- [ ] `app/www/static/` 目录下包含所有 JS/CSS 文件
- [ ] 图标文件已复制（ICON.PNG, ICON_256.PNG）
- [ ] FPKG 产物存在于 `dist/` 目录

## 技术要点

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
# 以 trim.laap 用户身份启动
su -s /bin/bash trim.laap -c "python -m laap_brain.api --port 11546"
```

### 目录结构

```
/vol1/@appcenter/laap/           ← trim.laap 应用目录（FPKG安装位置）
├── bin/                          ← 后端二进制（如有）
├── www/                          ← 前端静态资源
├── web.sock                      ← Unix Socket（由网关反代）
└── laap-AGI  → 符号链接 → /vol1/@appdata/trim.hermes/workspace/laap-AGI

/vol1/@appdata/trim.hermes/workspace/laap-AGI/  ← LAAP AGI 源代码和数据
├── laap_brain/
├── .venv/
├── logs/
└── ...
```

### 所需依赖

- **Python 3**: `install_dep_apps = python3`
- **venv**: `${LAAP_ROOT}/.venv/bin/python`
- **用户**: `trim.laap`（Package 级别权限）
- **组**: `AppUsers`, `TrimApiUsers`, `trim.laap`

## 权限问题解决方案

### 问题：trim.laap 用户对 laap-AGI 目录只有读权限

**原因**: `laap-AGI` 目录属于 `trim.hermes:trim.hermes`，而 `trim.laap` 不在该组中。

**解决方案**:

1. **符号链接方案**（推荐）:
   ```bash
   sudo ln -sf /vol1/@appdata/trim.hermes/workspace/laap-AGI /vol1/@appcenter/laap/laap-AGI
   ```

2. **修改目录权限**（需要 sudo）:
   ```bash
   sudo chown -R trim.laap:AppUsers /vol1/@appdata/trim.hermes/workspace/laap-AGI
   ```

3. **添加用户到组**:
   ```bash
   sudo usermod -aG trim.hermes trim.laap
   ```

## 参考资料

- DSH FPKG Skill: `dsh-fpkg-builder`
- LAAP Dashboard 源码: `D:/laap-AGI/dashboard/desktop/www/`
- 飞牛应用规范: https://www.kancloud.cn/trim/developer-docs/

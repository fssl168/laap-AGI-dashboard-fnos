# LAAP Admin 服务控制功能说明

## ✅ 已实现的功能

### 1. 前端控制按钮（admin_dashboard.html）

| 按钮 | 功能 | API 调用 |
|------|------|---------|
| ▶ **启动服务** | 启动 LAAP 后端服务 | POST `/api/v1/service/start` |
| ⏹ **停止服务** | 优雅停止服务（SIGTERM→SIGKILL） | POST `/api/v1/service/stop` |
| 🔃 **重启服务** | 先停后启 | POST `/api/v1/service/restart` |
| 📊 **检查状态** | 刷新服务状态显示 | GET `/api/v1/service/status` |
| 📋 **查看日志** | 展开实时日志面板 | GET `/api/v1/service/logs` |

### 2. 后端 API 脚本（service-api.sh）

```bash
# 使用方式
bash service-api.sh status      # 检查服务状态
bash service-api.sh start       # 启动服务
bash service-api.sh stop        # 停止服务
bash service-api.sh restart     # 重启服务
bash service-api.sh logs 100    # 查看最后 100 行日志
```

**API 返回格式：**
```json
{
  "code": 0,
  "data": {
    "status": "running",
    "pid": 12345,
    "port": 11546
  }
}
```

### 3. 状态自动刷新

- 页面加载时自动检测服务状态
- 每 30 秒自动刷新状态
- 操作完成后立即更新 UI

---

## 🎨 UI 交互流程

```
用户点击"重启服务"
  ↓
弹出确认框 "确定要重启吗？服务将短暂中断约 3 秒"
  ↓
调用 /api/v1/service/restart
  ↓
显示反馈 "正在重启 LAAP 服务..."
  ↓
3 秒后显示 "✓ 服务重启成功"
  ↓
服务状态徽章变为 "● 运行中"
```

---

## 🔧 状态标识

| 状态 | 徽章样式 | 可用按钮 |
|------|---------|---------|
| running | 🟢 绿色 | 启动(禁用), 停止(可用), 重启(可用) |
| stopped | 🔴 红色 | 启动(可用), 停止(禁用), 重启(禁用) |
| starting | 🟡 黄色 | 全部禁用（等待启动完成） |

---

## 📝 与 DSH 对比

| 特性 | DSH | LAAP |
|------|-----|------|
| 服务控制按钮 | ❌ 无 | ✅ 有 |
| 状态徽章 | 模板渲染 | JS 动态更新 |
| 日志查看 | 静态嵌入 | 可折叠面板 |
| 确认对话框 | 简单 alert | 自定义样式 |
| 自动刷新 | ❌ 无 | ✅ 30秒间隔 |

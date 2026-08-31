#!/bin/bash
# LAAP AGI FPKG 安装后配置脚本
# 在飞牛 Web UI 安装完成后执行

set -e

APP_NAME="laap-AGI"
APP_DEST="/vol1/@appcenter/laap"
LAAP_SOURCE="/vol1/@appdata/trim.hermes/workspace/laap-AGI"
RUN_USER="trim.laap"
PREFIX="/app/laap-AGI"

echo "=========================================="
echo "LAAP AGI 安装后配置"
echo "=========================================="
echo ""

# 1. 创建符号链接
echo "[INFO] 步骤1: 创建符号链接..."
if [ ! -e "${APP_DEST}/laap-AGI" ]; then
    ln -sf "${LAAP_SOURCE}" "${APP_DEST}/laap-AGI"
    echo "[✓] 符号链接已创建: ${APP_DEST}/laap-AGI -> ${LAAP_SOURCE}"
else
    echo "[INFO] 符号链接已存在"
fi

# 2. 验证 Python venv
echo ""
echo "[INFO] 步骤2: 检查 Python venv..."
PYTHON_BIN="${LAAP_SOURCE}/.venv/bin/python"
if [ -f "${PYTHON_BIN}" ]; then
    echo "[✓] Python venv 存在: ${PYTHON_BIN}"
    "${PYTHON_BIN}" --version 2>/dev/null || echo "[INFO] Python 版本不可用"
else
    echo "[WARN] Python venv 不存在: ${PYTHON_BIN}"
    echo "[INFO] 请先创建 Python 虚拟环境:"
    echo "  cd ${LAAP_SOURCE}"
    echo "  python3 -m venv .venv"
    echo "  .venv/bin/pip install -r requirements.txt"
fi

# 3. 验证用户
echo ""
echo "[INFO] 步骤3: 验证用户权限..."
if id "${RUN_USER}" >/dev/null 2>&1; then
    echo "[✓] 用户 ${RUN_USER} 存在"
    groups "${RUN_USER}"
else
    echo "[WARN] 用户 ${RUN_USER} 不存在"
    echo "[INFO] 请在飞牛系统设置中创建 trim.laap 用户"
fi

# 4. 验证网关前缀路径
echo ""
echo "[INFO] 步骤4: 验证网关前缀..."
echo "  APP_DEST: ${APP_DEST}"
echo "  PREFIX: ${PREFIX}"
echo "  URL: http://<NAS_IP>:5667${PREFIX}/"

# 5. 测试访问
echo ""
echo "[INFO] 步骤5: 验证目录访问..."
ls -la "${LAAP_SOURCE}" | head -5
ls -la "${APP_DEST}" | grep -E "laap-AGI|www"

echo ""
echo "=========================================="
echo "[完成] 配置脚本执行完毕"
echo "=========================================="
echo ""
echo "访问地址:"
echo "  飞牛网关: http://<NAS_IP>:5667/app/laap-AGI/"
echo "  直接端口: http://<NAS_IP>:15173/"
echo "  后端API:  http://<NAS_IP>:11546/v1/status"
echo ""
echo "下一步操作:"
echo "1. 重启 FPKG 应用"
echo "2. 验证日志: tail -f ${LAAP_SOURCE}/laap-nas.log"

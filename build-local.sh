#!/bin/bash
# LAAP AGI FPKG 本地构建脚本（Windows 环境）
# 此脚本用于在开发机上同步 www 资源并准备 FPKG 包

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
FNPACK_DIR="${PROJECT_DIR}/fnpack"
DASHBOARD_WWW_DIR="D:/laap-dashboard-desktop-build/www"
DIST_DIR="${PROJECT_DIR}/dist"

echo "=================================================="
echo "[INFO] LAAP AGI FPKG 构建脚本"
echo "[INFO] 项目目录: ${PROJECT_DIR}"
echo "=================================================="

# 1. 检查依赖目录
if [ ! -d "${DASHBOARD_WWW_DIR}" ]; then
    echo "[ERROR] dashboard www 目录不存在: ${DASHBOARD_WWW_DIR}"
    echo "[HINT] 请先构建 dashboard: D:/laap-dashboard-desktop-build"
    exit 1
fi

# 2. 同步 www 资源
echo "[INFO] 同步 www 资源..."
rm -rf "${FNPACK_DIR}/app/www"
cp -r "${DASHBOARD_WWW_DIR}" "${FNPACK_DIR}/app/www"
echo "[INFO] ✓ www 同步完成"

# 3. 验证文件完整性
echo "[INFO] 验证文件完整性..."
for f in index.html static/api.js static/controller.js static/style.css; do
    if [ ! -f "${FNPACK_DIR}/app/www/${f}" ]; then
        echo "[ERROR] 缺失文件: ${f}"
        exit 1
    fi
done
echo "[INFO] ✓ 文件完整性检查通过"

# 4. 显示最终结构
echo ""
echo "=================================================="
echo "[INFO] FPKG 包结构:"
echo "=================================================="
find "${FNPACK_DIR}" -type f ! -path '*/.*' | grep -E '\.(manifest|sh|json|png|html|js|css)$' | head -20

echo ""
echo "=================================================="
echo "[INFO] 下一步操作:"
echo "=================================================="
echo "1. 进入目录: cd ${FNPACK_DIR}"
echo "2. 构建 FPKG: ./fnpack-1.2.3-windows-amd64 build"
echo "3. 产物位置: ${DIST_DIR}/laap-AGI-x86-v1.0.6.fpk"
echo "=================================================="

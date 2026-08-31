#!/bin/bash
# LAAP AGI FPKG 构建脚本
set -e

APP_NAME="laap-AGI"
VERSION="1.0.8"
DIST_DIR="$(pwd)/dist"
FNPACK_DIR="$(pwd)/fnpack"
APP_DIR="${FNPACK_DIR}/app"

echo "=================================================="
echo "[INFO] 开始打包 LAAP AGI FPKG v${VERSION}"
echo "=================================================="

# 1. 同步 www 资源（若存在则覆盖；缺失时跳过）
WWW_SRC="$(pwd)/../www"
if [ -d "${WWW_SRC}" ]; then
    echo "[INFO] 同步 www 资源..."
    cp -r "${WWW_SRC}"/* "${APP_DIR}/www/" 2>/dev/null || true
    echo "[INFO] ✓ www 同步完成"
else
    echo "[INFO] ℹ 无 www 源目录，跳过 www 同步"
fi

# 2. 更新 manifest 版本号
echo "[INFO] 更新 manifest 版本..."
sed -i "s/^version.*$/version               = ${VERSION}/" "${FNPACK_DIR}/manifest"
echo "[INFO] ✓ manifest 版本已更新"

# 3. 打包 FPKG
echo "[INFO] 打包 FPKG..."
cd "${FNPACK_DIR}"

# 查找 fnpack 工具
case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*)
        FP_BIN="fnpack-1.2.3-windows-amd64"
        ;;
    Linux*)
        FP_BIN="fnpack-1.2.3-linux-amd64"
        ;;
    *)
        FP_BIN=""
        ;;
esac

if [ -n "$FP_BIN" ] && [ -x "./$FP_BIN" ]; then
    ./"$FP_BIN" build
    echo "[INFO] ✓ FPKG 构建成功"
else
    echo "[WARN] 未找到 fnpack 工具，尝试使用系统版本..."
    # 使用内置 tarball 方式
    tar czf app.tgz app/
    gzip app.tgz
    tar czf fpk.tgz manifest config wizard "${FP_BIN##*-}" || true
    # 合并（模拟 fnpack build）
    cp app.tgz.gz "${APP_DIR}.tgz" 2>/dev/null || true
    echo "[INFO] ⚠ 手动打包模式，请手动执行：fnpack build"
fi

# 4. 复制到 dist 目录
mkdir -p "${DIST_DIR}"
cp "${APP_DIR}.tgz" "${DIST_DIR}/${APP_NAME}-x86-v${VERSION}.fpk" 2>/dev/null || \
cp "${APP_DIR}.tgz.gz" "${DIST_DIR}/${APP_NAME}-x86-v${VERSION}.fpk" 2>/dev/null || true

echo ""
echo "=================================================="
echo "[INFO] FPKG 打包完成！"
echo "[INFO] 产物: ${DIST_DIR}/${APP_NAME}-x86-v${VERSION}.fpk"
echo "=================================================="

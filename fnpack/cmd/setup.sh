#!/bin/bash
# LAAP AGI FPKG 后安装配置脚本
# 在 NAS 上执行此脚本以完成部署
# 用法: sudo bash /tmp/setup-laap-AGI.sh

set -e

echo "=========================================="
echo "LAAP AGI FPKG 后安装配置"
echo "=========================================="

# 方案1：修改 laap-AGI 目录所有者为 trim.laap
echo "[INFO] 方案1: 修改目录权限..."
sudo chown -R trim.laap:AppUsers /vol1/@appdata/trim.hermes/workspace/laap-AGI 2>/dev/null || {
    echo "[WARN] 无法修改 laap-AGI 目录权限，尝试其他方案..."
}

# 方案2：创建符号链接
echo "[INFO] 方案2: 创建符号链接到 /vol1/@appcenter/laap/..."
if [ ! -e /vol1/@appcenter/laap/laap-AGI ]; then
    sudo ln -sf /vol1/@appdata/trim.hermes/workspace/laap-AGI /vol1/@appcenter/laap/laap-AGI && \
    echo "[✓] 符号链接已创建"
else
    echo "[INFO] 符号链接已存在"
fi

# 验证权限
echo ""
echo "[INFO] 验证权限设置..."
ls -la /vol1/@appdata/trim.hermes/workspace/ | grep laap-AGI
ls -la /vol1/@appcenter/laap/ | grep laap-AGI
echo ""
id trim.laap
echo ""
echo "=========================================="
echo "[完成] LAAP AGI 配置脚本执行完毕"
echo "=========================================="

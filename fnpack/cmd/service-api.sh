#!/bin/bash
# LAAP Admin 服务管理 API
# 提供 HTTP API 用于启动/停止/重启 LAAP 服务
# 此脚本可由 Python Flask/FastAPI 调用，或直接通过 shell 命令执行

set -e

# 配置
PID_FILE="${TRIM_PKGVAR}/app.pid"
LOG_FILE="${TRIM_PKGVAR}/info.log"
LAAP_ROOT="${TRIM_APPDEST}/../laap-AGI"
PYTHON="${LAAP_ROOT}/.venv/bin/python"
PORT=11546
ADMIN_PORT=15173

log_msg() {
    echo "$(date '+%Y-%m-%d %H:%M:%S') [INFO] $1" >> ${LOG_FILE}
}

check_pid() {
    local pid=$1
    if [ -z "$pid" ]; then
        return 1
    fi
    kill -0 "$pid" 2>/dev/null
}

get_status() {
    if [ -f "${PID_FILE}" ]; then
        local pid=$(cat "${PID_FILE}" | tr -d '[:space:]')
        if check_pid "$pid"; then
            echo "{\"code\":0,\"data\":{\"status\":\"running\",\"pid\":${pid},\"port\":${PORT}}}"
            return 0
        fi
    fi
    echo "{\"code\":0,\"data\":{\"status\":\"stopped\",\"pid\":null,\"port\":${PORT}}}"
}

do_start() {
    # 检查是否已在运行
    if [ -f "${PID_FILE}" ]; then
        local pid=$(cat "${PID_FILE}")
        if check_pid "$pid"; then
            echo "{\"code\":1,\"message\":\"服务已在运行 (PID: ${pid})\"}"
            return 0
        fi
    fi
    
    log_msg "正在启动 LAAP 服务..."
    
    cd "${LAAP_ROOT}"
    
    # 设置环境变量
    export LAAP_TRSI_ENABLED=1
    export LAAP_EVO_ENABLED=1
    export LAAP_API_PORT=${PORT}
    export LAAP_ADMIN_PORT=${ADMIN_PORT}
    
    # 启动服务
    nohup ${PYTHON} -m laap_brain.api --port ${PORT} --admin-port ${ADMIN_PORT} \
        > "${LAAP_ROOT}/laap-nas.log" 2>&1 &
    
    local pid=$!
    echo "${pid}" > "${PID_FILE}"
    
    # 等待启动
    sleep 2
    if check_pid "$pid"; then
        log_msg "服务启动成功 (PID: ${pid})"
        echo "{\"code\":0,\"message\":\"服务启动成功 (PID: ${pid})\"}"
    else
        log_msg "服务启动失败"
        rm -f "${PID_FILE}"
        echo "{\"code\":1,\"message\":\"服务启动失败，请查看日志\"}"
    fi
}

do_stop() {
    if [ ! -f "${PID_FILE}" ]; then
        echo "{\"code\":1,\"message\":\"PID 文件不存在\"}"
        return 0
    fi
    
    local pid=$(cat "${PID_FILE}")
    if ! check_pid "$pid"; then
        rm -f "${PID_FILE}"
        echo "{\"code\":1,\"message\":\"进程已结束，清理 PID 文件\"}"
        return 0
    fi
    
    log_msg "正在停止服务 (PID: ${pid})..."
    kill -TERM "$pid" 2>/dev/null || true
    
    # 等待优雅退出（最多10秒）
    local count=0
    while check_pid "$pid" && [ $count -lt 10 ]; do
        sleep 1
        count=$((count + 1))
    done
    
    # 强制终止
    if check_pid "$pid"; then
        log_msg "强制终止服务 (PID: ${pid})"
        kill -KILL "$pid" 2>/dev/null || true
        sleep 1
    fi
    
    rm -f "${PID_FILE}"
    log_msg "服务已停止"
    echo "{\"code\":0,\"message\":\"服务已停止\"}"
}

do_restart() {
    log_msg "正在重启服务..."
    do_stop >/dev/null
    sleep 1
    do_start
}

do_logs() {
    local tail=${1:-100}
    if [ -f "${LAAP_ROOT}/laap-nas.log" ]; then
        tail -n ${tail} "${LAAP_ROOT}/laap-nas.log"
    else
        echo "暂无日志文件: ${LAAP_ROOT}/laap-nas.log"
    fi
}

# 解析参数
ACTION="${1:-status}"
ARG="${2:-}"

case "${ACTION}" in
    status)
        get_status
        ;;
    start)
        do_start
        ;;
    stop)
        do_stop
        ;;
    restart)
        do_restart
        ;;
    logs)
        do_logs "${ARG}"
        ;;
    *)
        echo "Usage: $0 {status|start|stop|restart|logs [lines]}"
        exit 1
        ;;
esac

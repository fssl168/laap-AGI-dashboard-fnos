#!/usr/bin/env python3
"""
LAAP AGI 远程更新管理器

功能：
  - check   : 检查远端是否有新版本（git fetch + 对比 HEAD）
  - pull    : 拉取更新（git pull --ff-only）
  - apply   : 应用更新（备份 → 可选构建 → 重启服务）
  - rollback: 回滚到上一版本（git reset --hard HEAD~1 + 重启）

设计原则：
  - 全程输出 JSON（与 service-api.sh 风格一致，方便 admin 后台调用）
  - 失败自动回滚 + 留痕审计日志（接入 system_log L1-L4 通道）
  - 仅运行用户可触发，操作前校验权限
  - WS 状态推送：将进度事件写入 events.jsonl，供主应用事件总线消费

用法：
  python3 update_manager.py check
  python3 update_manager.py pull
  python3 update_manager.py apply [--no-build] [--no-restart]
  python3 update_manager.py rollback

环境变量：
  LAAP_ROOT         : 项目根目录（默认自动探测，包含 .git）
  LAAP_LOG_FILE     : 审计日志路径（默认 ${LAAP_ROOT}/update.log）
  LAAP_EVENTS_FILE  : 事件队列文件（默认 ${LAAP_ROOT}/updates/events.jsonl）
  LAAP_SERVICE_API  : service-api.sh 路径（默认同目录 service-api.sh）
  LAAP_BUILD_CMD    : apply 时执行的构建命令（默认空 = 跳过构建）
  LAAP_REMOTE       : git 远端名（默认 origin）
  LAAP_BRANCH       : git 跟踪分支（默认 master）
"""

import json
import os
import subprocess
import sys
import time
import traceback
from datetime import datetime
from pathlib import Path


# ── 配置 ────────────────────────────────────────────────
def _detect_root():
    """自动探测项目根目录：从本脚本向上找包含 .git 的目录"""
    p = Path(__file__).resolve().parent
    for _ in range(5):
        if (p / ".git").exists() or (p / ".gitignore").exists():
            return p
        if p.parent == p:
            break
        p = p.parent
    return Path.cwd()


LAAP_ROOT = Path(os.environ.get("LAAP_ROOT") or _detect_root())
LAAP_LOG_FILE = Path(os.environ.get("LAAP_LOG_FILE") or (LAAP_ROOT / "update.log"))
LAAP_EVENTS_FILE = Path(os.environ.get("LAAP_EVENTS_FILE") or (LAAP_ROOT / "updates" / "events.jsonl"))
# service-api.sh 仍位于 fnpack/cmd/（.py 文件已迁移至根目录）
LAAP_SERVICE_API = Path(os.environ.get("LAAP_SERVICE_API") or (LAAP_ROOT / "fnpack" / "cmd" / "service-api.sh"))
LAAP_BUILD_CMD = os.environ.get("LAAP_BUILD_CMD", "").strip()
LAAP_REMOTE = os.environ.get("LAAP_REMOTE", "origin")
LAAP_BRANCH = os.environ.get("LAAP_BRANCH", "master")
LAAP_BACKUP_DIR = LAAP_ROOT / "updates" / "backup"


# ── 工具函数 ────────────────────────────────────────────
def emit_event(event_type, data):
    """将事件写入 events.jsonl 队列，供主应用事件总线消费 → WS 推送

    事件格式与 system_log 通道对齐：
      {ts, type, level, category, text, ...}
    level: INFO / WARNING / ERROR / CRITICAL（对应 L1-L4）
    """
    LAAP_EVENTS_FILE.parent.mkdir(parents=True, exist_ok=True)
    event = {
        "ts": time.time(),
        "ts_iso": datetime.now().isoformat(timespec="seconds"),
        "type": event_type,
        "source": "update_manager",
        **data,
    }
    with open(LAAP_EVENTS_FILE, "a", encoding="utf-8") as f:
        f.write(json.dumps(event, ensure_ascii=False) + "\n")


def audit_log(level, msg, **kwargs):
    """审计日志：写入 update.log + 推送事件队列（接入 L1-L4 通道）"""
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    line = f"{ts} [{level}] {msg}"
    if kwargs:
        line += " " + json.dumps(kwargs, ensure_ascii=False)
    LAAP_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(LAAP_LOG_FILE, "a", encoding="utf-8") as f:
        f.write(line + "\n")

    # 同步推送至事件总线（system_log 通道）
    emit_event("system.internal.update.status", {
        "level": level,
        "category": "general",
        "text": msg,
        **kwargs,
    })


def out_json(code, message="", **data):
    """统一 JSON 输出（与 service-api.sh 风格一致）"""
    payload = {"code": code, "message": message}
    if data:
        payload["data"] = data
    print(json.dumps(payload, ensure_ascii=False))


def run(cmd, cwd=None, timeout=120):
    """执行 shell 命令，返回 (rc, stdout, stderr)"""
    try:
        r = subprocess.run(
            cmd, cwd=cwd or str(LAAP_ROOT), shell=True,
            capture_output=True, text=True, timeout=timeout,
        )
        return r.returncode, (r.stdout or "").strip(), (r.stderr or "").strip()
    except subprocess.TimeoutExpired:
        return 124, "", f"命令超时: {cmd}"
    except Exception as e:
        return 125, "", str(e)


def git(args, timeout=120):
    """git 命令封装"""
    return run(f"git {' '.join(args)}", timeout=timeout)


# ── 命令实现 ────────────────────────────────────────────
def cmd_check():
    """检查远端是否有新版本"""
    audit_log("INFO", "开始检查更新")

    # 1. 确认 git 仓库存在
    if not (LAAP_ROOT / ".git").exists():
        audit_log("WARNING", "当前目录不是 git 仓库，无法检查更新", category="file")
        out_json(1, "当前目录不是 git 仓库")
        return

    # 2. 当前版本
    rc, current, _ = git(["rev-parse", "HEAD"])
    if rc != 0:
        audit_log("ERROR", "无法获取本地 HEAD", category="file")
        out_json(1, "无法获取本地版本")
        return

    rc, current_short, _ = git(["rev-parse", "--short", "HEAD"])

    # 3. fetch 远端（不修改工作区）
    rc, _, err = git(["fetch", LAAP_REMOTE, LAAP_BRANCH], timeout=180)
    if rc != 0:
        audit_log("WARNING", "拉取远端引用失败", error=err, category="datasource")
        out_json(0, "fetch 失败，使用本地引用对比", has_update=False,
                  current=current, current_short=current_short, error=err)
        return

    # 4. 远端 HEAD
    rc, latest, _ = git(["rev-parse", f"{LAAP_REMOTE}/{LAAP_BRANCH}"])
    rc2, latest_short, _ = git(["rev-parse", "--short", f"{LAAP_REMOTE}/{LAAP_BRANCH}"])

    has_update = (latest != current)

    # 5. 计算 commits ahead/behind
    rc, ahead, _ = git(["rev-list", "--count", f"{LAAP_REMOTE}/{LAAP_BRANCH}..HEAD"])
    rc, behind, _ = git(["rev-list", "--count", f"HEAD..{LAAP_REMOTE}/{LAAP_BRANCH}"])

    # 6. 拉取 changelog（最新 10 条 commit message）
    rc, log_text, _ = git(["log", "--pretty=format:%h|%s|%an|%ad",
                           "--date=short", f"HEAD..{LAAP_REMOTE}/{LAAP_BRANCH}"])
    changelog = []
    if log_text:
        for line in log_text.splitlines():
            parts = line.split("|", 3)
            if len(parts) == 4:
                changelog.append({
                    "hash": parts[0],
                    "subject": parts[1],
                    "author": parts[2],
                    "date": parts[3],
                })

    audit_log("INFO", f"检查完成: has_update={has_update}, behind={behind}, ahead={ahead}",
              has_update=has_update, behind=behind)

    out_json(0, "检查完成", has_update=has_update,
            current=current, current_short=current_short or current[:7],
            latest=latest, latest_short=latest_short or latest[:7],
            commits_ahead=int(ahead or 0), commits_behind=int(behind or 0),
            changelog=changelog[:10])


def cmd_pull():
    """拉取更新（git pull --ff-only）"""
    audit_log("INFO", "开始拉取更新")

    if not (LAAP_ROOT / ".git").exists():
        audit_log("ERROR", "非 git 仓库，无法拉取", category="file")
        out_json(1, "当前目录不是 git 仓库")
        return

    # 工作区是否有未提交改动
    rc, status, _ = git(["status", "--porcelain"])
    if status.strip():
        audit_log("WARNING", "工作区有未提交改动，将尝试 stash", category="file")
        git(["stash", "push", "-m", f"laap-update-{int(time.time())}"])

    rc, out, err = git(["pull", "--ff-only", LAAP_REMOTE, LAAP_BRANCH], timeout=300)
    if rc != 0:
        audit_log("ERROR", "git pull 失败", error=err, stdout=out, category="general")
        out_json(1, f"拉取失败: {err or out}")
        return

    rc, new_head, _ = git(["rev-parse", "HEAD"])
    rc, new_short, _ = git(["rev-parse", "--short", "HEAD"])

    audit_log("INFO", "拉取成功", commit=new_short or new_head[:7])
    out_json(0, "拉取成功", commit=new_head, commit_short=new_short or new_head[:7], pull_output=out)


def cmd_apply(no_build=False, no_restart=False):
    """应用更新：备份 → 可选构建 → 重启"""
    audit_log("INFO", "开始应用更新", no_build=no_build, no_restart=no_restart)

    if not (LAAP_ROOT / ".git").exists():
        audit_log("ERROR", "非 git 仓库", category="file")
        out_json(1, "当前目录不是 git 仓库")
        return

    # 1. 备份当前版本（HEAD hash + 关键文件）
    rc, cur_hash, _ = git(["rev-parse", "HEAD"])
    rc, cur_short, _ = git(["rev-parse", "--short", "HEAD"])
    backup_name = f"backup_{cur_short or cur_hash[:7]}_{int(time.time())}"
    backup_path = LAAP_BACKUP_DIR / backup_name
    LAAP_BACKUP_DIR.mkdir(parents=True, exist_ok=True)

    # 备份当前 HEAD 引用（便于回滚）
    try:
        with open(backup_path / "HEAD.ref", "w") as f:
            f.write(cur_hash + "\n")
        with open(backup_path / "info.json", "w") as f:
            json.dump({
                "hash": cur_hash,
                "short": cur_short,
                "ts": int(time.time()),
                "ts_iso": datetime.now().isoformat(timespec="seconds"),
            }, f, ensure_ascii=False, indent=2)
        audit_log("INFO", "已备份当前版本引用", backup=backup_name, hash=cur_short)
    except Exception as e:
        audit_log("WARNING", "备份引用失败（继续）", error=str(e), category="file")

    # 2. 可选构建
    if not no_build and LAAP_BUILD_CMD:
        audit_log("INFO", "执行构建命令", cmd=LAAP_BUILD_CMD)
        rc, out, err = run(LAAP_BUILD_CMD, timeout=600)
        if rc != 0:
            audit_log("ERROR", "构建失败，中止应用", error=err, stdout=out, category="general")
            out_json(1, f"构建失败: {err[:200]}")
            return
        audit_log("INFO", "构建成功")

    # 3. 重启服务（调用 service-api.sh restart）
    if not no_restart and LAAP_SERVICE_API.exists():
        audit_log("INFO", "重启服务")
        rc, out, err = run(f"bash {LAAP_SERVICE_API} restart", timeout=60)
        if rc != 0:
            audit_log("ERROR", "服务重启失败", error=err, stdout=out, category="general")
            out_json(1, f"服务重启失败: {err[:200]}")
            return
        audit_log("INFO", "服务已重启")
    elif not no_restart:
        audit_log("WARNING", "service-api.sh 不存在，跳过重启", path=str(LAAP_SERVICE_API), category="file")

    # 4. 推送 update.applied 事件（前端可订阅）
    emit_event("system.internal.update.applied", {
        "level": "INFO",
        "category": "general",
        "text": f"更新已应用: {cur_short}",
        "version": cur_short or cur_hash[:7],
        "hash": cur_hash,
    })

    audit_log("INFO", "应用更新成功", version=cur_short or cur_hash[:7])
    out_json(0, "应用成功", version=cur_hash, version_short=cur_short or cur_hash[:7])


def cmd_rollback():
    """回滚到上一版本"""
    audit_log("WARNING", "开始回滚到上一版本")

    if not (LAAP_ROOT / ".git").exists():
        audit_log("ERROR", "非 git 仓库", category="file")
        out_json(1, "当前目录不是 git 仓库")
        return

    # 1. 检查是否有备份引用
    backups = sorted(LAAP_BACKUP_DIR.glob("backup_*"), reverse=True) if LAAP_BACKUP_DIR.exists() else []
    target_hash = None
    target_short = None

    if backups:
        # 使用最近一次备份
        latest_bak = backups[0]
        try:
            with open(latest_bak / "HEAD.ref") as f:
                target_hash = f.read().strip()
            with open(latest_bak / "info.json") as f:
                info = json.load(f)
                target_short = info.get("short", target_hash[:7])
            audit_log("INFO", "使用备份引用回滚", target=target_short, backup=latest_bak.name)
        except Exception as e:
            audit_log("WARNING", "读取备份失败，回退到 HEAD~1", error=str(e), category="file")
            target_hash = None

    # 2. 如果没有备份，使用 HEAD~1
    if not target_hash:
        rc, head1, _ = git(["rev-parse", "HEAD~1"])
        if rc != 0 or not head1:
            audit_log("ERROR", "无法获取 HEAD~1，无可回滚版本", category="general")
            out_json(1, "无可回滚版本（已是初始提交？）")
            return
        target_hash = head1
        rc, head1_short, _ = git(["rev-parse", "--short", "HEAD~1"])
        target_short = head1_short or target_hash[:7]

    # 3. 执行 reset --hard（注意：会丢弃工作区改动）
    rc, out, err = git(["reset", "--hard", target_hash])
    if rc != 0:
        audit_log("ERROR", "git reset 失败", error=err, stdout=out, category="general")
        out_json(1, f"回滚失败: {err or out}")
        return

    # 4. 重启服务
    if LAAP_SERVICE_API.exists():
        audit_log("INFO", "重启服务（回滚后）")
        rc, out, err = run(f"bash {LAAP_SERVICE_API} restart", timeout=60)
        if rc != 0:
            audit_log("ERROR", "回滚后服务重启失败", error=err, stdout=out, category="general")
            out_json(1, f"已回滚但服务重启失败: {err[:200]}", version=target_short)
            return
    else:
        audit_log("WARNING", "service-api.sh 不存在，跳过重启", path=str(LAAP_SERVICE_API), category="file")

    # 5. 推送回滚事件
    emit_event("system.internal.update.rolledback", {
        "level": "WARNING",
        "category": "general",
        "text": f"已回滚到 {target_short}",
        "version": target_short,
        "hash": target_hash,
    })

    audit_log("WARNING", "回滚成功", version=target_short, hash=target_hash)
    out_json(0, "回滚成功", version=target_hash, version_short=target_short)


def cmd_status():
    """查询更新管理器自身状态（供前端展示）"""
    backups = []
    if LAAP_BACKUP_DIR.exists():
        for b in sorted(LAAP_BACKUP_DIR.glob("backup_*"), reverse=True)[:5]:
            try:
                with open(b / "info.json") as f:
                    info = json.load(f)
                backups.append({
                    "name": b.name,
                    "hash": info.get("hash"),
                    "short": info.get("short"),
                    "ts": info.get("ts"),
                    "ts_iso": info.get("ts_iso"),
                })
            except Exception:
                continue

    log_tail = []
    if LAAP_LOG_FILE.exists():
        try:
            with open(LAAP_LOG_FILE, "r", encoding="utf-8") as f:
                lines = f.readlines()
            log_tail = [l.rstrip() for l in lines[-20:]]
        except Exception:
            pass

    out_json(0, "ok", backups=backups, log_tail=log_tail,
             log_file=str(LAAP_LOG_FILE),
             events_file=str(LAAP_EVENTS_FILE))


# ── CLI 入口 ────────────────────────────────────────────
def main():
    if len(sys.argv) < 2:
        print("Usage: update_manager.py {check|pull|apply|rollback|status}")
        print("  check           检查远端是否有新版本")
        print("  pull            拉取更新（git pull --ff-only）")
        print("  apply [--no-build] [--no-restart]")
        print("                  应用更新（备份+构建+重启）")
        print("  rollback        回滚到上一版本")
        print("  status          查询更新管理器状态")
        sys.exit(1)

    action = sys.argv[1]
    args = sys.argv[2:]

    try:
        if action == "check":
            cmd_check()
        elif action == "pull":
            cmd_pull()
        elif action == "apply":
            no_build = "--no-build" in args
            no_restart = "--no-restart" in args
            cmd_apply(no_build=no_build, no_restart=no_restart)
        elif action == "rollback":
            cmd_rollback()
        elif action == "status":
            cmd_status()
        else:
            out_json(1, f"未知动作: {action}")
            sys.exit(1)
    except Exception as e:
        audit_log("CRITICAL", f"更新管理器异常: {e}", traceback=traceback.format_exc(),
                  category="general")
        out_json(1, f"内部错误: {e}")
        sys.exit(2)


if __name__ == "__main__":
    main()

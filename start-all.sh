#!/usr/bin/env bash
# 一键启动：所有后端实例 + 前端（前端读 instances 通道，自动包含所有实例对话）。
#
# 原则：
# - **不动正在运行的进程**：注册表里 running 且 pid 存活的实例一律跳过（不杀、不重启）；
# - 只启动「没在跑」的实例和「没在跑」的前端；
# - --dry-run 只打印计划，不启动任何进程。
#
# 用法：
#   ./start-all.sh              # 启动所有未运行的实例 + 前端
#   ./start-all.sh --no-frontend # 只启动后端实例
#   ./start-all.sh --dry-run     # 只看计划
set -u

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
APP_DIR="$ROOT/app"
REGISTRY="$APP_DIR/instances/registry.json"
FRONTEND_PORT=5310
FRONTEND_URL="http://127.0.0.1:${FRONTEND_PORT}"

DRY_RUN=0
NO_FRONTEND=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --no-frontend) NO_FRONTEND=1 ;;
    *) echo "未知参数：$arg" >&2; exit 2 ;;
  esac
done

# 读取注册表：name|port|status|pid（一行一个）
read_registry() {
  python3 - "$REGISTRY" <<'PY'
import json, sys
try:
    data = json.load(open(sys.argv[1]))
except Exception:
    sys.exit(0)
for item in data.get('instances', []):
    print('|'.join(str(item.get(k, '')) for k in ('name', 'dir', 'port', 'status', 'pid')))
PY
}

# 实例目录：app/instances/*/ 与 具体测试环境/runtime/instances/*/（有 instance.json 的）
list_instance_dirs() {
  find "$APP_DIR/instances" -mindepth 1 -maxdepth 1 -type d 2>/dev/null
  find "$ROOT/具体测试环境/runtime/instances" -mindepth 1 -maxdepth 1 -type d 2>/dev/null
}

pid_alive() {
  [ -n "${1:-}" ] && [ -d "/proc/$1" ]
}

port_listening() {
  curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$1/" 2>/dev/null
}

declare -a STARTED=()
declare -a SKIPPED=()

echo "== 实例计划 =="
while IFS= read -r dir; do
  [ -f "$dir/instance.json" ] || continue
  name="$(basename "$dir")"
  # 注册表里同名记录：port/status/pid
  line="$(read_registry | awk -F'|' -v d="$dir" '$2==d {print; exit}')"
  port=""; status=""; pid=""
  if [ -n "$line" ]; then
    port="$(echo "$line" | cut -d'|' -f3)"
    status="$(echo "$line" | cut -d'|' -f4)"
    pid="$(echo "$line" | cut -d'|' -f5)"
  fi
  if [ "$status" = "running" ] && pid_alive "$pid"; then
    echo "  [跳过] $name → 端口 ${port:-?}（pid $pid 正在运行）"
    SKIPPED+=("$name")
    continue
  fi
  if [ -n "$port" ] && read_registry | awk -F'|' -v p="$port" -v d="$dir" '$3==p && $4=="running" && $2!=d {found=1} END {exit !found}'; then
    echo "  [启动] $name → 端口 ${port} 已被其他实例占用 → 将自分配"
    port=""
  else
    echo "  [启动] $name → 端口 ${port:-（自分配）}（目录 $dir）"
  fi
  STARTED+=("$name|$dir|$port")
done < <(list_instance_dirs)

echo "== 前端计划 =="
if port_listening "$FRONTEND_PORT"; then
  echo "  [跳过] 前端已在运行：$FRONTEND_URL"
  FRONTEND_RUNNING=1
else
  echo "  [启动] 前端 → $FRONTEND_URL"
  FRONTEND_RUNNING=0
fi

if [ "$DRY_RUN" = "1" ]; then
  echo "== dry-run：不启动任何进程 =="
  exit 0
fi

# 启动后端实例（不动已在跑的）
set -a
[ -f "$ROOT/.env" ] && . "$ROOT/.env"
set +a
mkdir -p "$ROOT/logs"
for entry in "${STARTED[@]:-}"; do
  [ -n "$entry" ] || continue
  name="${entry%%|*}"; rest="${entry#*|}"; dir="${rest%%|*}"; port="${rest##*|}"
  log="$dir/logs/launcher.log"
  if [ -n "$port" ]; then
    AIH_INSTANCE_DIR="$dir" AIH_HOOK_PORT="$port" node --experimental-strip-types --no-warnings "$APP_DIR/src/launcher.ts" >>"$log" 2>&1 &
  else
    AIH_INSTANCE_DIR="$dir" node --experimental-strip-types --no-warnings "$APP_DIR/src/launcher.ts" >>"$log" 2>&1 &
  fi
  echo "  已启动：$name（pid $!，日志 $log）"
done

# 等待实例端口就绪（最多 20s，逐个检查）
for entry in "${STARTED[@]:-}"; do
  [ -n "$entry" ] || continue
  name="${entry%%|*}"; rest="${entry#*|}"; port="${rest##*|}"
  [ -n "$port" ] || continue
  for _ in $(seq 1 20); do
    curl -s -o /dev/null --max-time 1 "http://127.0.0.1:$port/api/snapshot?channel=sessions" 2>/dev/null && break
    sleep 1
  done
done

# 启动前端（不动已在跑的）
if [ "$FRONTEND_RUNNING" = "0" ]; then
  mkdir -p "$ROOT/logs"
  (cd "$ROOT/web-kit" && pnpm dev --port "$FRONTEND_PORT" --host 127.0.0.1 >"$ROOT/logs/vite.log" 2>&1 &)
  for _ in $(seq 1 20); do
    curl -s -o /dev/null --max-time 1 "$FRONTEND_URL/" 2>/dev/null && break
    sleep 1
  done
  echo "  前端已启动：$FRONTEND_URL（日志 logs/vite.log）"
fi

echo
echo "== 汇总 =="
if [ "${#SKIPPED[@]}" -gt 0 ]; then echo "  跳过（已在跑）：${SKIPPED[*]}"; fi
echo "  启动完成。前端：$FRONTEND_URL（包含所有实例对话）"

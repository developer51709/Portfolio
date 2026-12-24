#!/usr/bin/env bash
# nyx — the commission CLI: installs and runs a commission repository on a
# client VM or local machine, keeps its environment variables in sync, starts
# the Cloudflare tunnel when the site connects a domain, and runs remote
# commands (update, restart, file changes, logs) sent from the site or MCP.
set -uo pipefail

NYX_SERVER="${NYX_SERVER:-__NYX_SERVER__}"
NYX_SERVER="${NYX_SERVER%/}"
NYX_HOME="${NYX_HOME:-$HOME/.nyx}"
CONFIG_FILE="$NYX_HOME/config"
VERSION="1.0.0"
POLL_SECONDS="${NYX_POLL_SECONDS:-4}"

die() { printf 'nyx: %s\n' "$*" >&2; exit 1; }
note() { printf 'nyx: %s\n' "$*"; }
need() { command -v "$1" >/dev/null 2>&1 || die "missing $1. Install it first, then run the command again."; }
b64d() { printf '%s' "$1" | base64 -d 2>/dev/null || printf '%s' "$1" | base64 -D; }
sq() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }

usage() {
  cat <<'EOF'
nyx — run and control a commission repository

Usage:
  nyx setup <key> [--name label] [--no-start]   Install this commission on this machine
  nyx up                                        Start the app and the remote-control agent
  nyx down                                      Stop the app, the tunnel and the agent
  nyx status                                    Show local and server status
  nyx logs [lines]                              Show the last lines of the app log
  nyx env                                       Refresh the environment variables from the site
  nyx update                                    Ask the site to push the latest update now
  nyx restart                                   Restart the app
  nyx version                                   Print the CLI version
  nyx help                                      Show this help

Files live in ~/.nyx (config, agent log) and ~/nyx/<repo> (the app checkout).
The agent polls the site every few seconds, so updates, restarts, file changes,
environment changes and tunnel setup sent from the site happen on their own.
EOF
}

load_config() {
  [ -f "$CONFIG_FILE" ] || die "not set up yet. Run: nyx setup <commission-key>"
  # shellcheck disable=SC1090
  . "$CONFIG_FILE"
  : "${NYX_TOKEN:?nyx config is missing its token. Run nyx setup again.}"
  : "${NYX_SERVER:?nyx config is missing its server. Run nyx setup again.}"
  NYX_SERVER="${NYX_SERVER%/}"
  NYX_REPO_DIR="${NYX_REPO_DIR:-$HOME/nyx/${NYX_REPO##*/}}"
  NYX_BRANCH="${NYX_BRANCH:-main}"
  NYX_APP_DIR="$NYX_REPO_DIR/.nyx"
  NYX_APP_PID="$NYX_APP_DIR/app.pid"
  NYX_APP_LOG="$NYX_APP_DIR/app.log"
  NYX_TUNNEL_PID="$NYX_HOME/cloudflared.pid"
  NYX_TUNNEL_TOKEN_FILE="$NYX_HOME/tunnel.token"
  NYX_AGENT_PID="$NYX_HOME/agent.pid"
  NYX_STOP_FILE="$NYX_HOME/manual-stop"
  NYX_LOGLINES="$NYX_HOME/loglines"
}

api() {
  method="$1"; path="$2"; shift 2
  curl -fsS -m 25 -X "$method" -H "Authorization: Bearer $NYX_TOKEN" "$@" "$NYX_SERVER$path"
}

app_running() { [ -f "$NYX_APP_PID" ] && kill -0 "$(cat "$NYX_APP_PID" 2>/dev/null)" 2>/dev/null; }
tunnel_running() { [ -f "$NYX_TUNNEL_PID" ] && kill -0 "$(cat "$NYX_TUNNEL_PID" 2>/dev/null)" 2>/dev/null; }
agent_running() { [ -f "$NYX_AGENT_PID" ] && kill -0 "$(cat "$NYX_AGENT_PID" 2>/dev/null)" 2>/dev/null; }

stop_pidfile() {
  pidfile="$1"
  if [ -f "$pidfile" ]; then
    pid="$(cat "$pidfile" 2>/dev/null || true)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
      n=0
      while [ "$n" -lt 10 ] && kill -0 "$pid" 2>/dev/null; do sleep 0.2; n=$((n + 1)); done
      kill -9 "$pid" 2>/dev/null || true
    fi
    rm -f "$pidfile"
  fi
}

start_app() {
  [ -n "${RUN:-}" ] || return 0
  mkdir -p "$NYX_APP_DIR"
  if app_running; then return 0; fi
  (
    cd "$NYX_REPO_DIR" || exit 1
    set -a
    # shellcheck disable=SC1091
    [ -f .env ] && . ./.env
    set +a
    nohup sh -c "$RUN" >> "$NYX_APP_LOG" 2>&1 &
    echo $! > "$NYX_APP_PID"
  )
  note "app started"
}

stop_app() {
  if app_running; then
    stop_pidfile "$NYX_APP_PID"
    note "app stopped"
  fi
  rm -f "$NYX_APP_PID"
}

cloudflared_bin() {
  if command -v cloudflared >/dev/null 2>&1; then command -v cloudflared; return 0; fi
  if [ -x "$NYX_HOME/cloudflared" ]; then printf '%s' "$NYX_HOME/cloudflared"; return 0; fi
  return 1
}

install_cloudflared() {
  arch="$(uname -m 2>/dev/null || echo x86_64)"
  case "$arch" in
    x86_64|amd64) cf_arch="amd64" ;;
    aarch64|arm64) cf_arch="arm64" ;;
    armv7l|armv7) cf_arch="arm" ;;
    *) cf_arch="amd64" ;;
  esac
  note "cloudflared is not installed; downloading it into $NYX_HOME ..."
  mkdir -p "$NYX_HOME"
  if [ "$(uname -s 2>/dev/null)" = "Darwin" ]; then
    curl -fsSL -o "$NYX_HOME/cloudflared" "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-${cf_arch}.tgz" 2>/dev/null && \
      tar -xzf "$NYX_HOME/cloudflared" -C "$NYX_HOME" cloudflared 2>/dev/null && rm -f "$NYX_HOME/cloudflared"
  else
    curl -fsSL -o "$NYX_HOME/cloudflared" "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${cf_arch}" 2>/dev/null
  fi
  if [ -s "$NYX_HOME/cloudflared" ]; then chmod +x "$NYX_HOME/cloudflared"; return 0; fi
  return 1
}

ensure_tunnel() {
  if [ -z "${TUNNEL:-}" ]; then
    if tunnel_running; then stop_pidfile "$NYX_TUNNEL_PID"; fi
    rm -f "$NYX_TUNNEL_TOKEN_FILE"
    TUNNEL_STATUS="off"
    return 0
  fi
  cf="$(cloudflared_bin || true)"
  if [ -z "$cf" ]; then
    if install_cloudflared; then cf="$(cloudflared_bin || true)"; fi
  fi
  if [ -z "$cf" ]; then
    TUNNEL_STATUS="missing-cloudflared"
    return 0
  fi
  if tunnel_running && [ "$(cat "$NYX_TUNNEL_TOKEN_FILE" 2>/dev/null || true)" = "$TUNNEL" ]; then
    TUNNEL_STATUS="connected"
    return 0
  fi
  if tunnel_running; then stop_pidfile "$NYX_TUNNEL_PID"; fi
  nohup "$cf" tunnel --no-autoupdate run --token "$TUNNEL" >> "$NYX_HOME/cloudflared.log" 2>&1 &
  echo $! > "$NYX_TUNNEL_PID"
  printf '%s' "$TUNNEL" > "$NYX_TUNNEL_TOKEN_FILE"
  TUNNEL_STATUS="connected"
  note "cloudflared tunnel started${HOSTNAMES:+ for $HOSTNAMES}"
}

write_env_file() {
  env_file="$NYX_REPO_DIR/.env"
  env_content=""
  if [ -f "$NYX_HOME/state.env" ]; then
    env_content="$(cat "$NYX_HOME/state.env")"
  fi
  if [ "$env_content" != "$(cat "$env_file" 2>/dev/null || true)" ]; then
    printf '%s' "$env_content" > "$env_file"
    return 0
  fi
  return 1
}

save_config() {
  mkdir -p "$NYX_HOME"
  {
    printf 'NYX_SERVER=%s\n' "$(sq "$NYX_SERVER")"
    printf 'NYX_TOKEN=%s\n' "$(sq "$NYX_TOKEN")"
    printf 'NYX_HOST_ID=%s\n' "$(sq "$NYX_HOST_ID")"
    printf 'NYX_REPO_DIR=%s\n' "$(sq "$NYX_REPO_DIR")"
    printf 'NYX_REPO=%s\n' "$(sq "$NYX_REPO")"
    printf 'NYX_BRANCH=%s\n' "$(sq "$NYX_BRANCH")"
  } > "$CONFIG_FILE"
  chmod 600 "$CONFIG_FILE" 2>/dev/null || true
}

cmd_setup() {
  key="${1:-}"
  [ -n "$key" ] || die "usage: nyx setup <commission-key> [--name label] [--no-start]"
  shift
  name="$(hostname 2>/dev/null || echo host)"
  start_after=1
  while [ $# -gt 0 ]; do
    case "$1" in
      --name)
        [ $# -ge 2 ] || die "--name needs a value"
        name="$2"; shift 2 ;;
      --no-start) start_after=0; shift ;;
      *) die "unknown option: $1" ;;
    esac
  done
  need curl
  need git
  need base64
  mkdir -p "$NYX_HOME"
  hostname_value="$(hostname 2>/dev/null || echo host)"
  platform_value="$(uname -sr 2>/dev/null || echo unknown)"
  body="$(printf '{"key":"%s","name":"%s","hostname":"%s","platform":"%s"}' \
    "$(printf '%s' "$key" | sed 's/\\/\\\\/g; s/"/\\"/g')" \
    "$(printf '%s' "$name" | sed 's/\\/\\\\/g; s/"/\\"/g')" \
    "$(printf '%s' "$hostname_value" | sed 's/\\/\\\\/g; s/"/\\"/g')" \
    "$(printf '%s' "$platform_value" | sed 's/\\/\\\\/g; s/"/\\"/g')")"
  reply="$(curl -fsS -m 25 -X POST -H 'content-type: application/json' -H 'X-Nyx-Format: text' -d "$body" "$NYX_SERVER/api/cli/setup")" \
    || die "setup failed. Check the commission key and that $NYX_SERVER is reachable."
  eval "$reply"
  [ -n "${TOKEN:-}" ] || die "the server did not return a host token"
  NYX_TOKEN="$TOKEN"
  NYX_HOST_ID="$HOST_ID"
  NYX_REPO="$REPO_FULL"
  NYX_BRANCH="${BRANCH:-main}"
  repo_name="${REPO_FULL##*/}"
  NYX_REPO_DIR="${NYX_DIR:-$HOME/nyx/$repo_name}"
  save_config
  mkdir -p "$HOME/nyx"
  clone_url="$(printf '%s' "$CLONE_URL" | sed -E "s#^(https?://)#\\1commission:${key}@#")"
  if [ -d "$NYX_REPO_DIR/.git" ]; then
    note "updating existing checkout in $NYX_REPO_DIR"
    git -C "$NYX_REPO_DIR" remote set-url origin "$clone_url" || true
    git -C "$NYX_REPO_DIR" fetch origin "$NYX_BRANCH" && git -C "$NYX_REPO_DIR" reset --hard "origin/$NYX_BRANCH" \
      || note "git update failed; keeping the current files"
  else
    note "cloning $REPO_FULL into $NYX_REPO_DIR"
    git clone --branch "$NYX_BRANCH" "$clone_url" "$NYX_REPO_DIR" || die "git clone failed. Check the key and try nyx setup again."
  fi
  mkdir -p "$NYX_REPO_DIR/.nyx"
  note "host registered as $NYX_HOST_ID"
  # Pull the environment once before installing or starting.
  cmd_env || true
  install_cmd="$(b64d "${INSTALL_B64:-}" 2>/dev/null || true)"
  if [ -n "$install_cmd" ]; then
    note "running install command: $install_cmd"
    ( cd "$NYX_REPO_DIR" && timeout 600 sh -c "$install_cmd" ) || note "install command failed; you can run it yourself later"
  fi
  if [ "$start_after" = "1" ]; then
    cmd_up
    if [ -n "${HOSTNAMES:-}" ]; then
      note "the app is reachable at: $HOSTNAMES"
    fi
  else
    note "setup finished. Run: nyx up"
  fi
}

cmd_env() {
  load_config
  # Do not claim queued commands here: the agent executes and acknowledges them.
  reply="$(api GET '/api/cli/state?port=0&app=unknown&tunnel=unknown&consume=0&version='"$VERSION" 2>/dev/null || true)"
  [ -n "$reply" ] || return 1
  mkdir -p "$NYX_HOME"
  : > "$NYX_HOME/state.env"
  count=0
  while IFS= read -r line; do
    case "$line" in
      ENV_ENTRY=*)
        raw="${line#ENV_ENTRY=}"
        raw="${raw#\'}"; raw="${raw%\'}"
        k="$(b64d "${raw%%|*}")"
        v="$(b64d "${raw#*|}")"
        [ -n "$k" ] || continue
        printf "%s=%s\n" "$k" "$(sq "$v")" >> "$NYX_HOME/state.env"
        count=$((count + 1))
        ;;
      RUN_B64=*|INSTALL_B64=*|PORT=*|TUNNEL_B64=*|HOSTNAMES_B64=*|BRANCH=*)
        eval "$line"
        ;;
    esac
  done <<EOF
$reply
EOF
  write_env_file || true
  HOSTNAMES="$(b64d "${HOSTNAMES_B64:-}" 2>/dev/null || true)"
  note "$count environment variable(s) written to $NYX_REPO_DIR/.env"
  # Commands that arrived in this poll are left for the agent; mark them sent already.
}

start_agent() {
  if agent_running; then return 0; fi
  mkdir -p "$NYX_HOME"
  if command -v "$0" >/dev/null 2>&1; then
    nohup "$0" __agent >> "$NYX_HOME/agent.log" 2>&1 &
  else
    nohup bash "$0" __agent >> "$NYX_HOME/agent.log" 2>&1 &
  fi
  echo $! > "$NYX_AGENT_PID"
}

cmd_up() {
  load_config
  need curl
  need base64
  rm -f "$NYX_STOP_FILE"
  start_agent
  # Give the agent a moment to start the app before reporting.
  sleep 1
  note "agent running (pid $(cat "$NYX_AGENT_PID" 2>/dev/null || echo '?')). The app is supervised; changes made on the site apply on their own."
  note "log file: $NYX_APP_LOG"
}

cmd_down() {
  load_config
  stop_pidfile "$NYX_AGENT_PID"
  stop_app
  stop_pidfile "$NYX_TUNNEL_PID"
  rm -f "$NYX_TUNNEL_TOKEN_FILE"
  note "stopped"
}

cmd_update() {
  load_config
  need curl
  api POST '/api/cli/queue' -H 'content-type: application/json' -d '{"type":"update"}' >/dev/null \
    || die "could not queue the update"
  note "update queued; the agent applies it within a few seconds (see: nyx logs)"
}

cmd_restart() {
  load_config
  need curl
  api POST '/api/cli/queue' -H 'content-type: application/json' -d '{"type":"restart"}' >/dev/null \
    || die "could not queue the restart"
  note "restart queued"
}

cmd_status() {
  load_config
  app="stopped"; app_running && app="running"
  tun="stopped"; tunnel_running && tun="running"
  ag="stopped"; agent_running && ag="running"
  note "server: $NYX_SERVER"
  note "repo:   $NYX_REPO ($NYX_REPO_DIR)"
  note "host:   $NYX_HOST_ID"
  note "app:    $app"
  note "agent:  $ag"
  note "tunnel: $tun"
  if [ -f "$NYX_REPO_DIR/.env" ]; then
    note "env:    $(grep -c '^[A-Za-z_][A-Za-z0-9_]*=' "$NYX_REPO_DIR/.env" 2>/dev/null || echo 0) variable(s) in .env"
  fi
}

cmd_logs() {
  load_config
  n="${1:-60}"
  if [ -f "$NYX_APP_LOG" ]; then tail -n "$n" "$NYX_APP_LOG"; else note "no app log yet ($NYX_APP_LOG)"; fi
}

safe_rel_path() {
  case "$1" in
    ''|/*|*..*) return 1 ;;
  esac
  return 0
}

run_remote_command() {
  cmd_type="$1"; a1="$2"; a2="$3"
  case "$cmd_type" in
    restart)
      rm -f "$NYX_STOP_FILE"
      stop_app
      start_app
      printf 'app restarted' ;;
    start)
      rm -f "$NYX_STOP_FILE"
      start_app
      printf 'app started' ;;
    stop)
      touch "$NYX_STOP_FILE"
      stop_app
      printf 'app stopped' ;;
    update)
      err="$(git -C "$NYX_REPO_DIR" fetch origin "$NYX_BRANCH" 2>&1 && git -C "$NYX_REPO_DIR" reset --hard "origin/$NYX_BRANCH" 2>&1)" || {
        printf '%s' "$err" | tail -c 4000
        return 1
      }
      out="$err"
      if [ -n "${INSTALL:-}" ]; then
        if ! inst="$(cd "$NYX_REPO_DIR" && timeout 600 sh -c "$INSTALL" 2>&1)"; then
          printf '%s\ninstall command failed:\n%s' "$out" "$(printf '%s' "$inst" | tail -c 2000)"
          return 1
        fi
      fi
      rm -f "$NYX_STOP_FILE"
      stop_app
      start_app
      printf '%s\napp updated and restarted' "$(printf '%s' "$out" | tail -c 3500)" ;;
    run)
      out="$(cd "$NYX_REPO_DIR" && timeout 120 sh -c "$a1" 2>&1)"
      status=$?
      printf '%s' "$(printf '%s' "$out" | tail -c 6000)"
      return $status ;;
    write_file)
      if ! safe_rel_path "$a1"; then printf 'refused: path must stay inside the repository'; return 1; fi
      target="$NYX_REPO_DIR/$a1"
      mkdir -p "$(dirname "$target")" || { printf 'could not create folder for %s' "$a1"; return 1; }
      printf '%s' "$a2" > "$target" || { printf 'could not write %s' "$a1"; return 1; }
      printf 'wrote %s (%s bytes)' "$a1" "$(wc -c < "$target" | tr -d ' ')" ;;
    read_file)
      if ! safe_rel_path "$a1"; then printf 'refused: path must stay inside the repository'; return 1; fi
      if [ ! -f "$NYX_REPO_DIR/$a1" ]; then printf 'file not found: %s' "$a1"; return 1; fi
      head -c 12000 "$NYX_REPO_DIR/$a1" ;;
    logs)
      if [ -f "$NYX_APP_LOG" ]; then tail -n 120 "$NYX_APP_LOG"; else printf 'no app log yet'; fi ;;
    tunnel)
      stop_pidfile "$NYX_TUNNEL_PID"
      rm -f "$NYX_TUNNEL_TOKEN_FILE"
      printf 'tunnel restart queued' ;;
    env)
      write_env_file || true
      rm -f "$NYX_STOP_FILE"
      stop_app
      start_app
      printf 'environment updated and app restarted' ;;
    *)
      printf 'unknown command: %s' "$cmd_type"; return 1 ;;
  esac
}

cmd_agent() {
  load_config
  need curl
  need base64
  mkdir -p "$NYX_HOME" "$NYX_APP_DIR"
  RUN=""; INSTALL=""; TUNNEL=""; HOSTNAMES=""; PORT=""; BRANCH="$NYX_BRANCH"
  note "agent started for $NYX_REPO (host $NYX_HOST_ID)"
  while true; do
    app_state="stopped"; app_running && app_state="running"
    tun_state="off"; tunnel_running && tun_state="connected"
    reply="$(api GET "/api/cli/state?port=${PORT:-0}&app=$app_state&tunnel=$tun_state&version=$VERSION" 2>/dev/null)" || {
      sleep "$POLL_SECONDS"
      continue
    }
    # Split the assignment lines from the repeatable ENV_ENTRY / COMMAND lines.
    assigns=""
    cmds=""
    env_out=""
    : > "$NYX_HOME/state.env.tmp"
    while IFS= read -r line; do
      case "$line" in
        ENV_ENTRY=*)
          raw="${line#ENV_ENTRY=}"
          raw="${raw#\'}"; raw="${raw%\'}"
          k="$(b64d "${raw%%|*}")"
          v="$(b64d "${raw#*|}")"
          [ -n "$k" ] || continue
          printf "%s=%s\n" "$k" "$(sq "$v")" >> "$NYX_HOME/state.env.tmp"
          ;;
        COMMAND\ *)
          cmds="$cmds$line
" ;;
        *=*)
          assigns="$assigns$line
" ;;
      esac
    done <<EOF
$reply
EOF
    [ -n "$assigns" ] && eval "$assigns"
    RUN="$(b64d "${RUN_B64:-}" 2>/dev/null || true)"
    INSTALL="$(b64d "${INSTALL_B64:-}" 2>/dev/null || true)"
    TUNNEL="$(b64d "${TUNNEL_B64:-}" 2>/dev/null || true)"
    HOSTNAMES="$(b64d "${HOSTNAMES_B64:-}" 2>/dev/null || true)"
    PORT="${PORT:-0}"
    BRANCH="${BRANCH:-$NYX_BRANCH}"

    # Environment file: update it when the site's values changed.
    if ! cmp -s "$NYX_HOME/state.env.tmp" "$NYX_HOME/state.env" 2>/dev/null; then
      mv "$NYX_HOME/state.env.tmp" "$NYX_HOME/state.env"
      if write_env_file; then
        note "environment variables changed; restarting app"
        if [ ! -f "$NYX_STOP_FILE" ]; then stop_app; start_app; fi
      fi
    else
      rm -f "$NYX_HOME/state.env.tmp"
    fi

    # Tunnel follows the site's desired state on its own.
    ensure_tunnel

    # Supervise the app unless a `stop` command asked us to leave it down.
    if [ -n "$RUN" ] && [ ! -f "$NYX_STOP_FILE" ] && ! app_running; then
      start_app
    fi

    # Run queued remote commands.
    if [ -n "$cmds" ]; then
      printf '%s' "$cmds" | while IFS= read -r line; do
        [ -n "$line" ] || continue
        body="${line#COMMAND }"
        # shellcheck disable=SC2086
        set -- $body
        cid="${1:-}"; ctype="${2:-}"; arg1="${3:--}"; arg2="${4:--}"
        [ -n "$cid" ] || continue
        a1=""; a2=""
        [ "$arg1" = "-" ] || a1="$(b64d "$arg1")"
        [ "$arg2" = "-" ] || a2="$(b64d "$arg2")"
        output="$(run_remote_command "$ctype" "$a1" "$a2" 2>&1)"
        code=$?
        result_status="ok"
        [ "$code" -eq 0 ] || result_status="fail"
        {
          printf '%s\n' "$cid"
          printf '%s\n' "$result_status"
          printf '%s' "$output"
        } | api POST '/api/cli/result' -H 'content-type: text/plain' --data-binary @- >/dev/null 2>&1 || true
        note "command $ctype ($cid): $result_status"
      done
    fi

    # Upload new app log lines so the site and MCP can read them.
    if [ -f "$NYX_APP_LOG" ]; then
      lines="$(wc -l < "$NYX_APP_LOG" | tr -d ' ')"
      if [ "$lines" != "$(cat "$NYX_LOGLINES" 2>/dev/null || echo 0)" ]; then
        tail -n 80 "$NYX_APP_LOG" | api POST '/api/cli/logs' -H 'content-type: text/plain' --data-binary @- >/dev/null 2>&1 || true
        printf '%s' "$lines" > "$NYX_LOGLINES"
      fi
    fi

    sleep "$POLL_SECONDS"
  done
}

main() {
  cmd="${1:-help}"
  [ $# -gt 0 ] && shift
  case "$cmd" in
    setup) cmd_setup "$@" ;;
    up) cmd_up ;;
    down) cmd_down ;;
    agent|__agent) cmd_agent ;;
    env) cmd_env ;;
    update) cmd_update ;;
    restart) cmd_restart ;;
    status) cmd_status ;;
    logs) cmd_logs "$@" ;;
    version|--version|-v) note "$VERSION" ;;
    help|--help|-h) usage ;;
    *) usage; exit 1 ;;
  esac
}

main "$@"

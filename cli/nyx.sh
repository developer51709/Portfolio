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
VERSION="1.4.1"
POLL_SECONDS="${NYX_POLL_SECONDS:-4}"

# Service hosting (systemd) defaults; refreshed from the server state poll.
HOSTING_MODE="${HOSTING_MODE:-auto}"
SETUP_SCRIPT="${SETUP_SCRIPT:-}"
SERVICE_CLI="${SERVICE_CLI:-}"
SERVICE_UNIT="${SERVICE_UNIT:-}"
ENV_FILE="${ENV_FILE:-.env}"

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
  nyx env [pull]                                Refresh the environment variables from the site
  nyx env push                                  Push this host's env file to the site's stored env vars
  nyx update                                    Ask the site to push the latest update now
  nyx restart                                   Restart the app
  nyx cli update                                Update the nyx CLI to the latest version
  nyx uninstall                                 Remove services, project files and the CLI
  nyx version                                   Print the CLI version
  nyx help                                      Show this help

Files live in ~/.nyx (config, agent log) and ~/nyx/<repo> (the app checkout).
The agent polls the site every few seconds, so updates, restarts, file changes,
environment changes and tunnel setup sent from the site happen on their own.

Service hosting:
  In auto or systemd mode, setup runs the project hosting setup script
  (service/setup.sh) when it exists, then manages the worker through the
  project custom CLI (<cli> service start|stop|restart|status) or systemctl.
  Use `nyx setup <key> --no-start` to install without starting the worker.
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
  HOSTING_MODE="${HOSTING_MODE:-auto}"
  SETUP_SCRIPT="${SETUP_SCRIPT:-}"
  SERVICE_CLI="${SERVICE_CLI:-}"
  SERVICE_UNIT="${SERVICE_UNIT:-}"
  ENV_FILE="${ENV_FILE:-.env}"
}

normalize_env_file_value() {
  value="$1"
  value="${value#"${value%%[![:space:]]*}"}"
  value="$(printf '%s' "$value" | sed -E \
    -e 's#^\$\{[A-Z0-9_]+:[-=]([^}]*)\}$#\1#' \
    -e 's#^\$\{?[A-Z0-9_]*WORKDIR\}?/##')"
  value="${value#./}"
  case "$value" in
    ''|/*|*..*|*[!A-Za-z0-9._/-]*) return 1 ;;
  esac
  printf '%s' "$value"
}

decode_service_vars() {
  HOSTING_MODE="${HOSTING_MODE:-auto}"
  SETUP_SCRIPT="$(b64d "${SETUP_B64:-}" 2>/dev/null || true)"
  SERVICE_CLI="$(b64d "${SERVICE_CLI_B64:-}" 2>/dev/null || true)"
  SERVICE_UNIT="$(b64d "${SERVICE_UNIT_B64:-}" 2>/dev/null || true)"
  ef="$(b64d "${ENV_FILE_B64:-}" 2>/dev/null || true)"
  ef="$(normalize_env_file_value "$ef" 2>/dev/null || true)"
  ENV_FILE="${ef:-.env}"
}

# Last good state from the site, so an outage does not stop local supervision.
load_cached_remote_state() {
  cache="$NYX_HOME/remote.state"
  [ -f "$cache" ] || return 1
  while IFS= read -r line; do
    case "$line" in
      RUN_B64=*|INSTALL_B64=*|PORT=*|TUNNEL_B64=*|HOSTNAMES_B64=*|BRANCH=*|HOSTING_MODE=*|SETUP_B64=*|SERVICE_CLI_B64=*|SERVICE_UNIT_B64=*|ENV_FILE_B64=*|CONFIG_PRESENT=*)
        eval "$line"
        ;;
    esac
  done < "$cache"
  return 0
}

save_cached_remote_state() {
  cache="$NYX_HOME/remote.state"
  tmp="$NYX_HOME/remote.state.tmp"
  printf '%s' "$1" > "$tmp" || return 1
  chmod 600 "$tmp" 2>/dev/null || true
  if cmp -s "$tmp" "$cache" 2>/dev/null; then
    rm -f "$tmp"
  else
    mv "$tmp" "$cache"
  fi
}

# Refresh the runtime and service settings without claiming queued commands.
fetch_remote_config() {
  reply="$(api GET '/api/cli/state?port=0&app=unknown&tunnel=unknown&consume=0&version='"$VERSION" 2>/dev/null || true)"
  [ -n "$reply" ] || return 1
  while IFS= read -r line; do
    case "$line" in
      RUN_B64=*|INSTALL_B64=*|PORT=*|TUNNEL_B64=*|HOSTNAMES_B64=*|BRANCH=*|HOSTING_MODE=*|SETUP_B64=*|SERVICE_CLI_B64=*|SERVICE_UNIT_B64=*|ENV_FILE_B64=*)
        eval "$line"
        ;;
    esac
  done <<EOF
$reply
EOF
  decode_service_vars
  return 0
}

api() {
  method="$1"; path="$2"; shift 2
  curl -fsS -m "${NYX_API_TIMEOUT:-25}" -X "$method" -H "Authorization: Bearer $NYX_TOKEN" -H 'X-Nyx-Format: text' "$@" "$NYX_SERVER$path"
}

app_running() { [ -f "$NYX_APP_PID" ] && kill -0 "$(cat "$NYX_APP_PID" 2>/dev/null)" 2>/dev/null; }
tunnel_running() { [ -f "$NYX_TUNNEL_PID" ] && kill -0 "$(cat "$NYX_TUNNEL_PID" 2>/dev/null)" 2>/dev/null; }
agent_running() { [ -f "$NYX_AGENT_PID" ] && kill -0 "$(cat "$NYX_AGENT_PID" 2>/dev/null)" 2>/dev/null; }

repo_rel_path() {
  case "$1" in
    ''|/*|*..*|*\\*) return 1 ;;
  esac
  return 0
}

env_file_assignment_line() {
  line="${1#"${1%%[![:space:]]*}"}"
  case "$line" in
    export[[:space:]]*) line="${line#export}"; line="${line#"${line%%[![:space:]]*}"}" ;;
  esac
  case "$line" in
    *=*) ;;
    *) return 1 ;;
  esac
  name="${line%%=*}"
  rest="${line#*=}"
  case "$name" in
    ENV_FILE|*_ENV_FILE) ;;
    *) return 1 ;;
  esac
  case "$name" in
    *[!A-Z0-9_]*) return 1 ;;
  esac
  rest="${rest#"${rest%%[![:space:]]*}"}"
  case "$rest" in
    \"*) rest="${rest#\"}"; rest="${rest%%\"*}" ;;
    \'*) rest="${rest#\'}"; rest="${rest%%\'*}" ;;
    *) rest="${rest%%[[:space:]#;]*}" ;;
  esac
  printf '%s|%s' "$name" "$rest"
}

detect_env_file_from_cli() {
  for dir in "$NYX_REPO_DIR/service/cli/bin" "$NYX_REPO_DIR/hosting/cli/bin"; do
    [ -d "$dir" ] || continue
    for file in "$dir"/*; do
      [ -f "$file" ] || continue
      exact=""
      fallback=""
      while IFS= read -r line || [ -n "$line" ]; do
        parsed="$(env_file_assignment_line "$line")" || continue
        name="${parsed%%|*}"
        value="${parsed#*|}"
        value="$(normalize_env_file_value "$value" 2>/dev/null || true)"
        [ -n "$value" ] || continue
        if [ "$name" = "ENV_FILE" ]; then exact="$value"; break; fi
        [ -n "$fallback" ] || fallback="$value"
      done < "$file"
      candidate="${exact:-$fallback}"
      if [ -n "$candidate" ]; then
        printf '%s' "$candidate"
        return 0
      fi
    done
  done
  return 1
}

env_file_path() {
  ef="${ENV_FILE:-.env}"
  ef="$(normalize_env_file_value "$ef" 2>/dev/null || true)"
  [ -n "$ef" ] || ef=".env"
  if [ "$ef" = ".env" ] && is_service_mode; then
    detected="$(detect_env_file_from_cli 2>/dev/null || true)"
    [ -n "$detected" ] && ef="$detected"
  fi
  printf '%s/%s' "$NYX_REPO_DIR" "$ef"
}

hosting_setup_script() {
  if [ -n "${SETUP_SCRIPT:-}" ] && repo_rel_path "$SETUP_SCRIPT" && [ -f "$NYX_REPO_DIR/$SETUP_SCRIPT" ]; then
    printf '%s' "$NYX_REPO_DIR/$SETUP_SCRIPT"
    return 0
  fi
  for candidate in service/setup.sh hosting/setup.sh deploy/setup.sh deployment/setup.sh scripts/hosting-setup.sh scripts/setup.sh; do
    if [ -f "$NYX_REPO_DIR/$candidate" ]; then
      printf '%s' "$NYX_REPO_DIR/$candidate"
      return 0
    fi
  done
  for candidate in "$NYX_REPO_DIR"/service/*/setup.sh "$NYX_REPO_DIR"/hosting/*/setup.sh; do
    if [ -f "$candidate" ]; then
      printf '%s' "$candidate"
      return 0
    fi
  done
  return 1
}

# The project custom CLI (e.g. niko, nyxen) installed by the hosting setup
# script. An empty config looks at service/cli/bin in the checkout.
service_cli_path() {
  cli="${SERVICE_CLI:-}"
  if [ -z "$cli" ]; then
    repo_name="${NYX_REPO#*/}"
    repo_lower="$(printf '%s' "${repo_name##*/}" | tr 'A-Z' 'a-z')"
    for dir in "$NYX_REPO_DIR/service/cli/bin" "$NYX_REPO_DIR/hosting/cli/bin"; do
      [ -d "$dir" ] || continue
      for file in "$dir"/*; do
        [ -f "$file" ] || continue
        name="${file##*/}"
        lower="$(printf '%s' "$name" | tr 'A-Z' 'a-z')"
        if [ "$lower" = "$repo_lower" ]; then cli="$name"; break; fi
        [ -n "$cli" ] || cli="$name"
      done
      [ -n "$cli" ] && break
    done
  fi
  [ -n "$cli" ] || return 1
  case "$cli" in
    */*)
      candidate="$NYX_REPO_DIR/${cli#./}"
      if [ -x "$candidate" ]; then printf '%s' "$candidate"; return 0; fi
      return 1
      ;;
  esac
  if command -v "$cli" >/dev/null 2>&1; then command -v "$cli"; return 0; fi
  for dir in "${NYX_BIN_DIR:-$HOME/.local/bin}" "$HOME/.local/bin" "/usr/local/bin" "/usr/bin"; do
    if [ -x "$dir/$cli" ]; then printf '%s' "$dir/$cli"; return 0; fi
  done
  return 1
}

service_unit_name() {
  unit="${SERVICE_UNIT:-}"
  if [ -z "$unit" ]; then
    cli=""
    cli_path="$(service_cli_path 2>/dev/null || true)"
    [ -n "$cli_path" ] && cli="${cli_path##*/}"
    [ -n "$cli" ] || cli="${SERVICE_CLI##*/}"
    for candidate in "$NYX_REPO_DIR"/service/*.service "$NYX_REPO_DIR"/hosting/*.service; do
      [ -f "$candidate" ] || continue
      name="${candidate##*/}"
      if [ -n "$cli" ] && [ "$name" = "$cli.service" ]; then unit="$name"; break; fi
      [ -n "$unit" ] || unit="$name"
    done
    if [ -z "$unit" ] && [ -n "$cli" ]; then unit="$cli.service"; fi
  fi
  printf '%s' "$unit"
}

# auto uses the service design when the checkout has a hosting setup script,
# custom CLI or unit; command forces the legacy nohup runner; systemd forces it.
is_service_mode() {
  case "${HOSTING_MODE:-auto}" in
    command) return 1 ;;
    systemd) return 0 ;;
  esac
  if hosting_setup_script >/dev/null 2>&1; then return 0; fi
  [ -n "${SERVICE_CLI:-}" ] && return 0
  [ -n "${SERVICE_UNIT:-}" ] && return 0
  return 1
}

systemd_unit_file_name() {
  case "$1" in
    *.service) printf '%s' "$1" ;;
    *) printf '%s.service' "$1" ;;
  esac
}

systemd_scope() {
  unit_file="$(systemd_unit_file_name "$1")"
  if [ -f "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$unit_file" ]; then
    printf 'user'; return 0
  fi
  if [ -f "/etc/systemd/system/$unit_file" ] || [ -f "/lib/systemd/system/$unit_file" ] || [ -f "/usr/lib/systemd/system/$unit_file" ]; then
    printf 'system'; return 0
  fi
  if [ "$(id -u)" -eq 0 ] || command -v sudo >/dev/null 2>&1; then printf 'system'; else printf 'user'; fi
}

systemd_run() {
  scope="$1"; shift
  if [ "$scope" = "user" ]; then systemctl --user "$@"; return $?; fi
  if [ "$(id -u)" -eq 0 ]; then systemctl "$@"; return $?; fi
  systemctl "$@" 2>/dev/null && return 0
  if command -v sudo >/dev/null 2>&1; then sudo -n systemctl "$@"; return $?; fi
  return 1
}

service_active() {
  if cli="$(service_cli_path 2>/dev/null)"; then
    "$cli" service status >/dev/null 2>&1
    return $?
  fi
  unit="$(service_unit_name)"
  [ -n "$unit" ] || return 1
  command -v systemctl >/dev/null 2>&1 || return 1
  scope="$(systemd_scope "$unit")"
  systemd_run "$scope" is-active --quiet "$unit" >/dev/null 2>&1
}

# Run start, stop or restart through the custom CLI, or systemctl with the unit.
service_do() {
  action="$1"
  if cli="$(service_cli_path 2>/dev/null)"; then
    "$cli" service "$action"
    return $?
  fi
  unit="$(service_unit_name)"
  [ -n "$unit" ] || { note "no service CLI or systemd unit is configured"; return 1; }
  command -v systemctl >/dev/null 2>&1 || { note "systemctl is not installed"; return 1; }
  scope="$(systemd_scope "$unit")"
  systemd_run "$scope" "$action" "$unit"
}

service_log_lines() {
  n="${1:-80}"
  unit="$(service_unit_name)"
  [ -n "$unit" ] || return 1
  command -v journalctl >/dev/null 2>&1 || return 1
  scope="$(systemd_scope "$unit")"
  if [ "$scope" = "user" ]; then
    journalctl --user -u "$unit" -n "$n" --no-pager 2>/dev/null || return 1
  else
    journalctl -u "$unit" -n "$n" --no-pager 2>/dev/null || sudo -n journalctl -u "$unit" -n "$n" --no-pager 2>/dev/null || return 1
  fi
}

worker_running() {
  if is_service_mode; then service_active; else app_running; fi
}

# Run the project's hosting setup script when it has one. Scripts that support
# --no-start get it, so nyx starts the service after env and config are ready.
run_hosting_setup_script() {
  script="$(hosting_setup_script 2>/dev/null || true)"
  [ -n "$script" ] && [ -f "$script" ] || return 0
  setup_arg=""
  if grep -q -- '--no-start' "$script" 2>/dev/null; then setup_arg="--no-start"; fi
  note "running hosting setup script: ${script#$NYX_REPO_DIR/}"
  # shellcheck disable=SC2086
  out="$(cd "$NYX_REPO_DIR" && bash "$script" $setup_arg 2>&1)"
  status=$?
  [ -n "$out" ] && printf '%s\n' "$out"
  if [ "$status" -ne 0 ]; then
    note "hosting setup script failed (exit $status)"
  else
    note "hosting setup script finished"
  fi
  return $status
}

start_worker() {
  if is_service_mode; then service_do start; return $?; fi
  start_app
}

stop_worker() {
  if is_service_mode; then service_do stop; return $?; fi
  stop_app
}

restart_worker() {
  if is_service_mode; then
    service_do restart && return 0
    service_do stop || true
    sleep 1
    service_do start
    return $?
  fi
  stop_app
  start_app
}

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
  env_file="$(env_file_path)"
  env_content=""
  if [ -f "$NYX_HOME/state.env" ]; then
    env_content="$(cat "$NYX_HOME/state.env")"
  fi
  if [ "$env_content" != "$(cat "$env_file" 2>/dev/null || true)" ]; then
    mkdir -p "$(dirname "$env_file")" 2>/dev/null || true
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
  HOSTING_MODE="${HOSTING_MODE:-auto}"
  SETUP_SCRIPT="$(b64d "${SETUP_B64:-}" 2>/dev/null || true)"
  SERVICE_CLI="$(b64d "${SERVICE_CLI_B64:-}" 2>/dev/null || true)"
  SERVICE_UNIT="$(b64d "${SERVICE_UNIT_B64:-}" 2>/dev/null || true)"
  ef="$(b64d "${ENV_FILE_B64:-}" 2>/dev/null || true)"
  ENV_FILE="$(normalize_env_file_value "$ef" 2>/dev/null || true)"
  [ -n "$ENV_FILE" ] || ENV_FILE=".env"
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
  cmd_env_pull || true
  install_cmd="$(b64d "${INSTALL_B64:-}" 2>/dev/null || true)"
  if [ -n "$install_cmd" ]; then
    note "running install command: $install_cmd"
    ( cd "$NYX_REPO_DIR" && timeout 600 sh -c "$install_cmd" ) || note "install command failed; you can run it yourself later"
  fi
  # Systemd service projects ship a hosting setup script; run it automatically
  # so the unit and custom CLI are installed before the worker starts.
  if [ "${HOSTING_MODE:-auto}" != "command" ]; then
    if setup_script="$(hosting_setup_script 2>/dev/null || true)" && [ -n "$setup_script" ]; then
      run_hosting_setup_script || note "hosting setup script did not finish; you can run it yourself later"
    else
      note "no hosting setup script found; using the configured service CLI or unit"
    fi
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

cmd_env_pull() {
  load_config
  # Do not claim queued commands here: the agent executes and acknowledges them.
  reply="$(api GET '/api/cli/state?port=0&app=unknown&tunnel=unknown&consume=0&version='"$VERSION" 2>/dev/null || true)"
  [ -n "$reply" ] || return 1
  mkdir -p "$NYX_HOME"
  : > "$NYX_HOME/state.env.tmp"
  count=0
  STATE_OK=0
  CONFIG_PRESENT=0
  while IFS= read -r line; do
    case "$line" in
      ENV_ENTRY=*)
        raw="${line#ENV_ENTRY=}"
        raw="${raw#\'}"; raw="${raw%\'}"
        k="$(b64d "${raw%%|*}")"
        v="$(b64d "${raw#*|}")"
        [ -n "$k" ] || continue
        printf "%s=%s\n" "$k" "$(sq "$v")" >> "$NYX_HOME/state.env.tmp"
        count=$((count + 1))
        ;;
      STATE_OK=1)
        STATE_OK=1
        ;;
      RUN_B64=*|INSTALL_B64=*|PORT=*|TUNNEL_B64=*|HOSTNAMES_B64=*|BRANCH=*|HOSTING_MODE=*|SETUP_B64=*|SERVICE_CLI_B64=*|SERVICE_UNIT_B64=*|ENV_FILE_B64=*|CONFIG_PRESENT=*)
        eval "$line"
        ;;
    esac
  done <<EOF
$reply
EOF
  if [ "$STATE_OK" != "1" ] || [ "${CONFIG_PRESENT:-0}" != "1" ]; then
    rm -f "$NYX_HOME/state.env.tmp"
    return 1
  fi
  mv "$NYX_HOME/state.env.tmp" "$NYX_HOME/state.env"
  decode_service_vars
  write_env_file || true
  HOSTNAMES="$(b64d "${HOSTNAMES_B64:-}" 2>/dev/null || true)"
  note "$count environment variable(s) written to $(env_file_path)"
  # Commands that arrived in this poll are left for the agent; mark them sent already.
}

cmd_env_push() {
  load_config
  need curl
  need base64
  fetch_remote_config || true
  env_file="$(env_file_path)"
  [ -f "$env_file" ] || die "env file not found: $env_file"
  encoded="$(base64 < "$env_file" 2>/dev/null | tr -d '\r\n')"
  [ -n "$encoded" ] || die "could not read env file: $env_file"
  reply="$(printf '%s' "$encoded" | api POST '/api/cli/env' -H 'content-type: text/plain' --data-binary @- 2>&1)" \
    || die "could not push environment variables: $reply"
  note "$reply"
}

cmd_env() {
  sub="${1:-pull}"
  case "$sub" in
    pull) cmd_env_pull ;;
    push) cmd_env_push ;;
    *) die "usage: nyx env [pull] | nyx env push" ;;
  esac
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
  fetch_remote_config || true
  stop_pidfile "$NYX_AGENT_PID"
  stop_worker >/dev/null 2>&1 || true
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

# Path of the installed nyx script: NYX_CLI_PATH, then the `nyx` on PATH, then
# this script. Symlinks are resolved so an update replaces the real file.
cli_install_path() {
  path="${NYX_CLI_PATH:-}"
  if [ -z "$path" ]; then
    path="$(command -v nyx 2>/dev/null || true)"
    [ -n "$path" ] || path="$0"
  fi
  case "$path" in
    */*) ;;
    *) path="$(command -v "$path" 2>/dev/null || true)" ;;
  esac
  [ -n "$path" ] || return 1
  if command -v readlink >/dev/null 2>&1; then
    resolved="$(readlink -f "$path" 2>/dev/null || true)"
    [ -n "$resolved" ] && path="$resolved"
  fi
  printf '%s' "$path"
}

# The server that serves /cli/nyx: the saved config first, then NYX_SERVER.
cli_server_url() {
  url=""
  if [ -f "$CONFIG_FILE" ]; then
    url="$(
      # shellcheck disable=SC1090
      . "$CONFIG_FILE" 2>/dev/null || exit 0
      printf '%s' "${NYX_SERVER:-}"
    )"
  fi
  [ -n "$url" ] || url="$NYX_SERVER"
  case "$url" in
    ''|__*) return 1 ;;
  esac
  printf '%s' "${url%/}"
}

write_cli_file() {
  src="$1"; dest="$2"; dir="$(dirname "$dest")"
  mkdir -p "$dir" 2>/dev/null || true
  if [ -w "$dest" ] || [ -w "$dir" ]; then
    if command -v install >/dev/null 2>&1; then
      install -m 755 "$src" "$dest" 2>/dev/null && return 0
    fi
    cp "$src" "$dest" 2>/dev/null && chmod +x "$dest" 2>/dev/null && return 0
    return 1
  fi
  if command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
    if command -v install >/dev/null 2>&1; then
      sudo -n install -m 755 "$src" "$dest" 2>/dev/null && return 0
    fi
    sudo -n cp "$src" "$dest" 2>/dev/null && sudo -n chmod +x "$dest" 2>/dev/null && return 0
  fi
  return 1
}

cmd_cli_update() {
  need curl
  server="$(cli_server_url || true)"
  [ -n "$server" ] || die "no server URL. Set NYX_SERVER, then run the command again."
  target="$(cli_install_path || true)"
  [ -n "$target" ] || die "could not find the nyx script. Set NYX_CLI_PATH, then run the command again."
  tmp="$NYX_HOME/nyx.update.$$"
  mkdir -p "$NYX_HOME"
  curl -fsSL -m 60 "$server/cli/nyx" -o "$tmp" 2>/dev/null \
    || { rm -f "$tmp"; die "could not download the CLI from $server"; }
  if [ ! -s "$tmp" ] || ! head -n 1 "$tmp" 2>/dev/null | grep -q '^#!'; then
    rm -f "$tmp"
    die "the downloaded CLI file is not valid"
  fi
  if ! write_cli_file "$tmp" "$target"; then
    rm -f "$tmp"
    die "could not write $target. Run: sudo nyx cli update"
  fi
  rm -f "$tmp"
  new_version="$(sed -n 's/^VERSION="\([^"]*\)".*/\1/p' "$target" | head -n 1)"
  note "CLI updated at $target${new_version:+ (version $new_version)}"
  note "Restart the agent to use it: nyx down && nyx up"
}

# Stop and remove one systemd unit, in the user scope and the system scope.
stop_and_remove_unit() {
  unit="$(systemd_unit_file_name "$1")"
  [ -n "$unit" ] || return 0
  command -v systemctl >/dev/null 2>&1 || return 0
  for scope in user system; do
    if [ "$scope" = "user" ]; then
      unit_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
    else
      unit_dir="/etc/systemd/system"
    fi
    file="$unit_dir/$unit"
    loaded=0
    if [ -f "$file" ]; then
      loaded=1
    elif [ "$scope" = "user" ]; then
      systemctl --user list-unit-files "$unit" 2>/dev/null | grep -q "^$unit" && loaded=1
      [ "$loaded" = "1" ] || systemctl --user list-units --all "$unit" 2>/dev/null | grep -q "$unit" && loaded=1
    else
      systemctl list-unit-files "$unit" 2>/dev/null | grep -q "^$unit" && loaded=1
      [ "$loaded" = "1" ] || systemctl list-units --all "$unit" 2>/dev/null | grep -q "$unit" && loaded=1
    fi
    [ "$loaded" = "1" ] || continue
    if [ "$scope" = "user" ]; then
      systemctl --user disable --now "$unit" >/dev/null 2>&1 || true
      systemctl --user reset-failed "$unit" >/dev/null 2>&1 || true
      rm -f "$file" 2>/dev/null || true
      systemctl --user daemon-reload >/dev/null 2>&1 || true
    elif [ "$(id -u)" -eq 0 ]; then
      systemctl disable --now "$unit" >/dev/null 2>&1 || true
      systemctl reset-failed "$unit" >/dev/null 2>&1 || true
      rm -f "$file" 2>/dev/null || true
      systemctl daemon-reload >/dev/null 2>&1 || true
    elif command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
      sudo -n systemctl disable --now "$unit" >/dev/null 2>&1 || true
      sudo -n systemctl reset-failed "$unit" >/dev/null 2>&1 || true
      sudo -n rm -f "$file" >/dev/null 2>&1 || true
      sudo -n systemctl daemon-reload >/dev/null 2>&1 || true
    else
      note "cannot remove system service $unit without root; run: sudo systemctl disable --now $unit && sudo rm -f $file"
      continue
    fi
    note "removed service $unit ($scope)"
  done
}

remove_services() {
  units=""
  add_unit() {
    candidate="$(systemd_unit_file_name "$1")"
    case "$candidate" in
      ''|*[!A-Za-z0-9_.@-]*) return 0 ;;
    esac
    for existing in $units; do
      [ "$(systemd_unit_file_name "$existing")" = "$candidate" ] && return 0
    done
    units="$units $candidate"
  }
  [ -n "${SERVICE_UNIT:-}" ] && add_unit "$SERVICE_UNIT"
  if [ -n "${NYX_REPO_DIR:-}" ] && [ -d "$NYX_REPO_DIR" ]; then
    for file in "$NYX_REPO_DIR"/service/*.service "$NYX_REPO_DIR"/hosting/*.service; do
      [ -f "$file" ] && add_unit "${file##*/}"
    done
  fi
  if [ -n "${NYX_REPO_DIR:-}" ] && [ -n "${NYX_REPO:-}" ]; then
    name="${NYX_REPO##*/}"
    cli="$(service_cli_path 2>/dev/null || true)"
    [ -n "$cli" ] && add_unit "${cli##*/}"
    add_unit "$name"
    derived="$(service_unit_name 2>/dev/null || true)"
    [ -n "$derived" ] && add_unit "$derived"
  fi
  for unit in $units; do
    stop_and_remove_unit "$unit"
  done
}

# Remove the "# nyx: add to PATH" block that install.sh appends to shell files.
remove_path_blocks() {
  for rc in "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.zshrc" "$HOME/.zprofile" "$HOME/.profile"; do
    [ -f "$rc" ] || continue
    grep -Fq '# nyx: add to PATH' "$rc" 2>/dev/null || continue
    tmp="$rc.nyx.$$"
    if awk '/# nyx: add to PATH/ {skip=1; next} skip==1 {skip=0; next} {print}' "$rc" > "$tmp" 2>/dev/null; then
      mv "$tmp" "$rc" 2>/dev/null || rm -f "$tmp"
    else
      rm -f "$tmp"
    fi
  done
}

remove_cli_file() {
  file="$1"
  [ -f "$file" ] || return 0
  dir="$(dirname "$file")"
  if [ -w "$file" ] || [ -w "$dir" ]; then
    rm -f "$file" 2>/dev/null && return 0
  fi
  if command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
    sudo -n rm -f "$file" 2>/dev/null && return 0
  fi
  return 1
}

cmd_uninstall() {
  # The config may be absent (for example after a partial install), so read it
  # only when it exists and still continue to the CLI prompt.
  if [ -f "$CONFIG_FILE" ]; then
    # shellcheck disable=SC1090
    . "$CONFIG_FILE" 2>/dev/null || true
  fi
  NYX_SERVER="${NYX_SERVER%/}"
  if [ -n "${NYX_REPO:-}" ]; then
    NYX_REPO_DIR="${NYX_REPO_DIR:-$HOME/nyx/${NYX_REPO##*/}}"
  fi
  NYX_REPO_DIR="${NYX_REPO_DIR:-}"
  NYX_BRANCH="${NYX_BRANCH:-main}"
  NYX_APP_DIR="${NYX_REPO_DIR:-}/.nyx"
  NYX_APP_PID="$NYX_APP_DIR/app.pid"
  NYX_APP_LOG="$NYX_APP_DIR/app.log"
  NYX_TUNNEL_PID="$NYX_HOME/cloudflared.pid"
  NYX_TUNNEL_TOKEN_FILE="$NYX_HOME/tunnel.token"
  NYX_AGENT_PID="$NYX_HOME/agent.pid"
  NYX_STOP_FILE="$NYX_HOME/manual-stop"
  NYX_LOGLINES="$NYX_HOME/loglines"
  HOSTING_MODE="${HOSTING_MODE:-auto}"
  SETUP_SCRIPT="${SETUP_SCRIPT:-}"
  SERVICE_CLI="${SERVICE_CLI:-}"
  SERVICE_UNIT="${SERVICE_UNIT:-}"
  ENV_FILE="${ENV_FILE:-.env}"

  note "stopping the agent, app and tunnel"
  stop_pidfile "$NYX_AGENT_PID"
  stop_pidfile "$NYX_TUNNEL_PID"
  rm -f "$NYX_TUNNEL_TOKEN_FILE"
  if [ -n "$NYX_REPO_DIR" ]; then
    stop_app >/dev/null 2>&1 || true
  fi

  note "removing systemd services"
  remove_services

  if [ -n "$NYX_REPO_DIR" ]; then
    case "$NYX_REPO_DIR" in
      /|"$HOME"|"$HOME/"|"$HOME/nyx"|"$HOME/nyx/")
        note "skipping protected path: $NYX_REPO_DIR" ;;
      *)
        if [ -e "$NYX_REPO_DIR" ]; then
          rm -rf "$NYX_REPO_DIR" && note "removed project files: $NYX_REPO_DIR" \
            || note "could not remove $NYX_REPO_DIR"
        fi
        rmdir "$HOME/nyx" 2>/dev/null || true
        ;;
    esac
  fi
  if [ -d "$NYX_HOME" ]; then
    rm -rf "$NYX_HOME" && note "removed nyx state: $NYX_HOME" \
      || note "could not remove $NYX_HOME"
  fi

  cli_path="$(cli_install_path || true)"
  if [ -z "$cli_path" ] || [ ! -f "$cli_path" ]; then
    note "nyx CLI not found; nothing to remove"
    return 0
  fi
  answer=""
  if [ -t 0 ]; then
    printf 'Remove the nyx CLI at %s? [y/N] ' "$cli_path"
    read -r answer 2>/dev/null || answer=""
  elif ( : </dev/tty ) 2>/dev/null; then
    printf 'Remove the nyx CLI at %s? [y/N] ' "$cli_path" > /dev/tty 2>/dev/null
    read -r answer < /dev/tty 2>/dev/null || answer=""
  else
    note "no terminal for a prompt; the CLI is kept at $cli_path"
    return 0
  fi
  case "$answer" in
    y|Y|yes|YES|Yes)
      if remove_cli_file "$cli_path"; then
        remove_path_blocks
        note "removed the nyx CLI from $cli_path"
        note "open a new shell to refresh PATH"
      else
        note "could not remove $cli_path. Run: sudo rm -f $cli_path"
      fi
      ;;
    *)
      note "CLI kept at $cli_path. Remove it yourself with: rm -f $cli_path"
      ;;
  esac
}

cmd_cli() {
  sub="${1:-help}"
  [ $# -gt 0 ] && shift
  case "$sub" in
    update) cmd_cli_update ;;
    version|--version) note "$VERSION" ;;
    help|--help|-h) usage ;;
    *) die "usage: nyx cli update" ;;
  esac
}

cmd_status() {
  load_config
  fetch_remote_config || true
  app="stopped"
  if is_service_mode; then
    service_active && app="running (service)"
  else
    app_running && app="running"
  fi
  tun="stopped"; tunnel_running && tun="running"
  ag="stopped"; agent_running && ag="running"
  note "server: $NYX_SERVER"
  note "repo:   $NYX_REPO ($NYX_REPO_DIR)"
  note "host:   $NYX_HOST_ID"
  note "app:    $app"
  note "agent:  $ag"
  note "tunnel: $tun"
  mode="$HOSTING_MODE"
  if is_service_mode; then
    mode="$mode (effective: service)"
  else
    mode="$mode (effective: command)"
  fi
  note "mode:   $mode"
  if script="$(hosting_setup_script 2>/dev/null || true)" && [ -n "$script" ]; then
    note "setup:  ${script#$NYX_REPO_DIR/}"
  else
    note "setup:  none"
  fi
  if cli="$(service_cli_path 2>/dev/null || true)" && [ -n "$cli" ]; then
    note "cli:    $cli"
  elif [ -n "$SERVICE_CLI" ]; then
    note "cli:    $SERVICE_CLI (not installed yet)"
  fi
  unit="$(service_unit_name)"
  [ -n "$unit" ] && note "unit:   $unit"
  env_path="$(env_file_path)"
  if [ -f "$env_path" ]; then
    note "env:    $(grep -c '^[A-Za-z_][A-Za-z0-9_]*=' "$env_path" 2>/dev/null || echo 0) variable(s) in ${env_path#$NYX_REPO_DIR/}"
  fi
}

cmd_logs() {
  load_config
  fetch_remote_config || true
  n="${1:-60}"
  if is_service_mode; then
    if svc_logs="$(service_log_lines "$n" 2>/dev/null)" && [ -n "$svc_logs" ]; then
      printf '%s\n' "$svc_logs"
      return 0
    fi
  fi
  if [ -f "$NYX_APP_LOG" ]; then tail -n "$n" "$NYX_APP_LOG"; else note "no app log yet ($NYX_APP_LOG)"; fi
}

safe_rel_path() {
  case "$1" in
    ''|/*|*..*) return 1 ;;
  esac
  return 0
}

run_remote_command() {
  cmd_type="${1:-}"; a1="${2:-}"; a2="${3:-}"
  case "$cmd_type" in
    restart)
      rm -f "$NYX_STOP_FILE"
      if is_service_mode; then
        svc_out="$(restart_worker 2>&1)" || { printf '%s' "${svc_out:-service restart failed}"; return 1; }
        printf '%s' "${svc_out:-service restarted}"
      else
        stop_app
        start_app
        printf 'app restarted'
      fi ;;
    start)
      rm -f "$NYX_STOP_FILE"
      if is_service_mode; then
        svc_out="$(start_worker 2>&1)" || { printf '%s' "${svc_out:-service start failed}"; return 1; }
        printf '%s' "${svc_out:-service started}"
      else
        start_app
        printf 'app started'
      fi ;;
    stop)
      touch "$NYX_STOP_FILE"
      if is_service_mode; then
        svc_out="$(stop_worker 2>&1)" || { printf '%s' "${svc_out:-service stop failed}"; return 1; }
        printf '%s' "${svc_out:-service stopped}"
      else
        stop_app
        printf 'app stopped'
      fi ;;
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
      # Re-run the hosting setup script so the unit and custom CLI match the
      # new checkout; --no-start keeps the restart under nyx control below.
      if [ "${HOSTING_MODE:-auto}" != "command" ]; then
        setup_script="$(hosting_setup_script 2>/dev/null || true)"
        if [ -n "$setup_script" ] && [ -f "$setup_script" ]; then
          if setup_out="$(run_hosting_setup_script 2>&1)"; then
            out="$out
$setup_out"
          else
            # The old CLI or unit may still work when the refresh cannot write
            # system files (for example a non-root agent without sudo).
            out="$out
hosting setup script failed:
$(printf '%s' "$setup_out" | tail -c 2500)"
          fi
        fi
      fi
      rm -f "$NYX_STOP_FILE"
      if is_service_mode; then
        if ! svc_out="$(restart_worker 2>&1)"; then
          printf '%s\nservice restart failed:\n%s' "$(printf '%s' "$out" | tail -c 3500)" "$(printf '%s' "$svc_out" | tail -c 1500)"
          return 1
        fi
        out="$out
${svc_out:-service restarted}"
      else
        stop_app
        start_app
        out="$out
app updated and restarted"
      fi
      printf '%s' "$(printf '%s' "$out" | tail -c 5000)" ;;
    setup_service)
      setup_script="$(hosting_setup_script 2>/dev/null || true)"
      if [ -z "$setup_script" ] || [ ! -f "$setup_script" ]; then
        printf 'no hosting setup script found in the repository'
        return 1
      fi
      if ! setup_out="$(run_hosting_setup_script 2>&1)"; then
        printf '%s' "$(printf '%s' "$setup_out" | tail -c 6000)"
        return 1
      fi
      if is_service_mode; then
        rm -f "$NYX_STOP_FILE"
        if ! svc_out="$(restart_worker 2>&1)"; then
          printf '%s\nservice restart failed:\n%s' "$(printf '%s' "$setup_out" | tail -c 4000)" "$(printf '%s' "$svc_out" | tail -c 1500)"
          return 1
        fi
        printf '%s\n%s\nservice ready' "$(printf '%s' "$setup_out" | tail -c 4000)" "$(printf '%s' "$svc_out" | tail -c 1500)"
      else
        printf '%s' "$(printf '%s' "$setup_out" | tail -c 6000)"
      fi ;;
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
      if is_service_mode; then
        svc_logs="$(service_log_lines 120 2>/dev/null || true)"
        if [ -n "$svc_logs" ]; then printf '%s' "$svc_logs"; else printf 'no service log yet'; fi
      elif [ -f "$NYX_APP_LOG" ]; then tail -n 120 "$NYX_APP_LOG"; else printf 'no app log yet'; fi ;;
    tunnel)
      stop_pidfile "$NYX_TUNNEL_PID"
      rm -f "$NYX_TUNNEL_TOKEN_FILE"
      printf 'tunnel restart queued' ;;
    env)
      write_env_file || true
      rm -f "$NYX_STOP_FILE"
      if is_service_mode; then
        svc_out="$(restart_worker 2>&1)" || { printf '%s' "${svc_out:-service restart failed}"; return 1; }
        printf '%s' "${svc_out:-environment updated and service restarted}"
      else
        stop_app
        start_app
        printf 'environment updated and app restarted'
      fi ;;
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
  CONFIG_PRESENT=0
  if load_cached_remote_state; then
    RUN="$(b64d "${RUN_B64:-}" 2>/dev/null || true)"
    INSTALL="$(b64d "${INSTALL_B64:-}" 2>/dev/null || true)"
    TUNNEL="$(b64d "${TUNNEL_B64:-}" 2>/dev/null || true)"
    HOSTNAMES="$(b64d "${HOSTNAMES_B64:-}" 2>/dev/null || true)"
    PORT="${PORT:-0}"
    BRANCH="${BRANCH:-$NYX_BRANCH}"
    decode_service_vars
  fi
  note "agent started for $NYX_REPO (host $NYX_HOST_ID)"
  while true; do
    app_state="stopped"
    if is_service_mode; then
      service_active && app_state="running"
    else
      app_running && app_state="running"
    fi
    tun_state="off"; tunnel_running && tun_state="connected"
    reply="$(NYX_API_TIMEOUT="${NYX_POLL_TIMEOUT:-8}" api GET "/api/cli/state?port=${PORT:-0}&app=$app_state&tunnel=$tun_state&version=$VERSION" 2>/dev/null)" || reply=""
    # Split the assignment lines from the repeatable ENV_ENTRY / COMMAND lines.
    STATE_OK=0
    online=0
    cmds=""
    assigns=""
    : > "$NYX_HOME/state.env.tmp"
    if [ -n "$reply" ]; then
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
          STATE_OK=1)
            STATE_OK=1 ;;
          *=*)
            assigns="$assigns$line
" ;;
        esac
      done <<EOF
$reply
EOF
    fi
    if [ "$STATE_OK" = "1" ]; then
      online=1
      [ -n "$assigns" ] && eval "$assigns"
      save_cached_remote_state "$assigns" || true
      if [ "${CONFIG_PRESENT:-0}" != "1" ]; then
        # The site has no saved config for this host. Keep the local env and
        # tunnel running until the config is restored.
        rm -f "$NYX_HOME/state.env.tmp"
        if [ "$(cat "$NYX_HOME/config-missing" 2>/dev/null || true)" != "1" ]; then
          note "server has no saved config for this host; keeping the local environment and tunnel"
          printf '1' > "$NYX_HOME/config-missing"
        fi
      else
        rm -f "$NYX_HOME/config-missing"
        RUN="$(b64d "${RUN_B64:-}" 2>/dev/null || true)"
        INSTALL="$(b64d "${INSTALL_B64:-}" 2>/dev/null || true)"
        TUNNEL="$(b64d "${TUNNEL_B64:-}" 2>/dev/null || true)"
        HOSTNAMES="$(b64d "${HOSTNAMES_B64:-}" 2>/dev/null || true)"
        PORT="${PORT:-0}"
        BRANCH="${BRANCH:-$NYX_BRANCH}"
        decode_service_vars

        # Environment file: update it when the site's values changed.
        if ! cmp -s "$NYX_HOME/state.env.tmp" "$NYX_HOME/state.env" 2>/dev/null; then
          mv "$NYX_HOME/state.env.tmp" "$NYX_HOME/state.env"
          chmod 600 "$NYX_HOME/state.env" 2>/dev/null || true
          if write_env_file; then
            note "environment variables changed; restarting the worker"
            if [ ! -f "$NYX_STOP_FILE" ]; then
              if is_service_mode; then
                restart_worker >/dev/null 2>&1 || note "service restart failed; check 'nyx logs'"
              else
                stop_app
                start_app
              fi
            fi
          fi
        else
          rm -f "$NYX_HOME/state.env.tmp"
        fi
      fi
    else
      # Offline, cut-off or malformed reply: keep the cached state and env.
      rm -f "$NYX_HOME/state.env.tmp"
    fi

    if [ "${CONFIG_PRESENT:-0}" = "1" ]; then
      # Keep the tunnel running from the cached state while the site is down.
      ensure_tunnel
    fi

    # Supervise the worker unless a `stop` command asked us to leave it down.
    if [ ! -f "$NYX_STOP_FILE" ]; then
      if is_service_mode; then
        if ! service_active; then
          now="$(date +%s)"
          last="$(cat "$NYX_HOME/service-start" 2>/dev/null || echo 0)"
          case "$last" in ''|*[!0-9]*) last=0 ;; esac
          if [ $((now - last)) -ge 30 ]; then
            printf '%s' "$now" > "$NYX_HOME/service-start"
            start_worker >/dev/null 2>&1 || note "service start failed; check 'nyx logs'"
          fi
        fi
      elif [ -n "$RUN" ] && ! app_running; then
        start_app
      fi
    fi

    # Run queued remote commands only after a complete reply.
    if [ "$online" = "1" ] && [ -n "$cmds" ]; then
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

    # Upload new worker log lines only when the site is reachable; keep the
    # unsent lines queued locally so nothing is lost during downtime.
    if [ "$online" = "1" ]; then
      if is_service_mode; then
        log_snapshot="$(service_log_lines 80 2>/dev/null || true)"
        if [ -n "$log_snapshot" ]; then
          log_hash="$(printf '%s' "$log_snapshot" | cksum | cut -d' ' -f1-2 | tr ' ' '-')"
          if [ "$log_hash" != "$(cat "$NYX_HOME/loghash" 2>/dev/null || true)" ]; then
            if printf '%s\n' "$log_snapshot" | api POST '/api/cli/logs' -H 'content-type: text/plain' --data-binary @- >/dev/null 2>&1; then
              printf '%s' "$log_hash" > "$NYX_HOME/loghash"
            fi
          fi
        fi
      elif [ -f "$NYX_APP_LOG" ]; then
        lines="$(wc -l < "$NYX_APP_LOG" | tr -d ' ')"
        if [ "$lines" != "$(cat "$NYX_LOGLINES" 2>/dev/null || echo 0)" ]; then
          if tail -n 80 "$NYX_APP_LOG" | api POST '/api/cli/logs' -H 'content-type: text/plain' --data-binary @- >/dev/null 2>&1; then
            printf '%s' "$lines" > "$NYX_LOGLINES"
          fi
        fi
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
    env) cmd_env "$@" ;;
    update) cmd_update ;;
    cli) cmd_cli "$@" ;;
    uninstall) cmd_uninstall ;;
    restart) cmd_restart ;;
    status) cmd_status ;;
    logs) cmd_logs "$@" ;;
    version|--version|-v) note "$VERSION" ;;
    help|--help|-h) usage ;;
    *) usage; exit 1 ;;
  esac
}

main "$@"

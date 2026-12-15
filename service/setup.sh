#!/usr/bin/env bash
# Register the Nyxen site and API with the service manager on this machine and
# put the `nyxen` command on PATH.
#
#   service/setup.sh               install, build, enable at boot, and start
#   service/setup.sh --no-start    install and enable, but do not start
#   service/setup.sh --no-build    install without rebuilding dist/ and dist-server/
#   service/setup.sh --dry-run     print what would be written, change nothing
#   service/setup.sh --uninstall   stop and remove the unit and the command
#
# Works with systemd, as a system unit when it can use root/sudo, otherwise as
# a --user unit under ~/.config/systemd/user (force it with --user). Without
# systemd, `nyxen start` runs the host in the background with a pidfile and a
# log instead.
#
# Safe to re-run. After pulling changes, use service/update.sh instead so a
# running service is restarted with the new definition.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=service/lib.sh
. "$SCRIPT_DIR/lib.sh"

usage() {
    cat <<'EOF'
Usage: service/setup.sh [options]

Installs the Nyxen service definition and the `nyxen` command.

  --no-start    install and enable at boot, but do not start it now
  --no-build    do not run npm ci / npm run build / npm run build:server
  --dry-run     show the rendered files without installing anything
  --uninstall   stop Nyxen and remove the unit and the nyxen command
  --user        use a systemd --user unit even when root/sudo is available
  -h, --help    show this help

Environment:
  NYXEN_SERVICE_USER   account a systemd system unit should run as
  NYXEN_SERVICE_GROUP  group for that unit (defaults to the user's group)
EOF
}

# Remove everything setup.sh installed, leaving the repository and its data.
nyxen_uninstall() {
    say "Removing the Nyxen service"

    if [ -x "$NYXEN_BIN_DIR/nyxen" ]; then
        "$NYXEN_BIN_DIR/nyxen" service stop >/dev/null 2>&1 || true
        "$NYXEN_BIN_DIR/nyxen" service disable >/dev/null 2>&1 || true
    fi

    case "$NYXEN_MODE" in
        systemd)
            nyxen_systemd stop "$NYXEN_UNIT_NAME" 2>/dev/null || true
            nyxen_systemd disable "$NYXEN_UNIT_NAME" 2>/dev/null || true
            nyxen_remove "$NYXEN_UNIT_PATH" || warn "could not remove $NYXEN_UNIT_PATH"
            nyxen_systemd daemon-reload 2>/dev/null || true
            ;;
        process)
            if [ -f "$NYXEN_STATE_DIR/nyxen.pid" ]; then
                kill "$(cat "$NYXEN_STATE_DIR/nyxen.pid")" 2>/dev/null || true
                rm -f "$NYXEN_STATE_DIR/nyxen.pid"
            fi
            ;;
    esac

    nyxen_remove "$NYXEN_BIN_DIR/nyxen" || warn "could not remove $NYXEN_BIN_DIR/nyxen"

    note "Removed the unit and the nyxen command; the repository, its builds and its data are untouched."
    if [ -d "$NYXEN_STATE_DIR" ]; then
        note "Old logs are still in $NYXEN_STATE_DIR"
    fi
}

# The stream studio's server-side broadcast runs in chrome-headless-shell, a
# small headless Chromium from the Chrome for Testing project. It starts only
# while a stream is live, and it needs the usual Chromium shared libraries.
NYXEN_BROADCAST_DIR="/usr/local/lib/chrome-headless-shell"

nyxen_install_broadcast_browser() {
    local binary="$NYXEN_BROADCAST_DIR/chrome-headless-shell"
    if [ -x "$binary" ]; then
        note "chrome-headless-shell is already installed"
        return 0
    fi
    say "Installing chrome-headless-shell for the stream studio"
    if [ "${NYXEN_DRY_RUN:-0}" = "1" ]; then
        note "would download chrome-headless-shell (linux64) into $NYXEN_BROADCAST_DIR"
        return 0
    fi
    if have apt-get; then
        local libs="ca-certificates libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libgbm1 libasound2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libx11-6 libxcb1 libglib2.0-0"
        nyxen_sudo apt-get update -qq || warn "apt-get update failed; trying the install anyway"
        # shellcheck disable=SC2086
        nyxen_sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $libs \
            >/dev/null 2>&1 \
            || warn "some browser libraries may be missing; check the broadcast error in the studio"
    fi
    local url tmp
    url="$(curl -fsSL https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json 2>/dev/null \
        | "$NYXEN_NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);const d=j.channels.Stable.downloads["chrome-headless-shell"].find(x=>x.platform==="linux64");if(d)process.stdout.write(d.url)}catch{}})' \
        2>/dev/null || true)"
    if [ -z "$url" ]; then
        warn "could not find chrome-headless-shell to download; the studio's Go live needs it"
        return 0
    fi
    tmp="$(mktemp -d)"
    if curl -fsSL "$url" -o "$tmp/shell.zip" \
        && python3 -c 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' "$tmp/shell.zip" "$tmp"; then
        nyxen_sudo rm -rf "$NYXEN_BROADCAST_DIR"
        nyxen_sudo mkdir -p "$NYXEN_BROADCAST_DIR"
        nyxen_sudo cp -R "$tmp/chrome-headless-shell-linux64/." "$NYXEN_BROADCAST_DIR/"
        nyxen_sudo chmod 755 "$NYXEN_BROADCAST_DIR/chrome-headless-shell"
        note "Installed $binary"
    else
        warn "chrome-headless-shell download failed; the studio's Go live needs it"
    fi
    rm -rf "$tmp"
}

start_service=1
do_build=1
uninstall=0

while [ $# -gt 0 ]; do
    case "$1" in
        -h|--help) usage; exit 0 ;;
        --no-start) start_service=0 ;;
        --no-build) do_build=0 ;;
        --dry-run) NYXEN_DRY_RUN=1 ;;
        --uninstall) uninstall=1 ;;
        --user) NYXEN_FORCE_USER_UNIT=1 ;;
        *) die "unknown option: $1 (try --help)" ;;
    esac
    shift
done

say "Nyxen service setup"
nyxen_gather
nyxen_report

if [ "$uninstall" -eq 1 ]; then
    nyxen_uninstall
    exit 0
fi

if [ "${NYXEN_DRY_RUN:-0}" != "1" ]; then
    if [ ! -f "$NYXEN_ENV_FILE" ]; then
        install -m 0600 "$REPO_ROOT/server/.env.example" "$NYXEN_ENV_FILE" 2>/dev/null \
            || cp "$REPO_ROOT/server/.env.example" "$NYXEN_ENV_FILE"
        warn "$NYXEN_ENV_FILE created from server/.env.example — add your API credentials before going live (nyxen edit-env)"
    fi
    if [ -d "$NYXEN_DATA_DIR" ] || nyxen_sudo mkdir -p "$NYXEN_DATA_DIR" 2>/dev/null; then
        if [ -n "${NYXEN_OWNER:-}" ]; then
            nyxen_sudo chown -R "$NYXEN_OWNER:${NYXEN_GROUP:-$NYXEN_OWNER}" "$NYXEN_DATA_DIR" 2>/dev/null || true
        fi
    else
        warn "could not create $NYXEN_DATA_DIR; set DATA_DIR in $NYXEN_ENV_FILE to a writable path"
    fi
fi

if [ "$do_build" -eq 1 ] && [ "${NYXEN_DRY_RUN:-0}" != "1" ]; then
    nyxen_build
fi

nyxen_install_broadcast_browser
nyxen_install_unit
nyxen_install_cli
nyxen_reload

if [ "${NYXEN_DRY_RUN:-0}" = "1" ]; then
    say "dry-run: no changes were made"
    exit 0
fi

if ! "$NYXEN_BIN_DIR/nyxen" service enable; then
    warn "could not enable Nyxen at boot; you can still use 'nyxen service start'"
fi

if [ "$start_service" -eq 1 ]; then
    if ! "$NYXEN_BIN_DIR/nyxen" service start; then
        warn "Nyxen did not start; check 'nyxen service logs' and $NYXEN_ENV_FILE"
    elif [ "$NYXEN_MODE" = "systemd" ]; then
        # systemd reports success as soon as it forks, so a host that exits
        # immediately (port taken, wrong account, missing dist/) would
        # otherwise look like a finished install.
        sleep 2
        if ! "$NYXEN_BIN_DIR/nyxen" service status >/dev/null 2>&1; then
            warn "Nyxen stopped right after starting; check 'nyxen service logs'"
        else
            port="$(grep -E '^PORT=' "$NYXEN_ENV_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2 | tr -d '[:space:]')"
            note "Checking http://127.0.0.1:${port:-8787}/health"
            if have curl && curl -fsS "http://127.0.0.1:${port:-8787}/health" >/dev/null 2>&1; then
                note "Host answers on port ${port:-8787}"
            else
                warn "the host did not answer on port ${port:-8787}; check 'nyxen service logs'"
            fi
        fi
    fi
fi

say "Done"
note "Run the host in the foreground with: nyxen start"
note "Control the service with: nyxen service start|stop|restart|status|logs"
note "Point a Cloudflare tunnel at it with: nyxen tunnel setup"
note "Re-run service/update.sh after pulling changes to refresh the unit and command."

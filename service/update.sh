#!/usr/bin/env bash
# Refresh an existing Nyxen install: pull the latest code, rebuild the site and
# API bundles, re-render the service definition and the `nyxen` command from
# this repository, reload the service manager, and restart Nyxen if it was
# running.
#
#   service/update.sh                pull, build, refresh and restart when it was running
#   service/update.sh --no-pull      skip git pull (already on the new commit)
#   service/update.sh --no-build     only refresh the unit and command
#   service/update.sh --no-restart   refresh without restarting
#   service/update.sh --dry-run      show the rendered files, change nothing
#
# For first-time setup run service/setup.sh.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=service/lib.sh
. "$SCRIPT_DIR/lib.sh"

usage() {
    cat <<'EOF'
Usage: service/update.sh [options]

Pulls, rebuilds and rewrites the installed service definition and `nyxen`
command from this repository, then restarts Nyxen if it was running.

  --no-pull     skip git pull
  --no-build    skip npm build / build:server
  --no-restart  update the files without restarting the service
  --dry-run     show the rendered files without installing anything
  --user        use a systemd --user unit even when root/sudo is available
  -h, --help    show this help
EOF
}

restart_service=1
do_pull=1
do_build=1

while [ $# -gt 0 ]; do
    case "$1" in
        -h|--help) usage; exit 0 ;;
        --no-pull) do_pull=0 ;;
        --no-build) do_build=0 ;;
        --no-restart) restart_service=0 ;;
        --dry-run) NYXEN_DRY_RUN=1 ;;
        --user) NYXEN_FORCE_USER_UNIT=1 ;;
        *) die "unknown option: $1 (try --help)" ;;
    esac
    shift
done

say "Nyxen service update"
nyxen_gather

# Keep the command where the previous install put it instead of moving it.
installed="$(command -v nyxen 2>/dev/null || true)"
if [ -n "$installed" ] && [ "$installed" != "$CLI_TEMPLATE" ]; then
    NYXEN_BIN_DIR="$(cd "$(dirname "$installed")" && pwd)"
fi

if [ "${NYXEN_DRY_RUN:-0}" != "1" ] && [ ! -x "$NYXEN_BIN_DIR/nyxen" ]; then
    die "no installed nyxen command found; run service/setup.sh first"
fi

nyxen_report

was_running=0
was_failed=0
if nyxen_service_running; then
    was_running=1
elif nyxen_service_failed; then
    was_failed=1
fi

if [ "$do_pull" -eq 1 ] && [ "${NYXEN_DRY_RUN:-0}" != "1" ]; then
    if [ -d "$NYXEN_WORKDIR/.git" ] && have git; then
        say "Pulling the latest code"
        ( cd "$NYXEN_WORKDIR" && git pull --ff-only ) || warn "git pull failed; continuing with the current checkout"
    fi
fi

if [ "$do_build" -eq 1 ] && [ "${NYXEN_DRY_RUN:-0}" != "1" ]; then
    if [ -f "$NYXEN_WORKDIR/package-lock.json" ]; then
        ( cd "$NYXEN_WORKDIR" && npm ci ) || die "npm ci failed"
    fi
    nyxen_build
fi

# Leftover from the Vercel-style layout; the server no longer reads it.
if [ -d "$NYXEN_WORKDIR/dist-api" ] && [ "${NYXEN_DRY_RUN:-0}" != "1" ]; then
    say "Removing the unused dist-api/ bundle"
    nyxen_remove "$NYXEN_WORKDIR/dist-api" || warn "could not remove $NYXEN_WORKDIR/dist-api"
fi

nyxen_install_broadcast_browser
nyxen_install_unit
nyxen_install_cli
nyxen_reload

if [ "${NYXEN_DRY_RUN:-0}" = "1" ]; then
    say "dry-run: no changes were made"
    exit 0
fi

if [ "$was_running" -eq 1 ] && [ "$restart_service" -eq 1 ]; then
    if "$NYXEN_BIN_DIR/nyxen" service restart; then
        note "Restarted Nyxen with the new definition and build."
    else
        warn "restart failed; check 'nyxen service logs'"
    fi
elif [ "$was_failed" -eq 1 ] && [ "$restart_service" -eq 1 ]; then
    # Failed, not stopped by hand: bring it back on the new build.
    say "Starting the service, which had failed"
    if "$NYXEN_BIN_DIR/nyxen" service start; then
        note "Started Nyxen with the new definition and build."
    else
        warn "start failed; check 'nyxen service logs'"
    fi
else
    note "Nyxen was not running, so it was not restarted."
fi

say "Done"
note "Control the service with: nyxen service start|stop|restart|status|logs"

#!/usr/bin/env bash
# Refresh an existing Nyxen install: pull the latest code, rebuild the site and
# API bundles, re-render the service definition and the `nyxen` command from
# this repository, reload the service manager, migrate local data to MongoDB on
# the first update, and restart Nyxen if it was running.
#
#   service/update.sh                pull, build, refresh, migrate and restart
#   service/update.sh --no-pull      skip git pull (already on the new commit)
#   service/update.sh --no-build     only refresh the unit and command
#   service/update.sh --no-restart   refresh and migrate without restarting
#   service/update.sh --dry-run      show the rendered files, change nothing
#
# The first run after the MongoDB update asks for MONGODB_URI in an interactive
# terminal, saves it in .env, and copies the old local JSON data into MongoDB.
# For first-time setup run service/setup.sh.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=service/lib.sh
. "$SCRIPT_DIR/lib.sh"

usage() {
    cat <<'EOF'
Usage: service/update.sh [options]

Pulls, rebuilds and rewrites the installed service definition and `nyxen`
command from this repository, migrates existing local data to MongoDB once,
then restarts Nyxen if it was running.

On the first update it asks for your MongoDB connection string, saves it as
MONGODB_URI in .env, and copies the existing local data into that database.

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

# Escape a value so it works in a double-quoted .env line for both bash (sourced
# by `nyxen start`) and systemd EnvironmentFile.
env_quote() {
    printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\$/\\$/g' -e 's/`/\\`/g'
}

# MONGODB_URI from .env, without a surrounding pair of quotes.
mongo_env_value() {
    local value=""
    [ -f "$NYXEN_ENV_FILE" ] || return 0
    value="$(sed -n 's/^[[:space:]]*MONGODB_URI[[:space:]]*=[[:space:]]*//p' "$NYXEN_ENV_FILE" | tail -n 1)"
    value="$(printf '%s' "$value" | tr -d '\r')"
    case "$value" in
        \"*\") value="${value#\"}"; value="${value%\"}" ;;
        \'*\') value="${value#\'}"; value="${value%\'}" ;;
    esac
    printf '%s' "$value"
}

write_mongo_uri() {
    local uri="$1" line tmp replaced=0 existing
    line="MONGODB_URI=\"$(env_quote "$uri")\""
    tmp="$(mktemp)"
    if [ -f "$NYXEN_ENV_FILE" ]; then
        while IFS= read -r existing || [ -n "$existing" ]; do
            if [[ "$existing" =~ ^[[:space:]]*MONGODB_URI[[:space:]]*= ]] && [ "$replaced" -eq 0 ]; then
                printf '%s\n' "$line"
                replaced=1
            else
                printf '%s\n' "$existing"
            fi
        done <"$NYXEN_ENV_FILE" >"$tmp"
    fi
    if [ "$replaced" -eq 0 ]; then
        if [ -s "$tmp" ]; then
            printf '\n' >>"$tmp"
        fi
        printf '# MongoDB connection string for all persistent Nyxen data.\n%s\n' "$line" >>"$tmp"
    fi
    cat "$tmp" >"$NYXEN_ENV_FILE"
    rm -f "$tmp"
    chmod 600 "$NYXEN_ENV_FILE" 2>/dev/null || true
}

# Ask once for the MongoDB connection string and save it in .env.
nyxen_ensure_mongodb() {
    local current uri
    if [ ! -f "$NYXEN_ENV_FILE" ]; then
        if [ -f "$NYXEN_WORKDIR/server/.env.example" ]; then
            install -m 0600 "$NYXEN_WORKDIR/server/.env.example" "$NYXEN_ENV_FILE" 2>/dev/null \
                || cp "$NYXEN_WORKDIR/server/.env.example" "$NYXEN_ENV_FILE"
            chmod 600 "$NYXEN_ENV_FILE" 2>/dev/null || true
        else
            : >"$NYXEN_ENV_FILE"
            chmod 600 "$NYXEN_ENV_FILE" 2>/dev/null || true
        fi
    fi

    current="$(mongo_env_value)"
    [ -n "$current" ] && return 0

    if [ ! -t 0 ]; then
        die "MONGODB_URI is not set in $NYXEN_ENV_FILE. Run 'nyxen update' in an interactive terminal so it can ask for your MongoDB connection string."
    fi

    cat >&2 <<'EOF'

Nyxen now stores all persistent data in MongoDB (settings, invoices, mail,
git access, stream state, sessions and the API response cache).

Create a free MongoDB Atlas cluster or use your own MongoDB server, copy its
connection string, and paste it below. It is saved in .env and the old local
data is copied into that database once.

Example: mongodb+srv://user:password@cluster0.example.net/nyxen?retryWrites=true&w=majority
EOF
    printf 'MongoDB connection string: ' >&2
    IFS= read -rs uri || true
    printf '\n' >&2

    uri="$(printf '%s' "$uri" | tr -d '\r\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
    [ -n "$uri" ] || die "no MongoDB connection string entered; nothing was changed"
    case "$uri" in
        mongodb://*|mongodb+srv://*) ;;
        *) die "the connection string must start with mongodb:// or mongodb+srv://" ;;
    esac
    case "$uri" in
        *[[:space:]]*) die "the connection string contains whitespace; copy it again" ;;
    esac
    write_mongo_uri "$uri"
    say "Saved MONGODB_URI to $NYXEN_ENV_FILE"
}

# Copy old local JSON data into MongoDB once. The script records a marker in
# the database, so later updates only check the connection and skip the copy.
nyxen_run_migration() {
    [ -f "$NYXEN_WORKDIR/dist-server/migrate.mjs" ] || {
        warn "dist-server/migrate.mjs is missing; build the server first (run the update without --no-build)"
        return 1
    }
    say "Migrating local data to MongoDB"
    (
        set -a
        # shellcheck disable=SC1090
        . "$NYXEN_ENV_FILE"
        set +a
        cd "$NYXEN_WORKDIR" || exit 1
        "$NYXEN_NODE" dist-server/migrate.mjs "${DATA_DIR:-$NYXEN_DATA_DIR}"
    )
}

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

nyxen_ensure_mongodb

# Stop the old process before copying data so it cannot write to a local file
# after that file was migrated. A --no-restart update leaves it running.
stopped_for_migration=0
if [ "$restart_service" -eq 1 ] && { [ "$was_running" -eq 1 ] || [ "$was_failed" -eq 1 ]; }; then
    say "Stopping Nyxen before the database migration"
    if "$NYXEN_BIN_DIR/nyxen" service stop; then
        stopped_for_migration=1
    else
        warn "could not stop Nyxen; migrating while it is still running"
    fi
fi

if nyxen_run_migration; then
    note "All persistent data is now stored in MongoDB. Old local files were kept as a backup."
else
    if [ "$stopped_for_migration" -eq 1 ]; then
        die "the MongoDB migration failed; Nyxen is stopped. Fix the connection string in $NYXEN_ENV_FILE and run 'nyxen update' again."
    fi
    die "the MongoDB migration failed; Nyxen was not updated. Fix the connection string in $NYXEN_ENV_FILE and run 'nyxen update' again."
fi

if { [ "$was_running" -eq 1 ] || [ "$was_failed" -eq 1 ]; } && [ "$restart_service" -eq 1 ]; then
    if [ "$stopped_for_migration" -eq 1 ]; then
        if "$NYXEN_BIN_DIR/nyxen" service start; then
            note "Restarted Nyxen with the new definition and build."
        else
            warn "start failed; check 'nyxen service logs'"
        fi
    elif [ "$was_failed" -eq 1 ]; then
        # Failed, not stopped by hand: bring it back on the new build.
        say "Starting the service, which had failed"
        if "$NYXEN_BIN_DIR/nyxen" service start; then
            note "Started Nyxen with the new definition and build."
        else
            warn "start failed; check 'nyxen service logs'"
        fi
    else
        note "Nyxen was not restarted."
    fi
else
    note "Nyxen was not running, so it was not restarted."
fi

say "Done"
note "Control the service with: nyxen service start|stop|restart|status|logs"

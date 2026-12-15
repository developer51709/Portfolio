#!/usr/bin/env bash
# Shared helpers for service/setup.sh and service/update.sh.
#
# Sourced, never executed on its own. It works out where the repository is,
# which Node should run the host, and how this machine supervises it, then
# renders service/nyxen.service and service/cli/bin/nyxen with those values.
# The templates in the repository stay the only place those definitions live.

SERVICE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SERVICE_DIR/.." && pwd)"
UNIT_FILENAME="nyxen.service"
CLI_TEMPLATE="$SERVICE_DIR/cli/bin/nyxen"
# Runtime entry the unit and the CLI start, and the source it is built from.
# gather() checks the source, so a fresh checkout that has never been built can
# still run setup/update (which build it) instead of dying on a missing artifact.
HOST_ENTRY="dist-server/server.mjs"
SERVER_SOURCE="server/index.ts"

if [ -t 2 ] && [ -z "${NO_COLOR:-}" ]; then
    C_BOLD=$'\033[1m'
    C_DIM=$'\033[2m'
    C_WARN=$'\033[33m'
    C_ERR=$'\033[31m'
    C_OFF=$'\033[0m'
else
    C_BOLD=""
    C_DIM=""
    C_WARN=""
    C_ERR=""
    C_OFF=""
fi

say() { printf '%s==>%s %s\n' "$C_BOLD" "$C_OFF" "$*"; }
note() { printf '    %s\n' "$*"; }
warn() { printf '%swarn:%s %s\n' "$C_WARN" "$C_OFF" "$*" >&2; }
die() { printf '%serror:%s %s\n' "$C_ERR" "$C_OFF" "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

# Run a command as root, using sudo when it is available.
nyxen_sudo() {
    if [ "$(id -u)" -eq 0 ]; then
        "$@"
    elif have sudo; then
        sudo "$@"
    else
        return 1
    fi
}

nyxen_detect_mode() {
    if [ -d /run/systemd/system ] && have systemctl; then
        printf 'systemd\n'
    else
        printf 'process\n'
    fi
}

# The account the unit should run as. sudo drops to the invoking user rather
# than leaving the site on root.
nyxen_detect_owner() {
    if [ -n "${NYXEN_SERVICE_USER:-}" ]; then
        printf '%s\n' "$NYXEN_SERVICE_USER"
    elif [ -n "${SUDO_USER:-}" ] && [ "$(id -u)" -eq 0 ] && id -u "$SUDO_USER" >/dev/null 2>&1; then
        printf '%s\n' "$SUDO_USER"
    else
        id -un
    fi
}

nyxen_detect_node() {
    local candidate
    for candidate in \
        "$REPO_ROOT/.node/bin/node" \
        "/usr/local/bin/node" \
        "/usr/bin/node"; do
        if [ -x "$candidate" ]; then
            printf '%s\n' "$candidate"
            return 0
        fi
    done
    if have node; then
        command -v node
        return 0
    fi
    return 1
}

# Fill in every value the entry points and the CLI template need.
nyxen_gather() {
    NYXEN_WORKDIR="$REPO_ROOT"
    NYXEN_UNIT_NAME="$UNIT_FILENAME"
    NYXEN_UNIT_PATH=""
    NYXEN_WANTED_BY="multi-user.target"
    NYXEN_SCOPE=""
    NYXEN_OWNER=""
    NYXEN_GROUP=""

    [ -f "$NYXEN_WORKDIR/$SERVER_SOURCE" ] \
        || die "$NYXEN_WORKDIR/$SERVER_SOURCE not found; run this script from the Nyxen repository"

    NYXEN_MODE="$(nyxen_detect_mode)"
    NYXEN_NODE="$(nyxen_detect_node)" || die "no node binary found; install Node.js 20 or later"

    case "$NYXEN_MODE" in
        systemd)
            if [ "${NYXEN_FORCE_USER_UNIT:-0}" = "1" ]; then
                NYXEN_SCOPE="user"
            elif [ "$(id -u)" -eq 0 ] || have sudo; then
                NYXEN_SCOPE="system"
            else
                NYXEN_SCOPE="user"
            fi
            if [ "$NYXEN_SCOPE" = "system" ]; then
                NYXEN_UNIT_PATH="/etc/systemd/system/$UNIT_FILENAME"
                NYXEN_OWNER="$(nyxen_detect_owner)"
                NYXEN_GROUP="${NYXEN_SERVICE_GROUP:-$(id -gn "$NYXEN_OWNER" 2>/dev/null || id -gn)}"
            else
                NYXEN_UNIT_PATH="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$UNIT_FILENAME"
                NYXEN_WANTED_BY="default.target"
            fi
            ;;
    esac

    if [ -d /usr/local/bin ] && [ -w /usr/local/bin ]; then
        NYXEN_BIN_DIR="/usr/local/bin"
    elif [ "$NYXEN_SCOPE" != "user" ] && [ -d /usr/local/bin ] && have sudo; then
        NYXEN_BIN_DIR="/usr/local/bin"
    else
        NYXEN_BIN_DIR="${XDG_BIN_HOME:-$HOME/.local/bin}"
    fi

    NYXEN_ENV_FILE="$NYXEN_WORKDIR/.env"
    NYXEN_STATE_DIR="${NYXEN_STATE_DIR_OVERRIDE:-${XDG_STATE_HOME:-$HOME/.local/state}/nyxen}"
    NYXEN_DATA_DIR="/var/lib/nyxen"
}

nyxen_report() {
    note "Repository: $NYXEN_WORKDIR"
    note "Node:       $NYXEN_NODE ($("$NYXEN_NODE" --version 2>/dev/null || echo 'version unknown'))"
    case "$NYXEN_MODE" in
        systemd) note "Manager:    systemd ($NYXEN_SCOPE unit at $NYXEN_UNIT_PATH)" ;;
        process) note "Manager:    none found, nyxen runs the host as a background process" ;;
    esac
    note "Command:    $NYXEN_BIN_DIR/nyxen"
    note "Env file:   $NYXEN_ENV_FILE"
}

_nyxen_escape() {
    printf '%s' "$1" | sed 's/[\\&|]/\\&/g'
}

# Render a template from this directory into a real file.
nyxen_render() {
    local template="$1" output="$2"
    sed \
        -e "s|@NYXEN_MODE@|$(_nyxen_escape "${NYXEN_MODE:-}")|g" \
        -e "s|@NYXEN_SCOPE@|$(_nyxen_escape "${NYXEN_SCOPE:-}")|g" \
        -e "s|@NYXEN_UNIT_NAME@|$(_nyxen_escape "${NYXEN_UNIT_NAME:-}")|g" \
        -e "s|@NYXEN_UNIT_PATH@|$(_nyxen_escape "${NYXEN_UNIT_PATH:-}")|g" \
        -e "s|@NYXEN_WORKDIR@|$(_nyxen_escape "${NYXEN_WORKDIR:-}")|g" \
        -e "s|@NYXEN_NODE@|$(_nyxen_escape "${NYXEN_NODE:-}")|g" \
        -e "s|@NYXEN_ENV_FILE@|$(_nyxen_escape "${NYXEN_ENV_FILE:-}")|g" \
        -e "s|@NYXEN_STATE_DIR@|$(_nyxen_escape "${NYXEN_STATE_DIR:-}")|g" \
        -e "s|@NYXEN_DATA_DIR@|$(_nyxen_escape "${NYXEN_DATA_DIR:-}")|g" \
        -e "s|@NYXEN_WANTED_BY@|$(_nyxen_escape "${NYXEN_WANTED_BY:-}")|g" \
        "$template" >"$output" || die "could not render $template"
}

# Install a file, escalating through sudo only when the destination needs it.
# With NYXEN_DRY_RUN=1 the rendered content is printed instead.
nyxen_install_file() {
    local src="$1" dest="$2" perm="${3:-0644}"
    local dir
    dir="$(dirname "$dest")"

    if [ "${NYXEN_DRY_RUN:-0}" = "1" ]; then
        say "dry-run: would install $dest (mode $perm)"
        sed 's/^/    | /' "$src"
        return 0
    fi

    if [ ! -d "$dir" ]; then
        mkdir -p "$dir" 2>/dev/null || nyxen_sudo mkdir -p "$dir" || die "cannot create $dir"
    fi
    if install -m "$perm" "$src" "$dest" 2>/dev/null; then
        return 0
    fi
    nyxen_sudo install -m "$perm" "$src" "$dest" || die "cannot write $dest (run as root or install sudo)"
}

nyxen_systemd() {
    if [ "$NYXEN_SCOPE" = "user" ]; then
        systemctl --user "$@"
    else
        nyxen_sudo systemctl "$@"
    fi
}

nyxen_write_unit() {
    local tmp rendered source
    tmp="$(mktemp)"
    rendered="$tmp.rendered"
    nyxen_render "$SERVICE_DIR/nyxen.service" "$rendered"
    source="$rendered"

    # A system unit names its account; a user unit is owned by whoever starts it.
    if [ "$NYXEN_SCOPE" = "system" ]; then
        awk -v owner="$NYXEN_OWNER" -v group="$NYXEN_GROUP" '
            { print }
            $0 == "[Service]" && !done {
                printf "User=%s\nGroup=%s\n", owner, group
                done = 1
            }
        ' "$rendered" >"$tmp" || die "could not render the service unit"
        source="$tmp"
    fi

    nyxen_install_file "$source" "$NYXEN_UNIT_PATH" 0644
    rm -f "$tmp" "$rendered"
}

nyxen_install_unit() {
    case "$NYXEN_MODE" in
        systemd) nyxen_write_unit ;;
        process) note "no service manager, so there is no unit file to install" ;;
    esac
}

# Remove a file or directory, escalating through sudo only when needed.
nyxen_remove() {
    local path="$1"
    [ -e "$path" ] || return 0
    if [ -w "$(dirname "$path")" ]; then
        rm -rf "$path"
    else
        nyxen_sudo rm -rf "$path"
    fi
}

nyxen_install_cli() {
    local tmp
    tmp="$(mktemp)"
    nyxen_render "$CLI_TEMPLATE" "$tmp"
    nyxen_install_file "$tmp" "$NYXEN_BIN_DIR/nyxen" 0755
    rm -f "$tmp"

    if [ "${NYXEN_DRY_RUN:-0}" = "1" ]; then
        return 0
    fi

    case ":$PATH:" in
        *":$NYXEN_BIN_DIR:"*) ;;
        *) warn "$NYXEN_BIN_DIR is not on your PATH; add: export PATH=\"$NYXEN_BIN_DIR:\$PATH\"" ;;
    esac
}

nyxen_reload() {
    if [ "$NYXEN_MODE" = "systemd" ]; then
        if [ "${NYXEN_DRY_RUN:-0}" = "1" ]; then
            say "dry-run: would reload systemd"
            return 0
        fi
        nyxen_systemd daemon-reload || warn "systemctl daemon-reload failed"
    fi
}

nyxen_service_running() {
    case "$NYXEN_MODE" in
        systemd) nyxen_systemd is-active --quiet "$NYXEN_UNIT_NAME" ;;
        process)
            [ -f "$NYXEN_STATE_DIR/nyxen.pid" ] \
                && kill -0 "$(cat "$NYXEN_STATE_DIR/nyxen.pid" 2>/dev/null)" 2>/dev/null
            ;;
        *) return 1 ;;
    esac
}

# A failed unit was meant to be running and is not: an update should bring it
# back, unlike a service somebody stopped on purpose.
nyxen_service_failed() {
    [ "$NYXEN_MODE" = "systemd" ] || return 1
    nyxen_systemd is-failed --quiet "$NYXEN_UNIT_NAME" 2>/dev/null
}

# The stream studio's server-side broadcast runs in chrome-headless-shell, a
# small headless Chromium from the Chrome for Testing project. It starts only
# while a stream is live, and it needs the usual Chromium shared libraries.
NYXEN_BROADCAST_DIR="/usr/local/lib/chrome-headless-shell"

# Ubuntu 24.04 and Debian 13 renamed several libraries with a t64 suffix.
nyxen_broadcast_pkg() {
    local base="$1"
    if apt-cache show "${base}t64" >/dev/null 2>&1; then
        printf '%s' "${base}t64"
    else
        printf '%s' "$base"
    fi
}

nyxen_install_broadcast_libs() {
    local binary="$NYXEN_BROADCAST_DIR/chrome-headless-shell"
    have apt-get || return 0

    # Skip apt when every shared library the installed browser needs is present.
    if [ -x "$binary" ] && have ldd; then
        local deps
        if deps="$(ldd "$binary" 2>/dev/null)" && [ -n "$deps" ]; then
            case "$deps" in
                *"not found"*) ;;
                *) return 0 ;;
            esac
        fi
    fi

    if [ "${NYXEN_DRY_RUN:-0}" = "1" ]; then
        note "would install chrome-headless-shell shared libraries"
        return 0
    fi

    say "Installing libraries for chrome-headless-shell"
    nyxen_sudo apt-get update -qq || warn "apt-get update failed; trying the install anyway"

    local bases="ca-certificates libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libgbm1 libasound2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libx11-6 libx11-xcb1 libxcb1 libxext6 libglib2.0-0 libdbus-1-3 libdrm2 libexpat1 libxshmfence1"
    local packages=() pkg
    for pkg in $bases; do
        packages+=("$(nyxen_broadcast_pkg "$pkg")")
    done

    if ! nyxen_sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${packages[@]}" \
        >/dev/null 2>&1; then
        # One unavailable package must not block the others (for example libgbm1).
        local failed=0
        for pkg in "${packages[@]}"; do
            nyxen_sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$pkg" \
                >/dev/null 2>&1 || failed=1
        done
        if [ "$failed" -ne 0 ]; then
            warn "some browser libraries may be missing; check the broadcast error in the studio"
        fi
    fi
}

nyxen_install_broadcast_browser() {
    local binary="$NYXEN_BROADCAST_DIR/chrome-headless-shell"
    nyxen_install_broadcast_libs
    if [ -x "$binary" ]; then
        note "chrome-headless-shell is already installed"
        return 0
    fi
    say "Installing chrome-headless-shell for the stream studio"
    if [ "${NYXEN_DRY_RUN:-0}" = "1" ]; then
        note "would download chrome-headless-shell (linux64) into $NYXEN_BROADCAST_DIR"
        return 0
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

# Build the site and the bundled server that serves it.
nyxen_build() {
    [ -d "$NYXEN_WORKDIR/node_modules" ] || {
        say "Installing dependencies"
        ( cd "$NYXEN_WORKDIR" && npm ci ) || die "npm ci failed"
    }
    say "Building the site"
    ( cd "$NYXEN_WORKDIR" && npm run build ) || die "the site build failed"
    say "Building the server"
    ( cd "$NYXEN_WORKDIR" && npm run build:server ) || die "the server build failed"
    [ -f "$NYXEN_WORKDIR/dist/index.html" ] || die "$NYXEN_WORKDIR/dist/index.html is missing after the build"
    [ -f "$NYXEN_WORKDIR/$HOST_ENTRY" ] || die "$NYXEN_WORKDIR/$HOST_ENTRY is missing after the build"
}

#!/bin/sh
# Installs the `nyx` command for the current user.
#   curl -fsSL https://<site>/cli/install | sh
set -e
ORIGIN="__NYX_SERVER__"
BIN_DIR="${NYX_BIN_DIR:-$HOME/.local/bin}"
mkdir -p "$BIN_DIR"
echo "Downloading nyx from $ORIGIN ..."
curl -fsSL "$ORIGIN/cli/nyx" -o "$BIN_DIR/nyx"
chmod +x "$BIN_DIR/nyx"
if ! command -v nyx >/dev/null 2>&1; then
  echo "nyx is installed at $BIN_DIR/nyx"
  echo "Add it to your PATH for future shells:"
  echo "  export PATH=\"$BIN_DIR:\$PATH\""
else
  echo "nyx installed at $BIN_DIR/nyx"
fi
echo "Next: nyx setup <commission-key>"

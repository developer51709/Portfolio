#!/bin/sh
# Installs the `nyx` command for the current user.
#   curl -fsSL https://<site>/cli/install | sh
set -e
ORIGIN="__NYX_SERVER__"
if [ -n "${NYX_BIN_DIR:-}" ]; then
  BIN_DIR="$NYX_BIN_DIR"
elif [ -w /usr/local/bin ] 2>/dev/null; then
  BIN_DIR="/usr/local/bin"
else
  BIN_DIR="$HOME/.local/bin"
fi
mkdir -p "$BIN_DIR"
echo "Downloading nyx from $ORIGIN ..."
curl -fsSL "$ORIGIN/cli/nyx" -o "$BIN_DIR/nyx"
chmod +x "$BIN_DIR/nyx"

path_has_bin_dir() {
  case ":$PATH:" in
    *":$BIN_DIR:"*) return 0 ;;
  esac
  return 1
}

added_files=""
add_path_block() {
  rc="$1"
  if grep -Fq "# nyx: add to PATH" "$rc" 2>/dev/null && grep -Fq "$BIN_DIR" "$rc" 2>/dev/null; then
    return 0
  fi
  if grep -Fq "$BIN_DIR" "$rc" 2>/dev/null; then
    return 0
  fi
  {
    printf '\n# nyx: add to PATH\n'
    printf 'case ":$PATH:" in *":%s:"*) ;; *) export PATH="%s:$PATH" ;; esac\n' "$BIN_DIR" "$BIN_DIR"
  } >> "$rc" || return 1
  added_files="$added_files $rc"
}

if ! path_has_bin_dir; then
  touched=0
  for rc in "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.zshrc" "$HOME/.zprofile" "$HOME/.profile"; do
    [ -f "$rc" ] || continue
    if add_path_block "$rc"; then touched=1; fi
  done
  if [ "$touched" = "0" ]; then
    : > "$HOME/.profile"
    add_path_block "$HOME/.profile" || true
  fi
fi

if path_has_bin_dir; then
  echo "nyx installed at $BIN_DIR/nyx"
else
  echo "nyx is installed at $BIN_DIR/nyx"
  if [ -n "$added_files" ]; then
    echo "Added $BIN_DIR to PATH in:$added_files"
    echo "Open a new shell, or run: export PATH=\"$BIN_DIR:\$PATH\""
  else
    echo "Add it to your PATH for future shells:"
    echo "  export PATH=\"$BIN_DIR:\$PATH\""
  fi
fi
echo "Next: nyx setup <commission-key>"

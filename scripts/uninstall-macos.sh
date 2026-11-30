#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$HOME/Applications/tg-focus.app"
CLI_BIN="$HOME/.local/bin/tg-focus"

if [[ -d "$APP_DIR" ]]; then
  rm -rf "$APP_DIR"
  echo "✓ Removed app: $APP_DIR"
fi

if [[ -f "$CLI_BIN" ]]; then
  rm -f "$CLI_BIN"
  echo "✓ Removed CLI command: $CLI_BIN"
fi

echo "Uninstalled launchers (your local .env and data/ files were kept untouched)."

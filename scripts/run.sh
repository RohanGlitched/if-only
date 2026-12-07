#!/usr/bin/env bash
# Runs a TypeScript script from the WSL native mirror (~/iff-build), then copies deployments/ back.
# Usage (from WSL): bash scripts/run.sh scripts/bootstrap.ts
set -e
source ~/.nvm/nvm.sh >/dev/null
SRC="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$HOME/iff-build"
if [[ "$SRC" != "$DIR" ]]; then
  mkdir -p "$DIR"
  rsync -a --exclude target --exclude node_modules --exclude .git --exclude .anchor --exclude web --exclude android "$SRC/" "$DIR/"
fi
cd "$DIR"
[[ -d node_modules ]] || npm ci --silent
TS_NODE_TRANSPILE_ONLY=1 NODE_OPTIONS=--no-experimental-strip-types node -r ts-node/register "$@"
if [[ "$SRC" != "$DIR" ]]; then
  mkdir -p "$SRC/deployments" && cp -r "$DIR/deployments/." "$SRC/deployments/" 2>/dev/null || true
fi

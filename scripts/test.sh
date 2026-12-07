#!/usr/bin/env bash
# Runs the Bankrun tests on the WSL native filesystem (Node over /mnt is slow).
# Build first with scripts/wsl-build.sh. Usage: bash scripts/test.sh [tests/file.ts ...]
set -e
source ~/.nvm/nvm.sh >/dev/null
SRC="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$HOME/iff-build"
if [[ "$SRC" != "$DIR" ]]; then
  mkdir -p "$DIR"
  rsync -a --delete --exclude target --exclude node_modules --exclude .git --exclude .anchor --exclude web --exclude android "$SRC/" "$DIR/"
  mkdir -p "$DIR/target/deploy"
  cp "$SRC/target/deploy/if_only.so" "$DIR/target/deploy/if_only.so"
fi
cd "$DIR"
if ! cmp -s package-lock.json node_modules/.installed-lock 2>/dev/null; then
  if [[ -f package-lock.json ]]; then npm ci --silent; else npm install --silent; fi
  cp package-lock.json node_modules/.installed-lock
  [[ "$SRC" != "$DIR" ]] && cp package-lock.json "$SRC/package-lock.json"
fi
mkdir -p tests/fixtures && cp target/deploy/if_only.so tests/fixtures/if_only.so
set -o pipefail
TS_NODE_TRANSPILE_ONLY=1 NODE_OPTIONS=--no-experimental-strip-types node node_modules/ts-mocha/bin/ts-mocha -p ./tsconfig.json -t 1000000 "${@:-tests/*.ts}" 2>&1 | grep -v "DEBUG solana_runtime"

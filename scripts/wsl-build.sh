#!/usr/bin/env bash
# Builds the program on the WSL native filesystem (fast), then copies the IDL, types and .so back.
# Usage (from WSL): bash scripts/wsl-build.sh
set -e
source ~/.nvm/nvm.sh >/dev/null
export PATH=$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.avm/bin:$PATH
SRC="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$HOME/iff-build"
mkdir -p "$DIR/target/deploy"
rsync -a --delete --exclude target --exclude node_modules --exclude .git --exclude .anchor --exclude web --exclude android "$SRC/" "$DIR/"
cp "$SRC/keys/if_only-keypair.json" "$DIR/target/deploy/if_only-keypair.json"
cd "$DIR"
anchor build "$@" 2>&1 | grep -vE "^\s*(Compiling|Checking|Downloaded|Downloading)" | grep -vE "^warning: unused|^\s*$" | tail -60
mkdir -p "$SRC/target/deploy" "$SRC/target/idl" "$SRC/target/types" "$SRC/sdk/idl"
cp target/deploy/if_only.so "$SRC/target/deploy/"
cp target/idl/if_only.json "$SRC/target/idl/" && cp target/types/if_only.ts "$SRC/target/types/"
cp target/idl/if_only.json "$SRC/sdk/idl/if_only.json" && cp target/types/if_only.ts "$SRC/sdk/idl/if_only.ts"
ls -la target/deploy/if_only.so

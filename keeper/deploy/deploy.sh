#!/usr/bin/env bash
# Builds the bundles (in WSL, where node_modules live) and installs the three services on the GCP VM.
# Run from Git Bash on Windows (gcloud is logged in there):   bash keeper/deploy/deploy.sh [--seed-state FILE]
# SKIP_BUILD=1 ships keeper/dist as it is (e.g. bundles built against the SDK that matches the live program).
#
# On the VM: /home/rohan/ifonly/{dist,keys,state,.env} (keys: keeper.json, faucet.json = test-USDC mint authority,
# relayer.json = the web relayer, used only to reclaim the rent it sponsored, bots/), mode 700/600, units ifonly-keeper/-bots/-indexer.
# Other services on the VM are not touched.
set -euo pipefail
cd "$(dirname "$0")/../.."           # iff/
IFF_WIN="$(pwd -W 2>/dev/null || pwd)"
VM=longtail-workers; ZONE=us-central1-a; PROJECT=project-5523359e-5941-4df4-998
SEED_STATE=""
[[ "${1:-}" == "--seed-state" ]] && SEED_STATE="$2"

WSL_IFF="/mnt/$(echo "${IFF_WIN:0:1}" | tr 'A-Z' 'a-z')${IFF_WIN:2}"
if [[ "${SKIP_BUILD:-}" == "1" ]]; then echo "build skipped, shipping keeper/dist as is"; else
echo "build (WSL)…"
wsl -e bash -lc "source ~/.nvm/nvm.sh >/dev/null && rsync -a --exclude node_modules --exclude dist '$WSL_IFF/keeper/' ~/iff-build/keeper/ && rsync -a '$WSL_IFF/sdk/' ~/iff-build/sdk/ && cd ~/iff-build/keeper && (test -d node_modules/esbuild || npm i --silent --no-audit --no-fund) && node build.mjs --log-level=warning && mkdir -p '$WSL_IFF/keeper/dist' && cp dist/*.js '$WSL_IFF/keeper/dist/'"
fi

STAGE="$(mktemp -d)"
trap 'rm -rf -- "$STAGE"' EXIT
mkdir -p "$STAGE/ifonly/dist" "$STAGE/ifonly/keys/bots" "$STAGE/ifonly/state" "$STAGE/units"
cp keeper/dist/{keeper,bots,indexer,status}.js "$STAGE/ifonly/dist/"
cp keys/keeper.json keys/faucet.json keys/relayer.json "$STAGE/ifonly/keys/"
cp keys/bots/bot-*.json "$STAGE/ifonly/keys/bots/"
cp keeper/deploy/ifonly-*.service "$STAGE/units/"
DELISTED="$(node -e "console.log((require('./deployments/devnet.json').delisted||[]).join(','))")"
FLAGSHIP="$(node -e "console.log((require('./deployments/devnet.json').flagship||[]).map(f=>f.id).join(','))")"
{
  grep -E '^IFONLY_(RPC|WS)=' keeper/.env
  echo "KEEPER_KEYPAIR=/home/rohan/ifonly/keys/keeper.json"
  echo "FAUCET_KEYPAIR=/home/rohan/ifonly/keys/faucet.json"
  echo "RELAYER_KEYPAIR=/home/rohan/ifonly/keys/relayer.json"
  echo "BOTS_DIR=/home/rohan/ifonly/keys/bots"
  echo "INDEXER_STATE=/home/rohan/ifonly/state/indexer-state.json"
  echo "IFONLY_DELISTED=$DELISTED"
  echo "IFONLY_FLAGSHIP=$FLAGSHIP"
  [[ -f keeper/.env.vm ]] && cat keeper/.env.vm
} > "$STAGE/ifonly/.env"
[[ -n "$SEED_STATE" ]] && cp "$SEED_STATE" "$STAGE/ifonly/state/indexer-state.seed.json"
tar -C "$STAGE" -czf "$STAGE/ifonly.tgz" ifonly units

echo "copy…"
gcloud compute scp "$STAGE/ifonly.tgz" "$VM:/tmp/ifonly.tgz" --zone "$ZONE" --project "$PROJECT" --quiet
echo "install…"
gcloud compute ssh "$VM" --zone "$ZONE" --project "$PROJECT" --quiet --command '
set -e
umask 077
mkdir -p ~/ifonly-unpack && tar -xzf /tmp/ifonly.tgz -C ~/ifonly-unpack && shred -u /tmp/ifonly.tgz 2>/dev/null || true
mkdir -p ~/ifonly/dist ~/ifonly/keys/bots ~/ifonly/state
cp ~/ifonly-unpack/ifonly/dist/*.js ~/ifonly/dist/
cp ~/ifonly-unpack/ifonly/keys/keeper.json ~/ifonly-unpack/ifonly/keys/faucet.json ~/ifonly-unpack/ifonly/keys/relayer.json ~/ifonly/keys/
cp ~/ifonly-unpack/ifonly/keys/bots/*.json ~/ifonly/keys/bots/
cp ~/ifonly-unpack/ifonly/.env ~/ifonly/.env
if [ -f ~/ifonly-unpack/ifonly/state/indexer-state.seed.json ] && [ ! -f ~/ifonly/state/indexer-state.json ]; then cp ~/ifonly-unpack/ifonly/state/indexer-state.seed.json ~/ifonly/state/indexer-state.json; fi
chmod 700 ~/ifonly ~/ifonly/keys ~/ifonly/keys/bots ~/ifonly/state
chmod 600 ~/ifonly/.env ~/ifonly/keys/*.json ~/ifonly/keys/bots/*.json
sudo cp ~/ifonly-unpack/units/ifonly-*.service /etc/systemd/system/
find ~/ifonly-unpack -type f -exec shred -u {} + 2>/dev/null || true
rm -rf ~/ifonly-unpack
sudo systemctl daemon-reload
for s in keeper bots indexer; do sudo systemctl enable ifonly-$s >/dev/null 2>&1; sudo systemctl restart ifonly-$s; done
sleep 3
systemctl is-active ifonly-keeper ifonly-bots ifonly-indexer
'
echo "done. Logs: gcloud compute ssh $VM --zone $ZONE --project $PROJECT --command \"journalctl -u ifonly-keeper -n 50 --no-pager\""

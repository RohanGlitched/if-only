#!/usr/bin/env bash
# Builds src/predict.ts (in WSL, where node_modules live) and installs the ifonly-predict service on the GCP VM.
# Run from Git Bash on Windows (gcloud is logged in there):   bash keeper/deploy/deploy-predict.sh
# Touches only ifonly-predict: dist/predict.js, keys/predict.json (the twins' market authority), predict.env, the unit.
# Shares ~/ifonly/.env (RPC) with the other services; deploy.sh does not ship or restart this one.
set -euo pipefail
cd "$(dirname "$0")/../.."           # iff/
IFF_WIN="$(pwd -W 2>/dev/null || pwd)"
VM=longtail-workers; ZONE=us-central1-a; PROJECT=project-5523359e-5941-4df4-998
WSL_IFF="/mnt/$(echo "${IFF_WIN:0:1}" | tr 'A-Z' 'a-z')${IFF_WIN:2}"

echo "build (WSL)…"
wsl -e bash -lc "source ~/.nvm/nvm.sh >/dev/null && rsync -a --exclude node_modules --exclude dist '$WSL_IFF/keeper/' ~/iff-build/keeper/ && rsync -a '$WSL_IFF/sdk/' ~/iff-build/sdk/ && cd ~/iff-build/keeper && npx esbuild src/predict.ts --bundle --platform=node --target=node22 --format=cjs --outdir=\$HOME/iff-predict-dist --external:bufferutil --external:utf-8-validate --log-level=warning && mkdir -p '$WSL_IFF/keeper/dist' && cp ~/iff-predict-dist/predict.js '$WSL_IFF/keeper/dist/predict.js'"

STAGE="$(mktemp -d)"
trap 'rm -rf -- "$STAGE"' EXIT
mkdir -p "$STAGE/p"
cp keeper/dist/predict.js keys/predict.json keeper/deploy/ifonly-predict.service "$STAGE/p/"
# every recorded twin (each must still be resolved with its event): flagship order first, then the rest
EVENTS="$(node -e "const d=require('./deployments/devnet.json');const t=d.predictTwins||{};const f=(d.flagship||[]).map(f=>String(f.id)).filter(id=>t[id]);console.log([...f,...Object.keys(t).filter(id=>!f.includes(id))].join(','))")"
{
  echo "PREDICT_KEYPAIR=/home/rohan/ifonly/keys/predict.json"
  echo "PREDICT_STATE=/home/rohan/ifonly/state/predict-state.json"
  echo "IFONLY_PREDICT_EVENTS=$EVENTS"
  [[ -f keeper/.env.predict ]] && cat keeper/.env.predict
} > "$STAGE/p/predict.env"
tar -C "$STAGE" -czf "$STAGE/predict.tgz" p

echo "copy…"
gcloud compute scp "$STAGE/predict.tgz" "$VM:/tmp/predict.tgz" --zone "$ZONE" --project "$PROJECT" --quiet
echo "install…"
gcloud compute ssh "$VM" --zone "$ZONE" --project "$PROJECT" --quiet --command '
set -e
umask 077
mkdir -p ~/predict-unpack && tar -xzf /tmp/predict.tgz -C ~/predict-unpack && shred -u /tmp/predict.tgz 2>/dev/null || true
mkdir -p ~/ifonly/dist ~/ifonly/keys ~/ifonly/state
cp ~/predict-unpack/p/predict.js ~/ifonly/dist/predict.js
cp ~/predict-unpack/p/predict.json ~/ifonly/keys/predict.json
cp ~/predict-unpack/p/predict.env ~/ifonly/predict.env
chmod 600 ~/ifonly/keys/predict.json ~/ifonly/predict.env
sudo cp ~/predict-unpack/p/ifonly-predict.service /etc/systemd/system/ifonly-predict.service
find ~/predict-unpack -type f -exec shred -u {} + 2>/dev/null || true
rm -rf ~/predict-unpack
sudo systemctl daemon-reload
sudo systemctl enable ifonly-predict >/dev/null 2>&1
sudo systemctl restart ifonly-predict
sleep 3
systemctl is-active ifonly-predict
'
echo "done. Logs: gcloud compute ssh $VM --zone $ZONE --project $PROJECT --command \"journalctl -u ifonly-predict -n 50 --no-pager\""

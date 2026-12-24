#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
project="fluxplay$(date +%s)$$"
export FLUX_IMAGE="fluxdb:$project" DEMO_HTTPS_PORT=0 EXPECTED_DB_ID=""
export READ_FILE="$tmp/keys/read" WRITE_FILE="$tmp/keys/write" DEMO_CERT="$tmp/cert" DEMO_KEY="$tmp/key"
dc(){ docker compose --env-file /dev/null -p "$project" -f compose.yaml -f compose.demo.yaml "$@"; }
cleanup(){
  dc down -v
  docker image rm "$FLUX_IMAGE" || true
  rm -rf "$tmp"
}
trap cleanup EXIT
python3 scripts/make_secrets.py "$tmp/keys"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -addext "subjectAltName=IP:127.0.0.1" -keyout "$DEMO_KEY" -out "$DEMO_CERT" 2>/dev/null
chmod 444 "$DEMO_KEY"
dc config -q
dc build primary
dc up --no-build --wait --wait-timeout 80 -d
dc exec -T proxy nginx -t
for svc in primary replica api demo; do test -z "$(docker port "$(dc ps -q "$svc")")"; done
address=$(dc port proxy 8443)
[[ $address == 127.0.0.1:* ]]
python3 tests/play.py "https://$address"

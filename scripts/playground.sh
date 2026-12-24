#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dir="$PWD/secrets/phase9"
export FLUX_IMAGE=fluxdb:playground9 READ_FILE="$dir/read" WRITE_FILE="$dir/write" DEMO_CERT="$dir/demo.crt" DEMO_KEY="$dir/demo.key"
export EXPECTED_DB_ID="${PLAYGROUND_DB_ID:-}"
dc(){ docker compose --env-file /dev/null -p fluxplay9 -f compose.yaml -f compose.demo.yaml "$@"; }
case "${1:-}" in
  up)
    umask 077
    mkdir -p secrets
    if [[ ! -d "$dir" ]]; then python3 scripts/make_secrets.py "$dir"; fi
    if [[ ! -f "$DEMO_CERT" && ! -f "$DEMO_KEY" ]]; then
      openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=localhost \
        -addext 'subjectAltName=IP:127.0.0.1,DNS:localhost' -keyout "$DEMO_KEY" -out "$DEMO_CERT" 2>/dev/null
      chmod 444 "$DEMO_CERT" "$DEMO_KEY"
    fi
    openssl x509 -in "$DEMO_CERT" -noout -sha256 -fingerprint -checkend 0
    dc build primary
    dc up -d --no-build --wait --wait-timeout 100
    echo "https://$(dc port proxy 8443)"
    ;;
  down) dc down ;;
  *) echo 'Use bash scripts/playground.sh up or down' >&2; exit 2 ;;
esac

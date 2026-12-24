#!/usr/bin/env bash
# State belongs to the operator, outside the checkout. Default to loopback.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
root=$(realpath -m "${FLUX_STATE:?Set FLUX_STATE to a dedicated directory outside the checkout}")
[[ "$root" != "$PWD" && "$root" != "$PWD/"* && "$root" != / ]] || exit 2
action=${1:?init, build, up, status, check, backup, restore, rollback, publish, close or down}
if [[ $action == init ]]; then
  [[ ! -e $root ]]
  mkdir -m700 "$root"
  python3 scripts/make_secrets.py "$root/keys"
  echo "fluxcloud$(openssl rand -hex 6)" > "$root/project"
  echo "${FLUX_MODE:-lite}" > "$root/mode"
  openssl req -x509 -newkey rsa:2048 -nodes -days 14 -subj /CN=localhost \
    -addext 'subjectAltName=IP:127.0.0.1,DNS:localhost' -keyout "$root/local.key" -out "$root/local.crt" 2>/dev/null
  chmod 444 "$root/local."{key,crt}
  exit 0
fi
[[ $(stat -c '%a:%u' "$root") == "700:$UID" ]]
exec 9>"$root/lock"
flock -n 9 || { echo "Another deployment operation is in progress." >&2; exit 3; }
project=$(cat "$root/project")
[[ $project =~ ^fluxcloud[a-f0-9]{12}$ ]]
mode=$(cat "$root/mode")
export READ_FILE="$root/keys/read" WRITE_FILE="$root/keys/write" GRAFANA_FILE="$root/keys/grafana"
export DEMO_CERT="$root/local.crt" DEMO_KEY="$root/local.key" CLOUD_PEER="" EXPECTED_DB_ID=""
export FLUX_IMAGE="fluxdb:$project-base"
if [[ -f $root/current ]]; then FLUX_IMAGE=$(cat "$root/current"); fi
if [[ -f $root/identity ]]; then
  EXPECTED_DB_ID=$(cat "$root/identity")
  [[ $EXPECTED_DB_ID =~ ^[a-f0-9-]{36}$ ]]
fi
args=(--env-file /dev/null -p "$project" -f compose.yaml -f compose.demo.yaml -f compose.cloud.yaml)
case $mode in
  full) args+=(-f compose.monitor.yaml -f compose.observed.yaml --profile full); CLOUD_PEER=replica ;;
  lite) ;;
  *) exit 2 ;;
esac
dc(){ docker compose "${args[@]}" "$@"; }
switch(){
  local target=$1
  [[ "$target" =~ ^fluxdb:$project-[a-z0-9.-]+$ ]]
  docker image inspect "$target" >/dev/null
  FLUX_IMAGE=$target
  dc up --no-build --wait --wait-timeout 100 -d
  if [[ -f $root/current && $(cat "$root/current") != "$target" ]]; then cp "$root/current" "$root/previous"; fi
  echo "$target" > "$root/next"; mv "$root/next" "$root/current"
}
case $action in
 build)
  FLUX_IMAGE="fluxdb:$project-$(openssl rand -hex 6)"
  node --check demo/assets/site.js
  node --check demo/assets/labs.js
  python3 -c 'import json; b=json.load(open("demo/assets/bench.json")); assert len(b["trials"])==324'
  dc config -q
  dc build --no-cache primary
  docker run --rm --network none "$FLUX_IMAGE" fluxdb --version
  echo "$FLUX_IMAGE" > "$root/candidate"
  ;;
 plan)
  # Validate both bindings without publishing anything or printing environment values.
  dc config -q
  args+=(-f compose.public.yaml)
  dc config --format json | python3 -c 'import json,sys
services=json.load(sys.stdin)["services"]
ports=[(k,p.get("host_ip"),str(p["published"]),p["target"]) for k,v in services.items() for p in v.get("ports",[])]
assert ports==[("proxy","0.0.0.0","443",8443)],ports
print("Validated HTTPS-only public plan",ports)'
  ;;
 up)
  [[ ! -e $root/public ]] || { echo "Close public admission before changing releases." >&2; exit 1; }
  target=$(cat "$root/candidate")
  if [[ -z $EXPECTED_DB_ID ]]; then
    if docker volume inspect "${project}_primary-data" >/dev/null 2>&1; then
      echo 'Unpinned existing storage. Verify identity before startup.' >&2; exit 1
    fi
    FLUX_IMAGE=$target
    dc up -d --no-build --wait primary
    dc exec -T primary python flux.py INFO | python3 -c 'import json,sys,uuid; print(uuid.UUID(json.load(sys.stdin)["db_id"]))' > "$root/newid"
    mv "$root/newid" "$root/identity"
    EXPECTED_DB_ID=$(cat "$root/identity")
  fi
  switch "$target"
  dc port proxy 8443
  ;;
 status) dc ps ;;
 check)
  dc exec -T api python -c 'import urllib.request as u; print(u.urlopen("http://127.0.0.1:8080/ready",timeout=3).read())'
  dc exec -T primary python flux.py INFO
  if [[ $mode == full ]]; then
    dc exec -T api python - <<'PY'
import json,urllib.request as u
assert json.load(u.urlopen('http://grafana:3000/api/health',timeout=3))['database']=='ok'
result=json.load(u.urlopen('http://prometheus:9090/api/v1/query?query=fluxdb_keys',timeout=3))
assert result['data']['result']
print('Grafana and authenticated scrape OK')
PY
  fi ;;
 backup)
  [[ -n "$EXPECTED_DB_ID" && ! -e "$root/public" && -f "$root/current" ]]
  dest="$root/backup-$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir "$dest"
  dc stop proxy demo api
  if [[ $mode == full ]]; then dc stop replica; fi
  dc exec -T primary python flux.py SAVE
  dc stop primary
  dc run --rm --no-deps -T primary sh -ec 'python storage.py backup /data/live /tmp/point >&2; python storage.py verify /tmp/point >&2; tar -C /tmp/point -cf - flux.meta flux.snap flux.wal SHA256.json' > "$dest/point.tar"
  cp "$root/identity" "$root/current" "$dest/"
  (cd "$dest"; sha256sum point.tar identity current > SHA256SUMS)
  switch "$FLUX_IMAGE"
  echo "$dest"
  ;;
 restore)
  src=$(realpath "${2:?backup directory}")
  [[ ! -e $root/identity && -f $root/candidate ]]
  if docker volume inspect "${project}_primary-data" >/dev/null 2>&1; then echo 'Restore requires a new volume' >&2; exit 1; fi
  (cd "$src"; sha256sum --check SHA256SUMS)
  EXPECTED_DB_ID=$(cat "$src/identity"); [[ $EXPECTED_DB_ID =~ ^[a-f0-9-]{36}$ ]]
  FLUX_IMAGE=$(cat "$root/candidate")
  dc run --rm --no-deps -T primary sh -ec 'mkdir /tmp/point; python -c "import sys,tarfile; tarfile.open(fileobj=sys.stdin.buffer,mode=\"r|\").extractall(\"/tmp/point\",filter=\"data\")"; python storage.py restore /tmp/point /data/live; DATA_DIR=/data/live fluxdb --verify' < "$src/point.tar"
  cp "$src/identity" "$root/identity"
  switch "$FLUX_IMAGE"
  ;;
 rollback)
  [[ ! -e $root/public && -n $EXPECTED_DB_ID ]]
  switch "$(cat "$root/previous")"
  cp "$root/current" "$root/candidate"
  ;;
 publish)
  [[ ${APPROVED_PUBLIC_RELEASE:-} == "$project" && -n $EXPECTED_DB_ID && -f $root/current ]]
  export DEMO_CERT="$root/fullchain.pem" DEMO_KEY="$root/privkey.pem"
  [[ $FLUX_HOST =~ ^[a-zA-Z0-9.-]+$ ]]
  openssl x509 -in "$DEMO_CERT" -noout -checkend 604800
  cmp <(openssl x509 -in "$DEMO_CERT" -pubkey -noout) <(openssl pkey -in "$DEMO_KEY" -pubout -passin pass:)
  openssl verify -purpose sslserver -verify_hostname "${FLUX_HOST:?}" -untrusted "$DEMO_CERT" "$DEMO_CERT"
  dc exec -T api python -c 'import urllib.request as u; u.urlopen("http://127.0.0.1:8080/ready",timeout=3)'
  args+=(-f compose.public.yaml)
  touch "$root/public"
  if ! dc up --no-deps --no-build -d --force-recreate --wait proxy ||
     ! curl --fail --silent --show-error --noproxy '*' --max-time 8 --resolve "$FLUX_HOST:443:127.0.0.1" "https://$FLUX_HOST/assets/site.js" -o /dev/null; then
    dc stop proxy
    echo "Local public TLS check failed. Keep ingress closed." >&2
    exit 1
  fi
  ;;
 close) dc stop proxy; rm -f "$root/public" ;;
 down) dc down; rm -f "$root/public" ;;
 *) exit 2 ;;
esac

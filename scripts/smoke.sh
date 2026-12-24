#!/bin/bash
# Scope cleanup strictly to a new disposable Compose project.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
export FLUX_IMAGE READ_FILE WRITE_FILE GRAFANA_FILE
FLUX_IMAGE="fluxdb:qa$(date +%s)$$" READ_FILE="$tmp/keys/read" WRITE_FILE="$tmp/keys/write" GRAFANA_FILE="$tmp/keys/grafana"
export EXPECTED_DB_ID="" WEB_PORT=0
python3 scripts/make_secrets.py "$tmp/keys"
args=(-p "fluxqa$(date +%s)$$" -f compose.yaml -f compose.test.yaml)
if [[ ${MONITOR:-0} == 1 ]]; then args+=(-f compose.monitor.yaml);fi
dc(){ docker compose --env-file /dev/null "${args[@]}" "$@"; }
cleanup(){
  dc down -v --remove-orphans
  docker image rm "$FLUX_IMAGE" || true
  rm -rf "$tmp"
}
trap cleanup EXIT
dc config -q
dc build --no-cache primary
docker image inspect "$FLUX_IMAGE" --format '{{.Id}} bytes={{.Size}} uid={{.Config.User}}'
up(){ dc up --no-build --wait --wait-timeout 100 -d "$@"; }
up
dc ps
db(){ dc exec -T "$1" python flux.py "${@:2}"; }
for svc in primary replica api;do
 id=$(dc ps -q "$svc")
 test "$(docker inspect -f '{{.Config.User}}' "$id")" = 10001:10001
 test -z "$(docker port "$id")"
 test "$(docker inspect -f '{{.HostConfig.Memory}}' "$id")" -gt 0
 docker inspect -f '{{.Name}} {{.HostConfig.Memory}} {{.HostConfig.NanoCpus}} {{.State.Health.Status}}' "$id"
done
db primary SET saved qa
db primary SAVE
dc cp primary:/data/flux.snap "$tmp/backup.snap"
db primary SET after checkpoint
sleep 1
test "$(db replica GET after)" = checkpoint
dc exec -T api python - <<'PY'
from urllib.request import urlopen,Request
from pathlib import Path
from urllib.error import HTTPError
u="http://127.0.0.1:8080/metrics"
try:
    urlopen(u)
    raise AssertionError()
except HTTPError as e:
    assert e.code==401
assert b"fluxdb_keys 2" in urlopen(Request(u,headers={"Authorization":"Bearer "+Path("/run/secrets/read").read_text().strip()})).read()
PY
dc stop -t 15 primary
test "$(docker inspect "$(dc ps -aq primary)" --format '{{.State.ExitCode}}')" = 0
dc exec -T api python - <<'PY'
from urllib.request import urlopen
from urllib.error import HTTPError
assert urlopen("http://127.0.0.1:8080/health").status==200
try:
    urlopen("http://127.0.0.1:8080/ready")
    raise AssertionError()
except HTTPError as e:
    assert e.code==503
PY
# Exercise the offline image utility in a separate container while the volume is stopped.
dc run --rm --no-deps -T primary sh -ec '
  python storage.py backup /data /tmp/point
  python storage.py verify /tmp/point
  python storage.py restore /tmp/point /tmp/restored
  DATA_DIR=/tmp/restored fluxdb --verify
'
echo CONTAINER_OFFLINE_BACKUP_PASS
up --force-recreate primary
test "$(db primary GET saved)" = qa
test "$(db primary GET after)" = checkpoint
dc restart primary replica api
up
test "$(db replica GET after)" = checkpoint
echo RECREATE_RESTART_HEALTH_PASS
dc run --rm --no-deps -T --entrypoint python api -c 'import subprocess,tempfile,os,sys,time
from flux import command
with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
 open(tmp+"/flux.snap","wb").write(sys.stdin.buffer.read())
 p=subprocess.Popen(["fluxdb"],env=dict(os.environ,DATA_DIR=tmp,PORT="16380",BIND="127.0.0.1",EXPECTED_DB_ID=""))
 try:
  for _ in range(80):
   try:
    assert command("GET","saved",host="127.0.0.1",port=16380)==b"qa"
    assert command("GET","after",host="127.0.0.1",port=16380) is None
    break
   except OSError:time.sleep(.1)
  else:raise AssertionError()
 finally:p.terminate();p.wait(10)' < "$tmp/backup.snap"
echo RESTORE_PASS
if [[ ${MONITOR:-0} == 1 ]]; then
 dc exec -T prometheus promtool check config /etc/prometheus/prometheus.yml
 dc exec -T api python - <<'PY'
import json
from urllib.request import urlopen
assert json.load(urlopen("http://grafana:3000/api/health"))["database"]=="ok"
r=json.load(urlopen("http://prometheus:9090/api/v1/query?query=fluxdb_keys"))
assert r["data"]["result"],r
print("GRAFANA_HEALTH_AND_SCRAPE_PASS")
PY
 dc logs grafana | grep -i 'finished to provision dashboards' | head -1
fi
echo CONTAINER_CHECKS_PASSED

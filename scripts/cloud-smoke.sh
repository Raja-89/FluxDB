#!/usr/bin/env bash
# Exercise only a dedicated loopback rehearsal. Creates synthetic sessions.
set -euo pipefail
cd "$(dirname "$0")/.."
project=$(cat "${FLUX_STATE:?}/project")
[[ $project =~ ^fluxcloud[a-f0-9]{12}$ && ! -e $FLUX_STATE/public ]]
address=$(docker port "$project-proxy-1" 8443/tcp)
[[ $address =~ ^127\.0\.0\.1:[0-9]+$ ]]
url="https://$address"
bash scripts/cloud.sh plan
bash scripts/cloud.sh check
mapfile -t ids < <(docker ps -q --filter "label=com.docker.compose.project=$project")
for id in "${ids[@]}"; do
  user=$(docker inspect -f '{{.Config.User}}' "$id")
  [[ -n "$user" && "$user" != 0 && "$user" != 0:* && "$user" != root* ]]
  if [[ $(docker inspect -f '{{.Name}}' "$id") != "/$project-proxy-1" ]]; then
    test -z "$(docker port "$id")"
  fi
done
export DEMO_CERT="$FLUX_STATE/local.crt"
curl --cacert "$DEMO_CERT" -fsS "$url/assets/site.js" -o /dev/null
python3 tests/playground.py "$url" "$DEMO_CERT"
docker stats --no-stream "${ids[@]}"
python3 tests/cloud_load.py "$url" "$DEMO_CERT"
echo CLOUD_SMOKE_OK

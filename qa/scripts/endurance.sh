#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
duration=${1:-1800}
[[ "$duration" =~ ^[0-9]+$ ]] && ((duration>=1 && duration<=86400)) || exit 2
export PYTHONPATH="$PWD/scripts:$B/pkg:${PYTHONPATH:-}" RUN=soak BUILD=release PYTHONDONTWRITEBYTECODE=1
mkdir -p raw_results
test ! -e raw_results/soak.jsonl && test ! -e raw_results/endurance.csv || { echo "Use an empty evidence directory";exit 2; }
sha256sum scripts/endurance.sh stress/endurance.py scripts/lab.py "$B/release/fluxdb" >raw_results/soak.sha256
date -Is
taskset -c "${SOAK_CPUS:-4,5}" nice -n 10 timeout "$((duration+120))" python3 stress/endurance.py "$duration" >raw_results/soak.log 2>&1
python3 - "$duration" <<'PY'
import json,sys
from pathlib import Path
row=json.loads(Path('raw_results/soak.jsonl').read_text())
assert row['id']=='S01' and row['status']=='PASS' and row['detail']['elapsed']>=int(sys.argv[1]),row
print(row)
PY
sha256sum -c raw_results/soak.sha256
date -Is

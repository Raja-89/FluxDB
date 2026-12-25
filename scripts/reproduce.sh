#!/usr/bin/env bash
# Each invocation has a fresh output tree, separate from historical evidence.
set -euo pipefail
cd "$(dirname "$0")/.."
suite=${1:-smoke}
case "$suite" in
  smoke|matrix|study|capacity|observe) ;;
  *) echo 'Choose smoke, matrix, study, capacity or observe' >&2; exit 2 ;;
esac
revision=${2:-HEAD}
src=$PWD
mkdir -p artifacts
run=$(mktemp -d "$PWD/artifacts/measurement-XXXXXXXX")
echo "Results in $run"
export B="$run/build" BUILD=release PYTHONDONTWRITEBYTECODE=1 FLUX_DEV=1 RUN="$suite"
unset PRIMARY EXPECTED_DB_ID DB_HOST DB_PORT HTTP_BIND READ_TOKEN WRITE_TOKEN READ_TOKEN_FILE WRITE_TOKEN_FILE LATENCY_HISTOGRAM DRIVER
if [[ $revision != HEAD ]]; then
  src="$run/source"
  mkdir "$src"
  git archive "$revision" | tar -x -C "$src"
fi
git rev-parse --verify "$revision^{commit}" > "$run/revision"
if [[ $revision == HEAD ]]; then git status --porcelain > "$run/local-changes"; fi
mkdir -p "$run/qa/raw_results"
cp -R qa/scripts qa/benchmarks "$run/qa/"
cp "$src/flux.py" "$src/api.py" "$run/"
if [[ -f $src/gateway_config.py ]]; then cp "$src/gateway_config.py" "$run/"; fi
cp -R "$src/web" "$run/"
cmake -S "$src" -B "$B/release" -DCMAKE_BUILD_TYPE=Release
cmake --build "$B/release" --target fluxdb -j2
g++ -std=c++20 -O3 -pthread qa/benchmarks/driver.cpp -o "$B/driver"
cd "$run/qa"
export PYTHONPATH="$PWD/scripts:$PWD/benchmarks${PYTHONPATH:+:$PYTHONPATH}"
case "$suite" in
  smoke) python3 -c "from matrix import run; run('smoke','80r',depth=8,reps=1)" ;;
  study)
    phase=p8
    if [[ $(git -C "$OLDPWD" rev-parse "$revision^{commit}") == 31252eaba79d9b8a4b6594cf601542c00c2d6feb ]]; then
      phase=p7
      export OLD="$run"
    fi
    taskset -c "${RATE_CPUS:-12-15}" nice -n 5 python3 benchmarks/study.py "$phase" ;;
  matrix|observe|capacity) python3 "benchmarks/$suite.py" ;;
esac
test ! -s raw_results/bench-failures.log
python3 - <<'PY'
from pathlib import Path
import json
records = [json.loads(line) for p in Path('raw_results').glob('*.jsonl') for line in p.read_text().splitlines()]
if not records or any(r.get('status','PASS') != 'PASS' or r.get('errors') or r.get('timeouts') for r in records):
    raise SystemExit('Check output for failed or missing measurements')
print(len(records), 'records checked. Apply latency gates separately.')
PY

#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export B
B="$(realpath "${BUILD_ROOT:-build-qa}")"
export PYTHONDONTWRITEBYTECODE=1 FLUX_DEV=1
[[ ! -e qa/raw_results ]] || { echo "Archive qa/raw_results before another run";exit 2; }
cmake -S . -B "$B/release" -DCMAKE_BUILD_TYPE=Release
cmake --build "$B/release" -j2
mkdir qa/raw_results
cd qa
export PYTHONPATH="$PWD/scripts:${PYTHONPATH:-}"
case "${1:-endurance}" in
  endurance) export SOAK_CPUS="${SOAK_CPUS:-$(python3 -c 'import os;print(",".join(map(str,sorted(os.sched_getaffinity(0))[:2])))')}"
    bash scripts/endurance.sh "${2:-1800}" ;;
  model) RUN=model python3 regression/model.py
    python3 -c 'import json; r=list(map(json.loads,open("raw_results/model.jsonl")));assert len(r)==5 and all(x["status"]=="PASS" for x in r)' ;;
  benchmark) g++ -std=c++20 -O3 -pthread benchmarks/driver.cpp -o "$B/driver"
    python3 benchmarks/sustain.py
    python3 -c 'import json; r=list(map(json.loads,open("raw_results/bench.jsonl")));assert len(r)==5 and all(x["errors"]==0 for x in r)' ;;
  restore) ctest --test-dir "$B/release" -V -R operations ;;
  *) exit 2 ;;
esac

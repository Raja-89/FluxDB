"""Recompute headline numbers from bundled records without a running server."""
import csv
import json
import statistics
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "docs/evidence/phase8"


def rows(path):
    with path.open(newline="") as stream:
        return list(csv.DictReader(stream))


def require(ok, description):
    if not ok:
        raise ValueError(description)


trials = rows(DATA / "BENCHMARK_RESULTS.csv")
require(len(trials) == 324, "trial count")
require(sum(int(r["success"]) for r in trials) == 328879597, "command count")
require(not any(int(r["errors"]) or int(r["timeouts"]) for r in trials), "errors")
site = json.loads((ROOT / "demo/assets/bench.json").read_text())
require(len(site["trials"]) == len(trials), "UI trial count")
for raw, public in zip(trials, site["trials"]):
    for key, value in public.items():
        require((raw[key] if isinstance(value, str) else float(raw[key])) == value,
                f"UI mismatch {raw['id']} {key}")


def med(group, field):
    return statistics.median(float(r[field]) for r in group)


def passes(r):
    return (float(r["ops_s"]) >= .99 * float(r["rate_target"])
            and not int(r["errors"]) and float(r["p99_us"]) <= 5000)


for phase in ("p7", "p8"):
    for depth in (1, 8, 32):
        group = [r for r in trials if r["group"] == phase+"pipe" and int(r["depth"]) == depth]
        require(len(group) == 5, "pipeline sample size")
        result = round(med(group, "ops_s"))
        if phase == "p8" and depth == 32:
            require(result == 793895, "pipeline throughput")
        print(phase, "depth", depth, result, "commands/s")
    accepted = []
    for rate in range(60000, 100001, 10000):
        group = [r for r in trials if r["group"].startswith(phase+"rate")
                 and int(r["rate_target"]) == rate]
        require(len(group) == 5, "rate sample size")
        percentiles = [med(group, f"p{x}_us") for x in (50, 95, 99, 999)]
        if all(map(passes, group)):
            accepted.append(rate)
        if phase == "p8" and rate == 90000:
            require(percentiles == [22, 37, 157, 11745], "scheduled percentiles")
        print(phase, rate, sum(map(passes, group)), "of 5 passed, microseconds", percentiles)
    if phase == "p8":
        require(max(accepted) == 90000, "highest all-pass step")

capacity = []
for build in ("p7compare", "release"):
    for trial in range(1, 6):
        name = DATA / "capacity" / f"{build}-{trial}"
        require("10000 idle sockets verified" in Path(str(name)+"-idle.log").read_text(), "idle")
        for r in rows(name.with_suffix(".csv")):
            capacity.append(dict(r, build=build, trial=trial))
require(len(capacity) == len(site["capacity"]) == 40, "capacity sample count")
for raw, public in zip(capacity, site["capacity"]):
    for k, v in public.items():
        require((raw[k] if k == "build" else float(raw[k])) == v, "capacity mismatch")
for keys in (1000, 10000, 100000, 1000000):
    group = [r for r in capacity if r["build"] == "release" and int(r["keys"]) == keys]
    print(keys, "keys, peak KiB, WAL ms, snapshot ms", *(med(group, field)
          for field in ("peak_kb", "wal_ms", "snapshot_ms")))
soak = json.loads((DATA / "soak.jsonl").read_text())
require(soak["status"] == "PASS" and soak["detail"]["operations"] == 1791200, "soak")
counts = Counter(r["status"] for r in rows(DATA / "TEST_CASES.csv"))
require(counts["PASS"] == 156 and not counts["FAIL"], "Phase 8 ledger")
latest = [json.loads(x) for x in (DATA.parent / "phase10/results.jsonl").read_text().splitlines()]
require(len(latest) == 78 and all(r["status"] == "PASS" for r in latest), "Phase 10")
print("Verified archived trial data, capacity, idle sockets, soak and regression counts.")

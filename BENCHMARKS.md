# Reading the FluxDB measurements

**Historical local evidence, 25 December 2026.** No cloud rate has been measured. Phase 8 used a matched rerun of Phase 7 alongside its own build. The repository also retains a [pre-Phase 7 study](docs/HISTORICAL_BASELINE.md) with a different client. Avoid mixing those series. To inspect the same measurements interactively, start the local playground and choose Benchmarks.

[324 individual trials](docs/evidence/phase8/BENCHMARK_RESULTS.csv) · [Comparisons](docs/evidence/phase8/BEFORE_AFTER.csv) · [Rate summary](docs/evidence/phase8/SATURATION.csv) · [Offline verification](scripts/verify-evidence.py)

## Two experiments answer different questions

**How much work can a batch complete?** Eight persistent clients issued one outstanding pipeline each. Five two-second samples per depth used an 80% read mix. At depths 1, 8 and 32, median Phase 8 throughput was **125,471, 641,383 and 793,895 commands/s**. Phase 7 measured 104,446, 542,485 and 725,018. Phase 8's corresponding batch P99 values were 133, 245 and 839 µs. Dividing batch latency by depth does not predict an individual request's response time.

![Local pipeline comparison](docs/charts/pipeline.png)

**Can a fixed request rate meet a latency target?** Requests were scheduled at depth one for five independent 60-second trials per step. Require at least 99% of offered throughput, zero errors and P99 ≤ 5,000 µs in each trial. Offered rate is commands/s. Columns below are medians of trial percentiles in microseconds. Worst is the largest trial P99.

```text
Offered     Pass     P50     P95     P99    P99.9    Worst P99
 60,000      5/5      29      83     332   12,679        3,239
 70,000      4/5      23      71     110      468        8,139
 80,000      5/5      21      35      54    6,140          433
 90,000      5/5      22      37     157   11,745        1,717
100,000      4/5      21      54     825    6,515      215,227
```

90k was the highest tested all-pass step. The miss at 70k rules out a monotonic capacity guarantee. At 90k the Phase 7 rerun passed 1/5, with median P99 of 11,142 µs. A separate local CI exercise on CPUs 0–3 missed its 80k latency target. No SLA follows from these measurements.

![Median trial P99 by offered load](docs/charts/p99_us.png)

## Concurrency, durability and transport

The `clients` GET sweep produced the following medians. An asterisk marks a single observation. The unmarked points have five samples. One client had one outstanding GET. Queueing grew while throughput flattened.

```text
Clients       1       2*       4*        8       16*       32
GET/s    40,355   97,739  110,103  120,873  114,025  113,787
P99 µs       38       37       72       93      187      379

Clients      64*     100*     250*      500*    1,000
GET/s   120,397  118,623  112,861   104,985   88,646
P99 µs      737    1,362    2,676     5,757   11,446
```

- The separate `p8active` matched comparison measured 125,573 GET/s at 1,000 clients versus 98,108 for Phase 7. Different runs can yield different rates even at the same nominal settings. All ten [idle trials](docs/evidence/phase8/capacity/) held 10,000 sockets each. Those were connection checks, not 10,000 busy clients.
- With 32 mixed clients, the `workers` sweep at 1, 2, 4 and 8 workers returned 85,776, 99,664, 99,973 and 95,227 commands/s. Extra workers compete for cores and shared resources.
- In the `policy` sweep, OS-managed, periodic and per-write flushes delivered 87,863, 91,575 and 1,361 SET/s. Small differences between the first two need retesting. In the paired version study, everysec rose from 101,295 to 106,625 while always fell from 1,467 to 1,360 (−7.3%). The [instrumentation run](docs/evidence/phase8/locks-server.log) records separate flush and mutex observations.
- The `gateway` control measured 109,919 native GET/s versus 2,647 development HTTP GET/s at four clients and 1,000 keys. The `p8http` and `p8auth` series measured 2,996 and 2,935. Python opens new HTTP connections and the gateway uses short native connections. This is an end-to-end path comparison.
- In `p8pair` attaching a follower changed primary throughput from 132,664 to 125,079 commands/s. [25 visibility samples](docs/evidence/phase8/lag.csv) had median 199.145 ms and maximum 209.769 ms, including observation delay.

### Redis control

In the separate `paired` group, eight clients and 80% reads produced median rates of 98,843 commands/s for FluxDB, 95,871 for FluxDB with a follower and 75,257 for Redis 8.0.2. Each used five short samples. [Redis settings](qa/scripts/reference.py) enable AOF everysec, disable scheduled saves and set 256 MB with noeviction. FluxDB uses four workers and a 128 MiB logical budget. Persistence formats, memory accounting, threading and supported operations differ. The common driver and loopback host also contribute overhead. These numbers cannot rank general database performance. A separate [100,000-operation comparison](docs/evidence/phase8/model.jsonl) checks shared command semantics only.

## Capacity and recovery

The [capacity harness](qa/benchmarks/capacity.py) uses two workers, a 512 MiB logical limit and 16-byte values. Each scale starts with a new directory. Kill the process after filling it, restart from WAL, verify every value, SAVE, stop, restart and verify again. Time ends at a successful PING. This tests process loss with the host OS still running. Medians across five Phase 8 trials:

```text
Keys         Peak KiB     WAL ms     Snapshot ms
    1,000       4,580     13.224          13.792
   10,000       7,292     13.486          13.488
  100,000      31,412     89.465          36.650
1,000,000     276,496    926.518         538.933
```

At one million keys, Phase 7 needed 932.302 ms from WAL and 426.664 ms from a snapshot. Phase 8 snapshot startup regressed **26.3%** despite remaining faster than its own WAL replay. Allocator pressure and page cache state are hypotheses. The raw [capacity files](docs/evidence/phase8/capacity/) include empty and restored RSS. Subtracting the empty baseline gave a median 219.03 bytes/key. This is distinct from the engine's logical charge.

## Duration and scope

The [30-minute run](docs/evidence/phase8/soak.jsonl) processed 1,791,200 checked commands in 1,800.011 s at a deliberately paced 995.10/s. It used one shard, two primary workers, one follower worker, 1 MiB budget, 5,000 rotating keys, 100-command batches, TTL churn, 30-second checkpoints and 180 reference checks. Inspect the [time series](docs/evidence/phase8/endurance.csv). It does not extend the 90k result to 30 minutes. Phase 10's [48-operation HTTPS smoke](docs/evidence/phase10/load.json) measured correctness under conservative quotas.

## Method

[Host](docs/evidence/phase8/host.txt) — Ryzen 7 7435HS, 16 logical CPUs, Linux x86-64 6.17, GCC 15.2, CMake 3.31.6, Python 3.14.10. Client and primary shared the laptop. The scheduled pair used CPUs 12–15 and short paired tests used 6–11. Other activity varied. Each scheduled trial starts a fresh primary, preloads 10,000 keys with 64-byte values, then warms up for 0.5 s. Four workers, 16 shards, 128 MiB, everysec, no follower and no periodic snapshot. Unpaced short trials reuse their process within a group.

The [driver](qa/benchmarks/driver.cpp) measures elapsed monotonic time. Scheduled latency starts at the intended send time, so client queueing counts. Closed-loop timestamps start on dispatch. Histogram bins round to microseconds and cap at 1,000,000 µs. The maximum field is separate. Throughput counts completed commands over elapsed time, including drain. Median percentiles do not reconstruct a pooled distribution. Across all 324 rows there were 328,879,597 successful operations with zero reported errors or timeouts, including baseline and control engines. Latency gate misses still count as misses.

## Reproduce

For a dependency-free check run `python3 scripts/verify-evidence.py`. Fresh runs require Linux, Git history for old revisions, CMake, g++, Python with psutil, taskset, 4 GiB free disk, about 1.5 GB available RAM and a file descriptor hard limit of at least 4,096. Install redis-server for the matrix. Use a quiet host and a clean shell without custom FluxDB settings.

```sh
bash scripts/reproduce.sh smoke
bash scripts/reproduce.sh matrix 5c09523
bash scripts/reproduce.sh study 31252ea
bash scripts/reproduce.sh study 5c09523
bash scripts/reproduce.sh capacity 5c09523
bash scripts/reproduce.sh observe 5c09523
```

Each invocation creates a separate ignored artifacts/measurement-* directory with revision, binaries and qa/raw_results. The default HEAD mode builds the working tree. Smoke is one two-second depth-eight mixed trial. Study runs 25 one-minute windows per revision plus the short comparisons. On a different CPU topology set RATE_CPUS to a taskset range and SHORT_CPUS to a comma-separated list of allowed IDs and record the change. For matching matrix affinity use `taskset -c 6-11 nice -n 5 bash scripts/reproduce.sh matrix 5c09523`. Repeat capacity five times per revision, alternating builds. Run the idle check with `ulimit -n 32768` and `python3 tools/bench.py PATH_TO_RUN/build/release --batches 200 --idle 10000`. Never run these against a live service. The harness starts local disposable processes.

Use the same group, revision, engine, client count, policy, depth, payload, duration and affinity when comparing. A standalone source ZIP contains the archived measurements. Replaying historical commits requires a clone with those Git objects.

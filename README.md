<p align="center"><img src="demo/assets/logo.svg" width="62" alt=""></p>
<h1 align="center">FluxDB</h1>
<p align="center">An in-memory key-value database written in C++20 for Linux.<br>Explore sharding, persistence and recovery from a browser terminal.</p>
<p align="center"><a href="https://github.com/Raja-89/FluxDB/actions/workflows/test.yml"><img src="https://github.com/Raja-89/FluxDB/actions/workflows/test.yml/badge.svg?branch=main" alt="FluxDB verification on main"></a></p>
<p align="center">
  <a href="https://raja-fluxdb.duckdns.org/#play"><strong>Open live terminal</strong></a> ·
  <a href="https://raja-fluxdb.duckdns.org/#docs">Documentation</a> ·
  <a href="https://raja-fluxdb.duckdns.org/#benchmarks">Benchmarks</a> ·
  <a href="https://raja-fluxdb.duckdns.org/agents/">Memory Lab</a> ·
  <a href="#try-the-playground">Run locally</a>
</p>

[![FluxDB homepage with a connected terminal and local benchmark results](docs/images/overview-1440.png)](https://raja-fluxdb.duckdns.org/)

## Try a counter in your browser

Open the [live terminal](https://raja-fluxdb.duckdns.org/#play) and run each line separately. No installation or API key is required.

```text
PING
SET visits 0 EX 60
INCR visits
GET visits
TTL visits
```

Expect `PONG`, `OK`, `1`, then `"1"`. The last command shows how many seconds remain. Incrementing the counter preserves its original deadline. After expiry, `GET visits` returns `(nil)` and `TTL visits` returns `-2`.

- Open [Key explorer](https://raja-fluxdb.duckdns.org/#keys) to edit the value or watch its lifetime count down. [Shards](https://raja-fluxdb.duckdns.org/#shards) shows where the primary placed the key.
- Use ↑ and ↓ for history, Tab to complete a command or key, and Ctrl+L to clear the transcript. Type `HELP` or open the [command reference](https://raja-fluxdb.duckdns.org/#docs?topic=1). **Try** loads an example into the terminal. Press Enter to run it.
- Check [Activity](https://raja-fluxdb.duckdns.org/#activity) for round-trip times from your browser, including HTTPS and gateway overhead.

> **Public demo limits** — Use synthetic data only. Each 10-minute session allows 40 requests, 12 active keys and 128 UTF-8 bytes per value. Keys expire within 120 seconds. Refreshes consume quota. Reset clears the session without renewing the quota.

<details>
<summary>View the terminal, shard explorer and mobile layout</summary>

![Terminal after the guided counter tutorial](docs/images/terminal.png)
![Session keys distributed across sixteen shards](docs/images/shards.png)
<img src="docs/images/home-390.png" width="310" alt="Mobile layout with the live terminal">

</details>

## How FluxDB stores data

A single primary partitions keys across 16 in-process shards by default. Each connection stays with one epoll worker. Writes to different shards can prepare in parallel before entering an ordered, checksummed write-ahead log (WAL). Snapshots shorten recovery, and an optional read-only replica pulls changes asynchronously.

Explore the [interactive architecture guide](https://raja-fluxdb.duckdns.org/#architecture) for simulations of a write, crash recovery and replica lag. The [recovery case study](ENGINEERING_CASE_STUDIES.md#7-when-a-length-field-lost-acknowledged-writes) explains how a damaged record length once put acknowledged writes at risk.

FluxDB implements a subset of Redis-style commands. Native connections require a trusted network. Replicas can lag, checkpoints can pause requests and failover is manual. Review the [operational limits](LIMITATIONS.md) before choosing a workload.

## Benchmarks

The [benchmark explorer](https://raja-fluxdb.duckdns.org/#benchmarks) displays archived Linux loopback tests. These figures describe the local test machine. The AWS demo has its own network path, resource limits and quotas.

| Experiment | Measured result | How to read it |
| --- | --- | --- |
| Batched commands | **793,895 commands/s** | Median of five two-second runs with eight clients and 32 commands per pipeline. |
| Scheduled traffic | **90,000 ops/s offered** | All five one-minute runs met the throughput and latency thresholds with 80% reads. One run at 70,000 ops/s missed the threshold. |
| Response times at 90,000 ops/s | **P99 157 µs** · **P99.9 11.745 ms** | Median trial percentiles. The slowest requests took considerably longer than the P99 suggests. |
| Restart with 1 million keys | **927 ms from WAL** · **539 ms from snapshot** | Median time to a successful PING. Every value was verified after each recovery path. |

**Strict writes against Redis.** A separate [five-pair comparison](demo/assets/strict.json) used an experimental FluxDB sequencer, outside the engine shipped on `main`. With 16 clients issuing one 64-byte SET at a time and both engines waiting for disk sync, median throughput was **10,472 writes/s for FluxDB** and **14,371 for Redis 8.12.2**. Each run lasted 30 seconds. This workload measures durable writes, while the batched test above uses periodic sync.

[Benchmark methodology](BENCHMARKS.md) · [324 archived trials](docs/evidence/phase8/BENCHMARK_RESULTS.csv) · [Reproduction steps](BENCHMARKS.md#reproduce)

## Agent memory lab

Open the [Memory Lab](https://raja-fluxdb.duckdns.org/agents/), save a short test task, reload the page and select **Read back** before it expires. The checkpoint shares the playground session. Direct storage controls work without a model key.

Optional chat sends messages and checkpoint results to your selected model provider. Provider fees may apply. Review proposed writes before approving them. See the [handoff and privacy guide](docs/AGENT_MEMORY.md).

## Try the playground

From the repository root on Linux, install Docker Engine, Docker Compose 2.24.4+, OpenSSL and Python 3.10+. Then start the local HTTPS demo.

```sh
bash scripts/playground.sh up
```

Compare the printed SHA-256 fingerprint with the self-signed certificate before opening the [local terminal](https://127.0.0.1:8443/#play). Run the counter example above or follow the built-in tutorial.

Stop the demo with `bash scripts/playground.sh down`. The helper preserves its volume. The [demo guide](docs/phase9/DEMO_GUIDE.md) covers certificates, quotas and alternatives.

## Inside one request

```mermaid
flowchart LR
  Browser -->|HTTPS| Proxy[nginx] --> Adapter[Session adapter] -->|Bearer| API[HTTP gateway]
  API --> Listener
  Client[Trusted TCP client] --> Listener[Shared listener]
  Listener --> Worker[epoll worker] --> Parser[RESP or inline] --> Shard[Key shard]
  Shard -->|mutation| Journal[Ordered WAL]
  Journal --> Disk[(Persistent volume)]
  Shard -->|checkpoint| Disk
  Replica[Read-only replica] -->|pull SYNC| Listener
```

1. A worker accepts a non-blocking socket and buffers partial frames. It processes a bounded pipeline, then drains replies in order.
2. A key hash selects a mutex-protected map, deadline index and LRU list. Reads refresh recency. Writes plan evictions and log the complete mutation before publishing it in memory.
3. A checkpoint locks all shards. Restart checks the database identity, loads a validated snapshot and applies later WAL frames. The default periodic flush can lose recent acknowledgements after machine failure.
4. A follower polls for changes. It validates the source epoch and revision, stages affected shards and publishes them together. It may serve stale reads. There is no automatic failover.

[Request and failure paths](ARCHITECTURE.md) · [Source](src/) · [Testing](TESTING.md)

## Native build and CLI

Install a C++20 compiler, CMake 3.16+, Python 3.10+ and Linux development headers. On Ubuntu, install `build-essential cmake python3`. Use a fresh directory for disposable data.

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j2
(cd build && ctest --output-on-failure)
export DATA_DIR="$(mktemp -d)"
BIND=127.0.0.1 ./build/fluxdb
```

In a second terminal run `python3 flux.py PING` or start the interactive client with `python3 flux.py`. The native port defaults to loopback 6380. Keep it private. To test recovery, stop the server with Ctrl+C and start it again from the same shell with the same `DATA_DIR`.

- **Strings** — `SET key value [EX seconds]` replaces the value and deadline. `GET key` returns a bulk string or nil. `DEL key` and `EXISTS key` return 0 or 1.
- **Counters and time** — `INCR key` increments a signed 64-bit integer and preserves an existing TTL. `TTL key` returns whole seconds, −1 for persistent and −2 for missing. Standalone EXPIRE is unsupported.
- **Operations** — `PING`, `INFO` and primary-only `SAVE`. SYNC is a trusted replication operation. Browser HELP and CLEAR run locally. The demo applies an automatic expiry of at most 120 seconds.

## Private HTTP gateway

This is a separate Compose project from the playground. On a fresh checkout generate credentials once. If the playground already created the secrets directory, use the dedicated subdirectory below. Never replace existing keys.

```sh
mkdir -p -m 700 secrets
python3 scripts/make_secrets.py secrets/operator
export READ_FILE="$PWD/secrets/operator/read" WRITE_FILE="$PWD/secrets/operator/write"
docker compose -p fluxoperator up --build -d --wait
base=http://127.0.0.1:8080
auth() { printf 'Authorization: Bearer %s\n' "$(cat "secrets/operator/$1")"; }
curl -fsS "$base/ready"
auth write | curl -fsS -H @- -X PUT --data-binary 'Saturn' "$base/v1/keys/planet?ex=120"
auth read | curl -fsS -H @- "$base/v1/keys/planet"
auth write | curl -fsS -H @- -X DELETE "$base/v1/keys/planet"
docker compose -p fluxoperator down
```

If port 8080 is busy, export `WEB_PORT` before starting Compose and adjust the URL. GET /health reports liveness and /ready checks primary readiness in authenticated mode. Metrics require a read credential. The demo proxy exposes neither endpoint.

## Configuration and verification

Native defaults are 4 WORKERS, 16 SHARDS, MAX_BYTES=67108864, SYNC=everysec and SNAPSHOT_SEC=300. MAX_BYTES is a logical budget divided between shards. DATA_DIR selects storage. Pin EXPECTED_DB_ID on subsequent starts. [All settings and permissions](docs/SECURITY_CONFIGURATION.md) · [Docker profiles](DEPLOYMENT.md).

[GitHub Actions](https://github.com/Raja-89/FluxDB/actions/workflows/test.yml) runs seven checks covering GCC release and debug builds, Clang, ASan/UBSan, TSan, static analysis and Docker Compose.

Run `python3 scripts/verify-evidence.py` to recompute the Phase 8 results offline. Use [the benchmark recipe](BENCHMARKS.md#reproduce) for fresh measurements and [the test guide](TESTING.md) for sanitizers, HTTPS and recovery.

## Scope and next work

Trusted native networking, one primary, checkpoint pauses, asynchronous lag and variable tail latency bound the design. The next useful experiments are profiling slow writes, reducing checkpoint stalls and measuring replica staging memory on the intended host. See [limitations](LIMITATIONS.md), [change history](CHANGELOG.md) and [contribution guidance](CONTRIBUTING.md). No project-wide open-source license has been granted. Bundled fonts retain their [Inter](demo/inter-LICENSE) and [JetBrains Mono](demo/jetbrains-mono-LICENSE) licenses.

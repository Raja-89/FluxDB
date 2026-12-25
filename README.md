<p align="center"><img src="demo/assets/logo.svg" width="62" alt=""></p>
<h1 align="center">FluxDB</h1>
<p align="center">A C++20 in-memory key-value database for Linux with a checksummed write-ahead log, snapshots and an asynchronous read-only replica.</p>
<p align="center"><a href="https://github.com/Raja-89/FluxDB/actions/workflows/test.yml"><img src="https://github.com/Raja-89/FluxDB/actions/workflows/test.yml/badge.svg?branch=main" alt="FluxDB verification on main"></a></p>
<p align="center"><a href="#try-the-playground">Run locally</a> · <a href="ARCHITECTURE.md">Architecture</a> · <a href="BENCHMARKS.md">Benchmarks</a> · <a href="ENGINEERING_CASE_STUDIES.md">Engineering decisions</a> · <a href="LIMITATIONS.md">Limits</a></p>

![FluxDB playground with a completed live counter tutorial](docs/images/terminal.png)

**One primary, 16 in-process shards by default.** Each connection stays with one epoll worker. Writes to different shards can prepare in parallel, then pass through one ordered journal. The [recovery case study](ENGINEERING_CASE_STUDIES.md#7-when-a-length-field-lost-acknowledged-writes) explains why a damaged length field once put later writes at risk.

**Historical Linux loopback results** · [Method and raw trials](BENCHMARKS.md)

- **90,000 operations/s offered** passed five separate one-minute trials at 80% reads. Median trial P99 was **157 µs** and P99.9 was **11.745 ms**. One trial at 70k missed the gate.
- **793,895 commands/s** was the median of five two-second runs with 32 commands per pipeline. This is a separate throughput test.
- **1 million keys** were read back after both WAL and snapshot recovery in the capacity study.

No hosted demo is advertised. The [verified CI run](https://github.com/Raja-89/FluxDB/actions/runs/51662231502) covered seven jobs on commit 2735bc6. The database is intended for private demonstrations with synthetic data.

## Agent memory lab

Open **/agents/** on the playground host to save an expiring task, reload and ask a second browser agent to resume it. Direct storage controls need no key. Chat uses a visitor-selected model provider. See the [handoff demo and verification guide](docs/AGENT_MEMORY.md).

## Try the playground

From a fresh checkout on Linux with Docker Engine, Compose 2.24.4+, OpenSSL and Python 3.10+:

```sh
bash scripts/playground.sh up
```

Compare the printed SHA-256 fingerprint with the self-signed certificate before opening [the local playground](https://127.0.0.1:8443). Choose **Playground**, run the tutorial, then open **Key explorer** and **Shards**. The primary reports the shard for each session-prefixed key. Activity measures browser round trips. Benchmarks use archived data. Recovery and replication animations are educational simulations.

```text
SET username Raja
GET username
SET counter 0 EX 60
INCR counter
TTL counter
```

Stop with `bash scripts/playground.sh down`. The helper preserves its volume. The [demo guide](docs/phase9/DEMO_GUIDE.md) covers certificates, quotas and alternatives.

<details><summary>More screenshots from the local HTTPS build</summary>

![Session keys distributed across sixteen shards](docs/images/shards.png)
<img src="docs/images/home-390.png" width="310" alt="Mobile view of the project overview">

</details>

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
ctest --test-dir build --output-on-failure
DATA_DIR="$(mktemp -d)" ./build/fluxdb
```

In a second terminal run `python3 flux.py PING` or start the interactive client with `python3 flux.py`. The native port defaults to loopback 6380. Keep it private.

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

Use a free port or set WEB_PORT and adjust the URL. GET /health reports liveness and /ready checks primary readiness in authenticated mode. Metrics require a read credential. The demo proxy exposes neither endpoint.

## Configuration and verification

Native defaults are 4 WORKERS, 16 SHARDS, MAX_BYTES=67108864, SYNC=everysec and SNAPSHOT_SEC=300. MAX_BYTES is a logical budget divided between shards. DATA_DIR selects storage. Pin EXPECTED_DB_ID on subsequent starts. [All settings and permissions](docs/SECURITY_CONFIGURATION.md) · [Docker profiles](DEPLOYMENT.md).

Run `python3 scripts/verify-evidence.py` to recompute archived headlines offline. Use [the benchmark recipe](BENCHMARKS.md#reproduce) for fresh measurements and [the test guide](TESTING.md) for sanitizers, HTTPS and recovery.

## Scope and next work

Trusted native networking, one primary, checkpoint pauses, asynchronous lag and variable tail latency bound the design. The next useful experiments are profiling slow writes, reducing checkpoint stalls and measuring replica staging memory on the intended host. See [limitations](LIMITATIONS.md), [change history](CHANGELOG.md) and [contribution guidance](CONTRIBUTING.md). No project-wide open-source license has been granted. Bundled fonts retain their [Inter](demo/inter-LICENSE) and [JetBrains Mono](demo/jetbrains-mono-LICENSE) licenses.

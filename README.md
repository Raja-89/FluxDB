# FluxDB

A C++20 key-value database for Linux. Follow a request from a nonblocking TCP socket through a sharded in-memory cache, a checksummed write-ahead log and a read-only asynchronous replica. The project includes an authenticated HTTP gateway, an isolated TLS playground and repeatable recovery and performance tests.

**0.8.0 · Private staging candidate.** Use synthetic data. The native protocol trusts its network. There is no automatic failover, consensus or public database listener in the default Compose setup.

## Phase 10 private deployment rehearsal

Start with the [cloud guide](docs/phase10/CLOUD_DEPLOYMENT.md). It builds a private lite or full profile, pins the database identity and keeps operator state outside the checkout. The [release gates](docs/phase10/DEPLOYMENT_CHECKLIST.md), [hosting comparison](docs/phase10/HOSTING_COMPARISON.md) and [rollback procedure](docs/phase10/ROLLBACK.md) cover the steps before public access. No public deployment is approved.

## Phase 9 browser playground

On Linux with Python 3.10+, OpenSSL, Docker Engine and Compose 2.24.4+, run `bash scripts/playground.sh up` from this checkout. Verify the printed local certificate fingerprint and open [the HTTPS playground](https://127.0.0.1:8443). Use `bash scripts/playground.sh down` to stop it. The helper uses its own project, image, credentials and volume. No frontend build step is required.

[Demo guide](docs/phase9/DEMO_GUIDE.md) · [Architecture](docs/phase9/FRONTEND_ARCHITECTURE.md) · [Checks](docs/phase9/FRONTEND_TEST_RESULTS.md) · [Limitations](docs/phase9/REMAINING_ISSUES.md)

## Try it on a trusted workstation

Use 64-bit Linux with Docker Engine, Compose 2.24.4+ and Python 3.10+. Run from a fresh checkout. The first command creates local files and refuses to replace an existing secrets directory.

```sh
python3 scripts/make_secrets.py
docker compose up --build -d --wait
curl -fsS http://127.0.0.1:8080/ready
docker compose exec primary python flux.py INFO
```

Open [the local dashboard](http://127.0.0.1:8080/) and use **Connect with read token** with the contents of secrets/read. The browser keeps the credential in memory. Record the primary db_id externally and set EXPECTED_DB_ID to it before subsequent starts. To stop and keep the volume, run docker compose down. For disposable automated HTTPS verification run bash scripts/demo-smoke.sh. See [the private preview plan](docs/DEPLOYMENT_GUIDE.md) for the recruiter-facing interface.

### HTTP example

Pass an authorization header through standard input so the credential stays out of process arguments. The gateway accepts raw bytes. These example keys expire automatically.

```sh
base=http://127.0.0.1:8080
auth() { printf 'Authorization: Bearer %s\n' "$(cat "secrets/$1")"; }
auth write | curl -fsS -H @- -X PUT --data-binary 'Saturn' "$base/v1/keys/planet?ex=120"
auth read | curl -fsS -H @- "$base/v1/keys/planet"
auth write | curl -fsS -H @- -X DELETE "$base/v1/keys/planet"
auth read | curl -fsS -H @- "$base/metrics"
```

GET /health checks gateway liveness. GET /ready requires a recovered primary with the correct identity. GET /info, /stats and /metrics require at least a read credential. Administrative commands stay on the trusted native network.

## Architecture

```mermaid
flowchart LR
  Browser -->|optional HTTPS| Proxy[Nginx]
  Proxy --> Adapter[Session adapter]
  Adapter -->|fixed samples only| Gateway[Python gateway]
  Operator -->|loopback and bearer token| Gateway
  subgraph Storage[Private storage network]
    Gateway --> Primary[C++ primary]
    Replica[Read-only replica] -->|pull SYNC| Primary
    Primary --> Disk[(Snapshot + WAL + manifest)]
  end
  Grafana --> Prometheus
  Prometheus -->|authenticated scrape| Gateway
```

### Request lifecycle

```mermaid
flowchart LR
  Socket[Shared listener] --> Worker[epoll worker]
  Worker --> Parse[Bounded parser]
  Parse --> Lock[Lock key shard]
  Lock -->|read| Lookup[Check expiry and LRU]
  Lock -->|write| Plan[Plan mutation and evictions]
  Plan --> Journal[Append WAL and apply sync policy]
  Journal --> Publish[Update memory]
  Lookup --> Reply[Ordered response]
  Publish --> Reply
  Reply -->|drain before reading| Worker
```

One worker owns each connection. A bounded dispatch pass preserves pipeline order. A shard holds a mutex, hash table, recency list and deadline index. A 100 ms sweep supplements expiry on access. The logical charge is 256 bytes plus three times key length plus value length. A hot shard can evict while other shards still have room. Committed changes serialize through the journal. Full checkpoints lock all shards and can pause requests.

### Recovery

```mermaid
flowchart TD
  Start[Acquire directory lock] --> Identity{Validate manifest and pin}
  Identity -->|mismatch or missing required file| Stop[Refuse readiness and preserve evidence]
  Identity -->|match| Image[Verify snapshot identity and generation]
  Image --> Frames[Check WAL headers, order and payloads]
  Frames -->|corruption| Stop
  Frames -->|complete records| Replay[Apply and check shard capacity]
  Replay --> Rotate[Finish interrupted rotation or trim recognized incomplete append]
  Rotate --> Ready[Start request workers]
```

A blank unpinned directory initializes automatically. A standalone snapshot import receives a new ID. A valid legacy directory converts in place. Preserve a complete stopped backup before conversion. Independent framing and payload checksums detect accidental changes. A missing suffix at an exact record boundary may be undetectable. Per-write synchronization is available with SYNC=always. Default everysec can lose recent acknowledgements after machine failure.

### Replication

```mermaid
sequenceDiagram
  participant R as Replica
  participant P as Primary
  R->>P: SYNC epoch revision V2
  alt Same epoch and retained history
    P-->>R: Ordered delta groups with starting revision
  else New primary or history missed
    P-->>R: Complete checksummed image
  end
  R->>R: Validate, stage and publish with revision
  R->>P: Poll again after 200 ms
```

The follower refuses writes, rejects regressive or malformed updates and retries with a full image after failure. Reads fail before initialization and after five seconds without a fresh heartbeat. Prior reads can be stale. History is limited to 16,384 changes or 8 MiB. Keep sharding, memory configuration and versions matched. Staging can temporarily duplicate data.

## Native build and test

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j2
ctest --test-dir build --output-on-failure
DATA_DIR="$(mktemp -d)" ./build/fluxdb
```

From another terminal run python3 flux.py PING or python3 flux.py for the interactive shell. Quoted inline commands and binary-safe RESP2 arrays support PING, INFO, SET key value [EX seconds], GET, DEL, EXISTS, TTL, INCR and SAVE. SYNC is reserved for trusted replication. TTL returns -2 for missing and -1 for persistent keys. INCR preserves deadlines and checks signed 64-bit overflow. The service implements a subset of Redis semantics.

For explicit loopback development against the native process run FLUX_DEV=1 python3 api.py. This bypasses gateway authentication and retains the legacy dependency-aware health check. Never run this on a shared or exposed host.

## Operator references

- [Settings and access control](docs/SECURITY_CONFIGURATION.md) documents configuration defaults, limits, credentials and remaining trust boundaries.
- [Backup and restore](docs/BACKUP_AND_RESTORE.md) covers offline verification, new-directory restore, rollback and acknowledged-write loss windows.
- [Monitoring](docs/MONITORING_GUIDE.md) covers the optional private Prometheus and Grafana services, dashboards and metric semantics.
- [CI and reproduction](docs/CI_CD_GUIDE.md) covers native builds, sanitizers, long runs and disposable Compose tests.
- [Measured performance](docs/MEASUREMENTS.md) separates offered load, achieved throughput, tail latency, capacity and repeatability.
- [Change log](CHANGELOG.md) explains release and compatibility policy.

## Contributing and roadmap

Reproduce an issue with synthetic data and include the build, configuration, expected output and smallest failing case. Keep corrections focused. Add a regression, run CTest and check diagnostics before proposing changes. Keep benchmarks independent of correctness tests. Never include real credentials, volumes or private traces. Next priorities are replica memory bounds, checkpoint pauses, more fault-path coverage, target-host failure drills and authenticated native peer transport.

## Selected measurements

The final Linux Release build passed five 60-second scheduled trials at 90,000 commands/s with a 157 µs median trial p99. One 70k trial and one 100k trial missed the same 5 ms threshold. The [measurement notes](docs/MEASUREMENTS.md) include workload settings, observed regressions and why this is not an SLA. Separate checks exercised one million keys and 10,000 idle connections. The C++ coverage run reached 95.0% of lines and 64.3% of branches.

![Phase 7 and 8 throughput by pipeline depth](docs/charts/pipeline.png)

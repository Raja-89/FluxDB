# FluxDB

A Linux C++20 key-value database with a terminal client, a durable primary, a read-only replica and a live monitor. The server uses POSIX sockets and the C++ standard library. Python powers the CLI and the optional HTTP gateway.

## Phase 7 compatibility

**Copy the complete stopped data directory before upgrading.** The first successful open of an intact legacy snapshot or WAL converts it to the v2 format in place. Keep an untouched backup for rollback. A pre-v2 binary cannot read the new format. Never open live user data as a test fixture.

A primary initializes a fresh directory automatically. Once initialized, the directory must contain flux.meta, flux.snap and flux.wal. The manifest stores an identity and checkpoint generation. To detect a completely empty or incorrect mount, record the primary's INFO db_id outside the volume, then set EXPECTED_DB_ID to that UUID on later starts. Compose forwards this variable to the primary. With a pinned ID, startup refuses uninitialized storage and mismatches. The server cannot infer the identity of a completely missing directory when the pin is unset. A standalone snapshot imported into an empty directory receives a new identity. Re-pin it only after verifying the restored dataset. Match the primary and replica software versions. New replicas use the v2 SYNC handshake.

If recovery reports a damaged record, stop and preserve the entire directory. Work from copies. Restore a verified backup into a fresh directory or recover the exact missing files from the same consistent generation. Do not remove the manifest or manually shorten the live log. The server rejects ambiguous legacy damage. Valid v2 records protect header and payload independently and include the database identity, generation and ordered record number. Checksums detect accidental changes, not deliberate tampering. Removal of a whole suffix at a valid frame boundary can be indistinguishable from a shorter log.

## Run the full stack

From the extracted FluxDB folder, with Docker Engine and recent Docker Compose installed, run

```sh
docker compose up --build -d --wait
docker compose ps
docker compose exec primary python flux.py
```

Try these commands at the FluxDB prompt. Use `quit` to leave.

```text
SET name "Raja"
GET name
SET balance 5000
INCR balance
SET session "active" EX 60
TTL session
EXISTS name
DEL name
INFO
SAVE
quit
```

The increment returns 5001. Open [the dashboard](http://127.0.0.1:8080/) to see activity, hit rate, storage, evictions and replica status. From the host you can also run `python3 flux.py` or `python3 flux.py --port 6381 GET balance`. The latter reads from the replica and can lag behind a write.

```sh
curl -fsS -X PUT --data-binary 'active' 'http://127.0.0.1:8080/v1/keys/session?ex=60'
curl -fsS http://127.0.0.1:8080/v1/keys/session
curl -fsS -X DELETE http://127.0.0.1:8080/v1/keys/session
curl -fsS http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/stats
curl -fsS http://127.0.0.1:8080/metrics
```

PUT takes a raw body with Content-Length. Key and body together may occupy up to 1,000,000 bytes. Percent-encode keys in URLs. GET returns raw bytes or HTTP 404. DELETE returns a count. The metrics endpoint serves Prometheus text format. The dashboard polls JSON once per second and keeps a minute of samples in the browser.

Stop with `docker compose down`. The named primary volume survives. **Adding -v deletes stored data.** Use `docker compose logs --tail 100` to diagnose startup issues. If a published port is taken, set FLUX_PORT, REPLICA_PORT or WEB_PORT in a local .env file. Defaults are 6380, 6381 and 8080.

## Deployment boundary

Use on a trusted Linux host. Compose restricts published ports to loopback and uses unprivileged containers with read-only root filesystems. For remote access use an SSH tunnel, for example `ssh -L 8080:127.0.0.1:8080 -L 6380:127.0.0.1:6380 user@host`. Keep untrusted clients off the Docker network. TCP and HTTP lack authentication, authorization and TLS. Any reachable TCP client can read all data via SYNC or trigger a blocking SAVE. The standard-library HTTP gateway is intended for modest internal traffic. Add access controls, rate limits and TLS before considering broader use.

The replica is asynchronous and rebuilds from the primary. There is no automatic promotion, quorum or independent replica backup. Keep external backups. To back up a Compose installation, stop writes, run `docker compose exec -T primary python flux.py SAVE`, then `docker compose cp primary:/data/flux.snap ./backup.snap`. Resume writes once the copy finishes. Restore into a fresh empty data directory by copying the file as flux.snap with read access for the database user. Start a separate instance, verify keys and TTLs, then switch clients. Never combine an unrelated WAL with a snapshot.

## Native development

Linux, CMake 3.16+, GCC 12+ and Python 3.10+ suffice. No pip packages are required. Stop Compose first if using the default ports.

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DBENCHMARK_BASELINES=ON
cmake --build build -j2
ctest --test-dir build --output-on-failure
./build/fluxdb
```

In additional terminals run any of the following from this folder.

```sh
PORT=6381 DATA_DIR=data/replica PRIMARY=127.0.0.1 ./build/fluxdb
python3 api.py
python3 flux.py
```

Native API defaults to monitoring the primary alone. For combined replica metrics use a separate host at the same DB_PORT as the primary and set REPLICA_HOST, as in Compose. SIGINT and SIGTERM drain worker threads and synchronize the log. The primary locks its data directory and WAL. A second independent listener on the same address is refused. Linux procfs must supply /proc/sys/kernel/random/uuid.

## Implementation by phase

1. **Core** — src/common.hpp parses quoted inline commands and binary-safe RESP2 arrays of bulk strings. Commands are case-insensitive. One key per operation, 1 MiB per frame. PING, INFO and SAVE complement the commands above. TTL returns -2 for absent keys and -1 for persistent keys. INCR preserves expiry and checks signed 64-bit overflow. This is a Redis-inspired subset.
2. **Networking** — src/main.cpp runs a fixed pool of epoll workers accepting connections from a single process-owned listener. Each owns its connections and sends each pipeline in order, pausing reads during backpressure. Idle connections close after about five minutes.
3. **Caching** — src/store.hpp uses one mutex, hash table, LRU list and ordered expiration index per shard. An overwrite removes its previous timer. A 100 ms sweep supplements lazy expiry. The per-shard budget charges 256 bytes plus three times key length plus value length. Hot shards evict locally. Allocator overhead, network buffers, snapshots and replication require additional memory.
4. **Persistence** — src/journal.hpp appends checksummed absolute changes, including evictions, before applying mutations. Absolute Unix millisecond deadlines survive restarts. SAVE locks all shards, syncs a temporary file, atomically replaces the snapshot, syncs the directory and truncates the WAL. A newer valid snapshot covers the old generation during interrupted rotation. Startup completes the rotation before accepting commands. Recovery rejects mismatched identities, generations, sequence gaps and checksum failures. It trims an incomplete final append only after validating prior records. Snapshotting pauses requests and can temporarily consume several times the dataset size. Monitor disk space for log growth.
5. **Replication** — the replica polls every 200 ms. A primary process identifier and revision select incremental updates from up to 16,384 records or 8 MiB of history. A new primary or missed history triggers a full copy. Replica reads fail before initialization and after five seconds without sync. Keep clocks synchronized. The dashboard compares sampled offsets, which reset on primary restart. Check heartbeat age alongside lag.
6. **Operations** — api.py, web/, compose.yaml, tests/ and tools/ contain monitoring, deployment, recovery tests and repeatable benchmarks. See [measurement notes](BENCHMARKS.md).
7. **Reliability** — tests/reliability.cpp checks individual header byte changes, complete and torn records, legacy migration, missing or mismatched files, interrupted checkpoint publication, replica revision ordering and rollback after invalid input. Replica updates carry a checksum, starting revision and one group per mutation. Full images and affected delta shards are staged before publication. This requires extra memory and can temporarily delay replica reads. Failed synchronization forces a full refresh.

## Configuration

Native environment defaults are BIND=127.0.0.1, PORT=6380, DATA_DIR=data, WORKERS=4, MAX_CLIENTS=12000, SHARDS=16, MAX_BYTES=67108864, SNAPSHOT_SEC=300 and SYNC=everysec. Set PRIMARY to an upstream hostname to run a replica. PRIMARY_PORT defaults to 6380. Match memory and sharding settings across nodes. Lowering capacity can prevent recovery if a shard no longer fits.

Compose forwards MAX_BYTES, SNAPSHOT_SEC and SYNC to the primary. Use 0 to disable automatic snapshots. With everysec, a machine crash can lose recent writes since the last successful sync, usually about a second. With always, each mutation waits for fdatasync. With os, the OS controls background flushing. SAVE and graceful shutdown still force a sync. The native gateway accepts HTTP_BIND, HTTP_PORT, DB_HOST and DB_PORT.

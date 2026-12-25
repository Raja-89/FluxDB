# Architecture · tracing a write

Consider `SET session:42 ready EX 60`. A client sees one response. Inside FluxDB, the socket, key, log and replica have different ownership and timing rules.

```mermaid
sequenceDiagram
  participant C as Client
  participant W as Socket owner
  participant S as Shard
  participant J as Journal
  participant R as Replica
  C->>W: Bytes, possibly a partial request
  W->>S: Dispatch one complete SET
  S->>S: Expire, budget and select victims
  S->>J: Append victims and value in a frame
  J->>J: Flush now if always
  J-->>S: Revision recorded
  S->>S: Apply mutation and release lock
  S-->>W: OK
  W-->>C: Drain reply in order
  R->>J: Periodic pull via primary
  J-->>R: Delta or full image
  R->>R: Validate, stage and publish
```

The final exchange can overlap earlier work. The reply never waits for a replica acknowledgement.

## Socket ownership and backpressure

[main.cpp](src/main.cpp) creates one listener. Each worker registers it with its own level-triggered epoll instance and keeps a thread-local map of accepted descriptors to Client objects. A wakeup returns up to 128 events. An accept pass handles up to 64 sockets. Shared connection counters enforce admission. Readiness permits an attempt, not a guarantee of useful bytes.

Client::handle accumulates TCP fragments. [parse](src/common.hpp) recognizes inline tokens or RESP arrays. Incomplete input stays buffered. Client::process consumes only complete frames, limits work per pass and reserves reply space before executing a write. A large pending reply switches interest to EPOLLOUT. The saved sent offset prevents retransmitting an already written prefix. After draining, the owner processes buffered requests without requiring another read event. Elapsed-time deadlines use a monotonic clock. Malformed input produces an error and closes after the reply.

## Storage invariants

[Store::execute](src/store.hpp) hashes a key modulo shard count. All keys in one shard share its mutex, hash map, list, deadline multimap and byte counter. An entry holds its value and iterators into secondary indexes. Shard::erase removes index nodes with the row. Shard::put maintains accounting. A successful lookup moves its list node to the front. A deadline is an absolute timestamp, so wall-clock changes matter. Both the access path and a roughly 100 ms maintenance sweep expire entries.

Each shard receives an equal budget. Charge = 256 + 3 × key bytes + value bytes. This estimates bookkeeping, not actual allocator or process cost. An oversized entry fails before victims are removed. Otherwise the engine chooses least-recently-used victims, skipping the replaced key. Victim tombstones and the new value share one journal change. The replica follows primary eviction decisions even when its own read order differs.

Independent shard locks shorten the shared path. All writers still serialize their append through Journal::guard. Single-key INCR holds the shard lock across lookup, checked arithmetic, logging and replacement. An ordered pipeline has no rollback or multi-key isolation. Store::freeze takes every shard lock in a fixed order. Checkpoints and full image generation can block unrelated keys.

## Disk protocol

[Journal](src/journal.hpp) locks the directory and validates flux.meta, flux.snap and flux.wal. An empty unpinned directory initializes automatically. An expected UUID protects against starting on an empty or foreign volume. A standalone snapshot import creates a new identity. Keep an offline copy before legacy conversion.

A v2 frame carries payload length, payload checksum, version, database UUID, generation, sequence and a separate checksum of the header. Sequence zero identifies a snapshot. Recovery verifies framing before trusting a length. It rejects mismatched identities, wrong generations, gaps and bad checksums. Only a recognized incomplete log tail is eligible for truncation after validation. Offline --verify requires complete, checkpoint-consistent files and performs no repair. Checksums detect accidental damage and do not authenticate a malicious writer.

Checkpoint publication writes and syncs a temporary image, renames it and syncs the directory. It then truncates and syncs the WAL before publishing the new manifest. A verified image one generation ahead indicates interrupted rotation. Recovery avoids reapplying old changes already in that image. Corruption and clean removal of an entire suffix are different problems. A sequence check alone cannot detect all missing suffixes.

## Replication boundary

[replicate](src/main.cpp) periodically requests SYNC with a process epoch, applied offset and protocol V2. [Store::changes](src/store.hpp) returns retained groups only for a compatible epoch and offset. History is bounded by 16,384 mutations and 8 MiB. Otherwise the primary freezes the shards and sends an image. WAL sequence, runtime replication revision and persistent database identity serve distinct purposes.

Store::receive serializes receivers, checks the envelope, rejects retired epochs and validates the delta base and group count. A full image is decoded off to the side. A delta copies only touched shards while holding a stable view. Validation precedes container swaps under the shard locks. A rejected update cannot expose a partially applied group. This guarantee covers one publication, not a client's sequence of separate reads.

Pulls normally sleep 200 ms. After failure the worker clears the token to request a full image and adds a 500 ms delay. Data reads fail before initialization and when the heartbeat is over five seconds old. Within that window a replica can be stale. The system supplies neither quorum commits nor automatic promotion.

## HTTP and deployment

[api.py](api.py) validates bearer roles, applies admission limits and uses [flux.py](flux.py) for native requests. The [session adapter](demo/app.py) keeps the write credential on the server and translates a bounded command vocabulary. Public-facing diagrams simulate restart and replica control. The live explorer uses the session's own index. See [frontend architecture](docs/phase9/FRONTEND_ARCHITECTURE.md) and [deployment](DEPLOYMENT.md).

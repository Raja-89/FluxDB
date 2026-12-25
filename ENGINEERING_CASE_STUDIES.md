# Fifteen engineering decisions in FluxDB

These studies distinguish observations from explanations that still need a controlled experiment. Unless labelled otherwise, measurements are historical Phase 8 loopback results. [Methods and controls](BENCHMARKS.md) · [Trials](docs/evidence/phase8/BENCHMARK_RESULTS.csv) · [Test ledger](docs/evidence/phase8/TEST_CASES.csv).

## 1. Choosing epoll for mostly quiet connections

A server that waits in recv on one client can leave ready peers waiting. The useful unit of scheduling is a ready socket. In [worker](src/main.cpp) each thread registers a shared listener and its own clients with level-triggered epoll. It can sleep while no descriptor is ready. Accepted sockets are non-blocking even when an event has already arrived.

The trade is Linux-specific code and explicit per-client state. The [idle harness](tools/bench.py) held 10,000 sockets in each of ten [runs](docs/evidence/phase8/capacity/). The first Phase 8 run peaked at 5.7 MiB in the server. That verifies occupancy, not service time under a simultaneous wakeup. Next, wake increasing fractions of those connections and measure fairness and scheduler delay.

## 2. Comparing three connection models

The question was whether event dispatch justified more code. A blocking loop is simple but a slow request can occupy the accept path. A thread per client isolates blocking calls but consumes stacks and scheduler work. [Test transports](tools/baseline.cpp) and [Client::handle](src/main.cpp) exposed the same command engine to a Python batch client.

The [early study](docs/HISTORICAL_BASELINE.md) issued 128,000 mixed commands. Blocking, thread-per-client and one epoll worker delivered 489,325, 506,814 and 529,369 commands/s. Blocking had the best batch P99 at 1.417 ms. The baselines omit maintenance work. No universal winner follows. Repeat with persistent clients and deliberately slow readers at matched memory limits.

## 3. Why more workers initially failed to help

On one shard the early benchmark fell from 529,369 commands/s with one worker to 518,869 with four. [worker](src/main.cpp) parallelizes socket handling, but [Store::execute](src/store.hpp) still locks a shard, and every writer enters [Journal::commit](src/journal.hpp). More runnable threads can add scheduling and lock costs without increasing useful concurrency.

To test the hypothesis, hold key distribution and client count constant and vary workers and shards independently. The later 32-client worker sweep measured 85,776, 99,664, 99,973 and 95,227 commands/s at one, two, four and eight workers. This is a different workload. More workers cost CPU and memory. Next collect per-lock wait distributions before attributing the plateau to one lock.

## 4. Partitioning the storage lock

Unrelated keys originally competed for one lock. [Store::shard and Shard](src/store.hpp) map each key to a mutex, map, recency list and expiry index. The same shard lock protects the entire INCR read-modify-write. Per-shard budgeting removes a global LRU lock but can leave unused space on a cold shard.

In the early four-worker study, moving from one to sixteen shards raised observed throughput from 518,869 to 570,854 commands/s. [C02](docs/evidence/phase8/race-release.jsonl) separately verified 100,000 increments from 100 clients and a final value of 100,000. A single hot key remains serialized. Next contrast uniform, skewed and single-key traffic while recording per-shard occupancy.

## 5. Pipelining without reordering replies

One outstanding command per round trip leaves time in transport and scheduling. [Client::process](src/main.cpp) walks complete frames in order and accumulates replies up to bounded limits. Client::handle retains a send cursor and resumes buffered input after output drains. Deferring a potentially large reply before dispatch avoids retrying a mutation.

Run the [driver](qa/benchmarks/driver.cpp) at depths 1, 8 and 32. Five short Phase 8 medians reached 125,471, 641,383 and 793,895 commands/s. Batch P99 rose from 133 to 839 µs. A pipeline can delay a small command behind a large response and provides no transaction boundary. Next mix depth-32 senders with interactive clients and track the latter's P99.

## 6. Choosing the acknowledgement boundary

An append returning successfully can leave data in the OS page cache. [Journal::commit and sync](src/journal.hpp) either call fdatasync inside each commit or leave flushing to the [maintenance loop](src/main.cpp) or OS. Waiting per write narrows the loss window but serializes storage waits inside the writer path.

The matched Phase 8 SET rates were 1,360/s with always and 106,625/s with everysec. In a separate 16,000-write [trace](docs/evidence/phase8/locks-server.log), always issued 16,002 sync calls versus two periodic calls. Counts include lifecycle work. A periodic tick is not a hard one-second bound. Next test group commit with explicit durable acknowledgement tracking and crash tests.

## 7. When a length field lost acknowledged writes

A damaged legacy length in the middle of a WAL could claim more bytes than remained. Recovery interpreted the record as a torn final append and truncated the file, discarding later acknowledged records. A checksum over only the payload could not validate the boundary used to read that payload.

[Journal::recover](src/journal.hpp) now rejects ambiguous legacy framing and checks initialized storage before tail repair. [G01 and G03](docs/evidence/phase8/phase7.jsonl) compare digests before and after rejection. The damaged v2 fixture stayed 235 bytes with identical hashes. G02 still imported three valid legacy records. Refusing service can require an operator restore, a safer failure than silent loss. Next preserve a larger corpus of real torn-write boundaries.

## 8. Protecting the record boundary in WAL v2

A parser must know whether it can trust a length before treating missing bytes as a partial payload. [frame, Journal::decode, headerPrefix and recover](src/journal.hpp) separate the header checksum from the payload checksum. The header binds length, payload checksum, format, identity, generation and sequence. Sequence zero belongs to snapshots.

Corrupt a middle length and compare hashes, then truncate valid prefixes and exercise offline verification. [G03](docs/evidence/phase8/phase7.jsonl) and [Y04](docs/evidence/phase8/limits.jsonl) passed. The cost is extra bytes, parsing and compatibility rules. Checksums are not authentication, and deleting complete final records can leave a valid prefix. Next evaluate an independently stored durable high-water mark and its write cost.

## 9. Preventing an empty mount from masquerading as recovery

A new directory and a lost volume can both look empty. [Journal::Journal](src/journal.hpp) locks the directory, reads flux.meta and compares its UUID against EXPECTED_DB_ID. The [deployment helper](scripts/cloud.sh) captures the first private initialization and pins subsequent boots. [Handler::route](api.py) checks primary identity for readiness.

[G04](docs/evidence/phase8/phase7.jsonl) rejected a foreign snapshot, a foreign WAL, a wrong identity and a blank pinned mount. The unpinned first boot still requires trustworthy operator intent. A standalone snapshot import intentionally creates a new identity. Next rehearse loss of the entire host with the identity held off-volume.

## 10. Separating epochs from revisions

A primary restart can reuse small numeric offsets. Comparing only the number could apply a new process's delta to an unrelated old state. [Store::changes and receive](src/store.hpp) combine the runtime epoch with the revision, validate the starting revision and number of groups, reject retired sources and require a full image when history is unavailable.

[Tests R04, R06 and R08](docs/evidence/phase8/cluster.jsonl) exercised restart, the 16,384-change window and the 8 MiB retention limit. The 25 visibility samples had a median of 199.145 ms. Polling limits connection complexity but introduces lag and full-copy bursts. Next measure catch-up during sustained history overflow.

## 11. Publishing a replica update atomically

Applying rows directly made a malformed last field dangerous because earlier rows could already be visible. [Store::receive](src/store.hpp) serializes receivers and stages complete images or copies of affected shards. It validates capacity and deadlines first. Shard::publish swaps containers under locks without moving their mutexes, then the receiver publishes the source, revision and heartbeat.

[U04 and U05](docs/evidence/phase8/fixture.log) rejected stale and partial input while preserving offset 2 and value two. The trade is additional memory and, for a delta, time holding all shard locks. This does not make separate client reads one snapshot. Next measure peak allocation and reader pause during the largest accepted update.

## 12. Trading replay work for checkpoint pauses

Reconstructing state from mutations repeats overwritten work. [Store::save](src/store.hpp) takes a coherent image. [Journal::checkpoint](src/journal.hpp) publishes the next generation before rotating the WAL and manifest. Recovery recognizes an image one generation ahead and avoids replaying already covered mutations.

At one million keys the [capacity runs](docs/evidence/phase8/capacity/) verified every value after both restarts. Medians were 926.518 ms from WAL and 538.933 ms from snapshot. The latter was 26.3% slower than the Phase 7 snapshot result. Freezing every shard is simple but interrupts service. Next separate read, decode, index construction and sync costs under controlled cache conditions.

## 13. Measuring the HTTP boundary

The HTTP benchmark pays for Python request handling, parsing, role checks in authenticated mode and socket establishment. [Handler::route](api.py) translates to [command](flux.py). The [HTTP client](qa/scripts/gateway.py) opens a connection per request, whereas the native driver keeps sockets open.

At four clients and 1,000 keys the gateway control yielded 109,919 TCP GET/s versus 2,647 development HTTP GET/s. A separate matched run measured 2,996 development and 2,935 authenticated HTTP GET/s. Neither isolates the cost of one header. The gateway earns a narrow authorization boundary. Next compare connection reuse while preserving timeout and response ownership invariants.

## 14. Explaining the P99.9 gap

A high median rate can coexist with long queueing bursts. The [scheduled driver](qa/benchmarks/driver.cpp) measures from intended arrival. In [five 90k trials](docs/evidence/phase8/SATURATION.csv), median trial P50, P95, P99 and P99.9 were 22, 37, 157 and 11,745 µs. One 100k trial reached 215,227 µs P99.

The host shared CPU between load generator and server. Scheduler delay, client backlog and storage stalls are plausible. Periodic checkpoints were disabled in this series, so they cannot be blamed for these spikes. Measuring from scheduled time captures queueing at the cost of mixing client and server effects. Next split hosts and correlate send lateness, lock waits, sync duration and server service time.

## 15. Deciding what success actually proves

[The Phase 8 ledger](docs/evidence/phase8/TEST_CASES.csv) records 156 passes, while [the churn exercise](docs/evidence/phase8/soak.jsonl) lasted 1,800.011 seconds. Neither tests operator mistakes, hostile native peers or quorum failover. The root constraint is a single primary with asynchronous replication and a trusted network.

[The deployment profiles](compose.cloud.yaml) bound resources, [the adapter](demo/app.py) isolates sessions and [offline verification](scripts/storage.py) protects restores. The [local HTTPS smoke](docs/evidence/phase10/load.json) completed 48 requests without errors. Single-host operation keeps costs low but shares one failure domain. Next require target-host restoration, verified external access controls and a defined recovery objective before revisiting the deployment verdict.

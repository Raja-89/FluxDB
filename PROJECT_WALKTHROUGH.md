# FluxDB · 2 minute 35 second recording script

Before recording, start the [private playground](docs/phase9/DEMO_GUIDE.md), verify the certificate, open a fresh browser context, close personal tabs and increase text size. Keep the terminal visible without showing shell history, tokens or local paths. Use only synthetic data. The narration below is a guide. Wait for each real reply.

## 0:00–0:15 · Overview

**Show** the local landing page and click Open playground.<br>
**Say** “FluxDB is a C++20 key-value database. I’ll trace a real write, show where the key lives and explain how the database recovers after a crash.”

## 0:15–0:45 · Real commands

**Type** these commands one at a time.

```text
PING
SET visits 0 EX 120
INCR visits
GET visits
TTL visits
```

**Say** “The browser talks to a restricted HTTPS adapter. Incrementing the counter preserves its deadline. The time beside each result includes the browser and gateway.”

## 0:45–1:05 · Storage

**Show** Key explorer, select visits, then Shards. Insert one sample.<br>
**Say** “The primary reports this shard for my session's full key. Each partition has its own lock, expiry index and recency list. These are partitions inside one process. All writes still share an ordered log.”

## 1:05–1:37 · Recovery case study

**Show** Architecture → WAL & recovery. Step through three keys, checkpoint, two updates, restart, load and replay.<br>
**Say** “This is an educational simulation. A damaged record length once looked like a torn append. Recovery could discard later writes. The revised format checks the header before trusting the size. I verified that a damaged middle record stops recovery and leaves the file unchanged.”

## 1:37–1:58 · Follower lag

**Show** Replication. Insert, pause pull, update, resume and catch up.<br>
**Say** “These simulated revisions show why a follower can lag. An invalid delta never replaces live state. If history is gone the replica needs a full copy. This design has no automatic promotion.”

## 1:58–2:23 · Measurement

**Show** Benchmarks → Pipeline depth, then Offered rate → P99 and P99.9.<br>
**Say** “The depth-32 figure comes from two-second local trials. For a separate one-minute experiment, 90,000 offered operations per second passed five runs. Median trial P99 was 157 microseconds, but P99.9 was nearly 12 milliseconds. I’d profile that gap next.”

## 2:23–2:35 · Close

**Show** the architecture diagram and test guide without exposing a private URL to unauthorized viewers.<br>
**Say** “The repository includes the workload driver, recovery tests and a reproducible local deployment. The project is designed for private demonstrations.”

If a request fails, pause and inspect the service. Do not overlay prerecorded successes or present the recovery controls as a real server restart.

# What the current design guarantees

**Suitable for** a supervised demonstration, single-node storage experiments, fault-injection exercises and discussion of systems trade-offs.

1. **One write authority.** The follower can lag and never votes on a write. It rejects old data reads after its freshness window. A failed primary interrupts writes. Promotion requires an operator, fencing and verification.
2. **Durability depends on policy.** Periodic sync can lose acknowledged writes after power loss. Per-write sync still depends on filesystem and device guarantees. A complete missing WAL suffix can escape detection. Checksums cannot prove authenticity.
3. **Resource limits are approximate.** Shards divide a logical budget evenly. One hot partition can evict while others have room. Allocator overhead, network buffers and staging are additional costs. Full images and checkpoints may stall workers.
4. **A trusted network is required.** Native peers have no built-in TLS or authentication. Demo cookies and process-local quotas are insufficient for hostile multi-tenant workloads. Session reset does not erase existing log or backup bytes.
5. **Evidence is bounded.** The C++ server implements a subset of Redis-style commands. Historical results are host-specific. A 30-minute exercise cannot establish long-term reliability. The test matrix does not establish a production latency objective, disaster tolerance or public cloud capacity.

## Next experiments, in order

Trace queue delay, lock waits and storage flushes alongside P99.9. Measure peak memory during full replica catch-up under a fixed container budget. Rehearse recovery and least-privilege access on the intended target with real alert delivery. Collect evidence before changing architecture.

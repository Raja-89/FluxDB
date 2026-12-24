# Resource plan

## Sizing decision

Use lite on a minimum practical 1 vCPU and 2 GiB RAM with 20 GB free disk on a 30–50 GB persistent SSD. Prefer 2 vCPUs and 4 GiB RAM for full. The proposed 1 OCPU / 6 GB Oracle system should start with lite to keep CPU headroom. Build on the target only during maintenance. Check memory during compilation or transfer a matching prebuilt image. The host used for these tests had 16 logical CPUs, 16,037,015,552 bytes RAM and x86-64 Linux. The proposed minima are planning estimates, not tested VM sizes.

## Local evidence

Five Phase 8 release capacity runs at one million keys with 16-byte values had median filled RSS 219,428 KiB, peak 276,496 KiB and restored RSS 218,132 KiB. The median WAL was 103,260,535 bytes and the snapshot 29,888,964 bytes. Median restarts took 926.518 ms from WAL and 538.933 ms with a snapshot. The peak exceeded steady RSS by about 56 MiB. These archival runs used a different memory budget. The portfolio configuration does not support one million keys.

Phase 10 sampled both stacks simultaneously using Docker stats. Four snapshots during a small HTTPS workload and concurrent UI checks gave these ranges. Sums exclude the kernel, Docker daemon, disk cache not charged by Docker stats and unrelated services.

- Lite used 35.39–36.25 MiB in the four samples and 47.46 MiB in the preceding reading. Aggregate sampled CPU ranged from 0.51% to 39.38% of one core.
- Full used 138.89–163.77 MiB in the four samples and 150.25 MiB before them. Aggregate sampled CPU ranged from 1.81% to 47.12% of one core.
- Prometheus plus Grafana accounted for 100.33–101.05 MiB during sampling. The mostly idle replica used 1.33–2.34 MiB. A larger dataset duplicates state and full synchronization needs temporary buffers. Allow the entire replica limit. The Phase 8 matched workload saw 5.7% lower primary throughput with a follower. A same-host follower adds no VM failure protection.

## Limits and traffic

The primary has 256 MiB and 1 CPU. API, adapter and proxy have 128, 96 and 64 MiB respectively and 0.5 CPU each. Lite sums to 544 MiB. Full adds 256 MiB for the replica and 384 MiB each for Grafana and Prometheus, each capped at 0.5 CPU. Full sums to 1,568 MiB. CPU limits can overlap. The engine has 8 MiB logical storage, 16 shards, 2 workers and 48 native clients. It can evict before key expiry. Persistent disk holds /data/live. Reserve 2 GB for logs, monitoring and checkpoint scratch, at least 5 GB free for builds and images, plus system space. Prometheus retention is three days or 512 MB, whichever limit applies first.

Plan for 100 visits/day, 20 app requests and about 0.5 MB transferred per visit, roughly 2,000 app requests/day and 1.5 GB/month before overhead. Budget 10 GB/month and 1–5 concurrent visitors, then review actual use. This is a scenario, not a forecast. Use 2 app requests/s per IP, burst 12, and 8/s total, burst 16. Static assets use separate 15/s and 48/s buckets. A shared campus IP can encounter throttling. Avoid placing an unconfigured forwarding proxy in front.

## Write growth

The full stack completed 48 HTTPS requests from two sessions in 26.31 s, 24 SET and 24 GET, zero errors. Client median was 6.21 ms, nearest-rank P95 24.79 ms, maximum 51.20 ms. This intentionally paced loopback check tests correctness. It establishes no cloud throughput guarantee.

With 128-byte values, 24 writes added 6,361 bytes of WAL, about 265 bytes/write. SAVE reduced WAL to zero and changed snapshot size from 67 to 460 bytes. At 8 writes/s for 300 seconds the same mix would add about 0.64 MB before a successful checkpoint, or about 183 MB/day if checkpoints stopped entirely. Record size varies. Checkpoints can pause writes and require room for old and new files. Investigate missed checkpoints, any sync error, unexpected evictions, 70% memory use or less than 20% disk free. Close admission below 10% disk free or on sustained failures. See the evidence bundle for raw samples.

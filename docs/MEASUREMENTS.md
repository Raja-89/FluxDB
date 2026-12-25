# Measurement notes · Phase 8

Five alternating capacity runs per revision verified every restored value at one million keys with 16-byte payloads. Phase 8 median peak resident memory was 276,496 KiB. Restored incremental RSS was 219.03 bytes per key. Median local WAL startup was 926.518 ms and snapshot startup 538.933 ms. Every idle-connection trial verified 10,000 sockets. These tests measure different loads.

The GCC coverage build exercised 950 of 1,000 lines, 1,378 of 2,142 branches and all 76 functions across the server sources. This excludes Python, browser scripts and clients.

The [older development measurements](HISTORICAL_BASELINE.md) are historical. The current study uses a native loopback driver, 8 connections, 10,000 keys, 64-byte payloads, 4 workers, 16 shards, everysec persistence and no automatic checkpoint for scheduled rate trials. A one-minute step must deliver 99% of the offered rate, zero errors and p99 at most 5 ms. Repetition matters because shared-host tails vary.

## Measured rate and variation

On the Ryzen 7 7435HS loopback host the revised build passed all five one-minute 90k trials. Median trial latency was 22 µs at p50, 157 µs at p99 and 11.745 ms at p99.9. One of five 70k runs and one of five 100k runs exceeded 5 ms p99, with the worst 100k run reaching 215.227 ms. These are observed results on a shared laptop. Other test traffic overlapped different phases, so differences cannot be attributed entirely to the code.

![Scheduled latency](charts/p99_us.png)

Five short mixed trials per depth yielded median throughput of 125,471, 641,383 and 793,895 commands/s at depths 1, 8 and 32. The respective same-host baseline rates were 104,446, 542,485 and 725,018/s. Per-write synchronization throughput fell 7.3% and median snapshot startup rose 26.3% relative to the matched baseline. Investigate these before sizing another host.

![Batch throughput](charts/pipeline.png)

The separately paced 30-minute endurance test checked 1,791,200 commands and 180 reference samples. It exercised a 1 MiB cache with a follower, deadlines, eviction, periodic checkpoints and restart. The parent and underlying assertions completed successfully. The rate tests did not run for 30 minutes.

Use bash scripts/extended.sh benchmark for a smaller one-minute sweep, or the paired scripts in the evidence bundle to reproduce the full study.

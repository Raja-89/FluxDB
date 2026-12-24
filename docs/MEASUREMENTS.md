# Measurement notes · Phase 8

Five alternating capacity runs per revision verified every restored value at one million keys with 16-byte payloads. Phase 8 median peak resident memory was 276,496 KiB. Restored incremental RSS was 219.03 bytes per key. Median local WAL startup was 926.518 ms and snapshot startup 538.933 ms. Every idle-connection trial verified 10,000 sockets. These tests measure different loads.

The GCC coverage build exercised 950 of 1,000 lines, 1,378 of 2,142 branches and all 76 functions across the server sources. This excludes Python, browser scripts and clients.

The [older development measurements](../BENCHMARKS.md) are historical. The current study uses a native loopback driver, 8 connections, 10,000 keys, 64-byte payloads, 4 workers, 16 shards, everysec persistence and no automatic checkpoint for scheduled rate trials. A one-minute step must deliver 99% of the offered rate, zero errors and p99 at most 5 ms. Repetition matters because shared-host tails vary.

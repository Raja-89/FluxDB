# Pre-Phase 7 baseline

These historical measurements predate protected WAL headers, shared listeners and staged replication. Re-run on your target hardware before drawing performance conclusions.

One Linux loopback run on an AMD Ryzen 7 7435HS using GCC 15.2, CMake Release and the native primary. These short runs measure the entire local client/server path, including Python overhead. No replica or HTTP gateway was attached. Repeat on the deployment host before planning capacity.

Configure with `cmake -S . -B build -DBENCHMARK_BASELINES=ON -DCMAKE_BUILD_TYPE=Release` and run `cmake --build build -j2`. Raise the shell's open-file soft limit if necessary for the idle test.

```sh
ulimit -n 32768
python3 tools/bench.py build --compare --idle 10000 --batches 2000
python3 tools/latency.py build/fluxdb
```

## Mixed pipelines

Eight client threads, 50 warm-up connections and 2,000 measured connections. Each connection sends 32 alternating SET/GET pairs using eight-byte values over 256 rotating keys. Each response is checked. The primary uses everysec WAL synchronization with snapshots disabled. Throughput counts 128,000 commands. Batch p99 measures connection setup through receiving all 64 replies. Short runs may finish before the first periodic sync.

| Transport | Shards | Commands/s | Batch p99 (ms) | Peak server RSS (MiB) |
|---|---:|---:|---:|---:|
| Blocking | 1 | 489,325 | 1.417 | 4.9 |
| Thread per client | 1 | 506,814 | 1.631 | 5.5 |
| One epoll worker | 1 | 529,369 | 1.483 | 5.2 |
| Four epoll workers | 1 | 518,869 | 2.083 | 5.3 |
| Four epoll workers | 16 | 570,854 | 2.036 | 5.3 |

The sharded configuration delivered the most throughput in this run. Blocking had the lowest batch p99. The first two transports are test-only executables for trusted input and omit the production event loop and maintenance thread. Repeat trials and vary payloads, concurrency and durability to assess tradeoffs.

## Separate checks

- All 10,000 concurrent sockets answered PING after two idle seconds. Peak server RSS was 5.4 MiB. This checks connection handling under light traffic.
- One persistent connection with one outstanding GET, an eight-byte cached value, 500 warm-ups and 20,000 measured replies gave p50 0.0220 ms, p95 0.0348 ms and p99 0.0475 ms. This excludes connection setup and concurrent writes.
- Native CTest passed in release and with AddressSanitizer, leak detection and UndefinedBehaviorSanitizer enabled. The forced-kill case tests recovery from process failure. It cannot establish power-loss durability or detect leaks in a killed process.
- The Compose smoke test verified healthy services, an HTTP write, a replica read, primary restart and volume persistence across container recreation.

## Reproduce diagnostics

```sh
cmake -S . -B build-asan -DCMAKE_CXX_FLAGS="-O1 -g -fsanitize=address,undefined -fno-omit-frame-pointer -no-pie"
cmake --build build-asan -j2
ASAN_OPTIONS=detect_leaks=1 ctest --test-dir build-asan --output-on-failure

mkdir -p build-profile
g++ -std=c++20 -O2 -pg -pthread src/main.cpp -o build-profile/fluxdb
GMON_OUT_PREFIX="$PWD/build-profile/run" python3 tools/bench.py build-profile --batches 6000
gprof build-profile/fluxdb build-profile/run.* | head -20
```

The host restricted perf events, so the CPU profile used gprof. Command execution, parsing, hash-table work, insertion and WAL framing appeared in the small sample. The run accumulated only 0.13 seconds of samples. Use a longer recording before drawing optimization conclusions.

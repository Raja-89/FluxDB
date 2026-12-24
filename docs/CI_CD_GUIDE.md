# Verification and CI

The workflows grant read-only repository contents. There is no registry login, push, deployment, provisioner or production secret. The local repository has no remote. Workflow files are templates until an owner enables them on a hosted repository.

## Fast checks

The push and pull-request workflow builds GCC Release, GCC Debug, Clang, combined ASan/UBSan and standalone TSan. Each runs CTest. The integration, reliability and operations binaries cover the five defect classes, a live follower, rejected mutations, backup verification and gateway permissions. A separate job checks formatting, static analysis, shell scripts and server coverage. Compose runs in its own project with synthetic credentials.

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j2
ctest --test-dir build --output-on-failure
CXX=clang++ cmake -S . -B build-clang -DCMAKE_BUILD_TYPE=Release
cmake --build build-clang -j2 && ctest --test-dir build-clang --output-on-failure
cmake -S . -B build-tsan -DCMAKE_CXX_FLAGS="-O1 -g -fsanitize=thread -no-pie"
cmake --build build-tsan -j2 && ctest --test-dir build-tsan --output-on-failure
cmake -S . -B build-asan -DCMAKE_CXX_FLAGS="-O1 -g -fsanitize=address,undefined,leak -fno-omit-frame-pointer -no-pie"
cmake --build build-asan -j2 && ctest --test-dir build-asan --output-on-failure
bash scripts/smoke.sh
MONITOR=1 bash scripts/smoke.sh
bash scripts/demo-smoke.sh
```

Use 64-bit Linux, Python 3.10+, CMake 3.16+, GCC with C++20 or recent Clang, Docker Engine with Compose supporting !override and !reset, and OpenSSL. The HTTPS test creates a short-lived certificate and disposable project, verifies it on loopback and waits for real key expiration. Run without production variables or secrets. The strict native build also supports -Wall -Wextra -Wconversion -Wsign-conversion -Wshadow -Werror.

## Expensive checks

The optional workflow runs only on manual dispatch or when ENABLE_EXTENDED is true at the Sunday schedule. Jobs run in separate clean checkouts. The benchmark is informational for timing and checks response integrity. The scheduled model requires redis-server. Install Python psutil for the extended checks. Local equivalents follow. Archive qa/raw_results after each invocation. Input directories are refused if results already exist.

```sh
bash scripts/extended.sh model
mv qa/raw_results build-qa/model-results
bash scripts/extended.sh benchmark
mv qa/raw_results build-qa/benchmark-results
bash scripts/extended.sh restore
mv qa/raw_results build-qa/restore-results
bash scripts/extended.sh endurance 1800
```

For a dedicated local host, use 21600 or 86400 seconds in a separate clean copy. Keep the host awake, reserve storage and prevent source changes until the parent exits. The optional hosted job uses 1,800 seconds. Benchmarking in a shared runner cannot qualify a performance SLA. If TSan fails to initialize on a runner, retain the diagnostics and use a compatible runner. Do not suppress the finding or lower host protections.

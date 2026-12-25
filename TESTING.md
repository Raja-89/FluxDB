# Testing and evidence

## Fast local verification

On Linux install CMake, a C++20 compiler and Python. The integration tests need permission to bind temporary loopback ports. Run from the repository root.

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j2
ctest --test-dir build --output-on-failure
python3 scripts/verify-evidence.py
```

The four CTest targets cover [unit behavior](tests/unit.cpp), [the five original defect families](tests/reliability.cpp), [end-to-end integration](tests/integration.py) and [operational controls](tests/operations.py). The final command reads the historical records offline. It checks the public dataset against the trial CSV, median throughput, rate gates, idle connections, capacity, endurance and scenario counts.

## Escalate by change

- Native memory or concurrency work — follow the [workflow](.github/workflows/test.yml) in separate build trees for ASan/UBSan and TSan. Never combine these sanitizer families. Test histories and restarts as well as races.
- Storage work — save the original failing bytes, use disposable data, compare file digests on failure, test both empty and pinned volumes and verify a stopped restore. Do not repair a live directory.
- Compose or gateway — run `bash scripts/smoke.sh`, `MONITOR=1 bash scripts/smoke.sh` and `bash scripts/demo-smoke.sh`. They allocate temporary projects. The last waits for actual two-minute expiry.
- Browser — follow [the Chrome and axe recipe](docs/phase9/FRONTEND_TEST_RESULTS.md) with two contexts. Check true backend loss only against a disposable instance. Run `bash scripts/cloud-smoke.sh` only with a dedicated loopback FLUX_STATE as in [deployment](DEPLOYMENT.md).
- Model — install redis-server, use a fresh checkout and run `bash scripts/extended.sh model`. The extended wrapper refuses to overwrite qa/raw_results. Name the suite explicitly. Its default is a long endurance run.

## Evidence boundaries

[GitHub run 51662231502](https://github.com/Raja-89/FluxDB/actions/runs/51662231502) passed GCC Release and Debug, Clang, ASan/UBSan, TSan, analysis and Compose on 2735bc6. The [run receipt](docs/evidence/ci.json) identifies that commit. The workflow does not run the entire browser or historical performance matrix.

[Phase 8 ledger](docs/evidence/phase8/TEST_CASES.csv) contains 156 passed, zero failed and seven other scope records. The [instrumented server build](docs/evidence/phase8/coverage-summary.json) covered 950/1,000 C++ lines, 1,378/2,142 branches and 76/76 functions. These counts exclude the gateway, browser and later demo additions. Branch coverage was 64.3%. No current hosted coverage badge is claimed.

[Phase 10](docs/evidence/phase10/results.jsonl) repeated 78 focused scenarios. Do not add these to Phase 8 as independent cases. The [browser log](docs/evidence/phase10/browser-clean.log) covers eight routes at five sizes. One earlier run timed out on a shard insert. Diagnostic and unchanged repeats passed. Chrome emulation does not establish real-device or screen-reader compatibility.

A failure report should include the revision, flags, OS, smallest synthetic input, expected state, observed reply, exit status and sanitized logs. Distinguish environment errors from assertions. An unsupported sanitizer runtime is an unverified check.

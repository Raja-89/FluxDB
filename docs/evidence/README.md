# Evidence index

This subset preserves measurements used in the repository without importing private machine directories, temporary databases, generated executables or operator credentials. Trial CSVs retain their original line endings. Historical ledger entries refer to the original lab directory structure. Some diagnostic logs remain in the separate full audit archive.

- **Phase 8** — BENCHMARK_RESULTS.csv contains individual trials. BEFORE_AFTER.csv and SATURATION.csv are summaries. The two build prefixes in capacity/ mean p7compare for the older rerun and release for Phase 8. Each scale contains its own data. The idle logs are distinct socket checks. host.txt and redis-version.txt are environment excerpts.
- **Reliability** — TEST_CASES.csv records scope, observation and status. G, C, D, R and U cases correspond to recovery regressions, concurrency, model checks, replication and direct fixtures. The complete final S01 result is in soak.jsonl and periodic samples are in endurance.csv. Coverage is historical C++ instrumentation.
- **Phase 10** — results.jsonl contains focused repeat checks. The load JSON and WAL size samples belong to the bounded HTTPS exercise. Browser evidence describes the final passing repeat. An earlier intermittent timeout is recorded in the [phase summary](../phase10/PHASE_10_SUMMARY.md). The HTTP header sample omits the time of capture.
- **CI** — ci.json is a GitHub run receipt. Verify its hash and job outcomes against the linked run if you have access.

Use `python3 scripts/verify-evidence.py` from the root. The site ships only the allowlisted subset in demo/assets/bench.json. It does not serve this directory.

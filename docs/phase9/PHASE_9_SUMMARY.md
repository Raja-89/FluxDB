# FluxDB Phase 9 · 25 December 2026

**Ready for a supervised private demonstration with synthetic data.** Public deployment remains unapproved. No external push or deployment was performed. Phase 9 extends the local working tree based on 5c09523. The original test suites and archived Phase 8 measurements remain intact.

## What visitors can use

- **Live database** — The HTTPS preview and terminal execute PING, SET with optional EX, GET, DEL, EXISTS, INCR and TTL through a restricted adapter. The explorer supports create, update, remove, filter, sort, page, refresh and detail views. Shard IDs come from the demo primary. The activity page measures tab-local round trips, session command counts, value bytes, request quota and remaining lifetime. Deadlines are estimates between responses.
- **Browser-only tools** — HELP, CLEAR, command recall, autocomplete, copying and tutorial guidance are local. Tutorial commands execute on the primary. Reset retires the server namespace. Standalone EXPIRE is unsupported. Use SET with EX to replace a value and deadline.
- **Historical measurements** — Ten interactive views use a sanitized export of 324 benchmark trials, 40 capacity rows and 25 follower visibility samples. The 793,895 commands/s figure describes a short depth-32 pipeline. The 90,000 ops/s result describes five one-minute local trials with a median trial P99 of 157 µs. Neither predicts hosted performance. Snapshot startup regressed 26.3% at one million keys and always-sync SET throughput dropped 7.3% in the paired comparison.
- **Educational models** — SET and GET request journeys, the WAL recovery sequence and primary-to-replica synchronization use scripted examples. They have no operational controls or access to live log files.

## Verification

Chrome exercised eight routes at five sizes, independent cookies, quota exhaustion, service loss, recovery and actual key expiration. Four native CTest targets, 57 focused regression records, the original dashboard check and both Compose smoke suites passed. See FRONTEND_TEST_RESULTS.md for scope. No long endurance run or new performance campaign was conducted.

Start with `bash scripts/playground.sh up`. Follow DEMO_GUIDE.md for certificate verification and the walkthrough. The source includes local fonts, original illustrations, browser tests, Docker integration and the downloadable dataset. There is no configured Git remote, so no repository URL is advertised.

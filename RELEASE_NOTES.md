# Proposed release · FluxDB 0.9.0

**Draft only.** Native version 0.8.0, FluxDB2 storage and replication V2 remain unchanged. No tag, release or hosted service was created for this draft.

## Highlights

- Explore keys, actual shard placement and browser-observed latency in a bounded HTTPS session. The terminal and key editor share live state.
- Compare local historical benchmarks and walk through simulated recovery and asynchronous replication.
- Rehearse deployment using lite and full Compose profiles with pinned identity, offline backup, separate-volume restore and local image rollback.
- Verify archived benchmark claims with a standard-library Python script. Follow the documented request path and fault cases.

## Upgrade and validation

Retain the old checkout, compatible image and verified stopped backup. Keep the native port private. The browser demo requires the demo override and its private adapter. Restore to a separate directory for migration. Review [the deployment gates](docs/phase10/DEPLOYMENT_CHECKLIST.md).

The last verified hosted run covered 2735bc6. Before releasing, align CMake, native --version and INFO, image tags and release notes. Run the full CI workflow on the chosen commit, verify the archive, decide licensing and obtain publication approval. No consensus, automatic failover or public availability commitment is included.

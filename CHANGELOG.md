# Change log

## Unreleased · proposed 0.9.0

- Added a session-scoped HTTPS terminal, key explorer, actual shard placement, client telemetry and browser-only teaching simulations.
- Added an archived measurement explorer and Chrome accessibility and isolation tests. The private demo primary opts into bounded increment and shard inspection.
- Added lite and full Compose profiles, identity pinning, stopped backups, fresh-volume restore, release rollback and graceful adapter shutdown.
- Corrected the pinned formatter invocation in CI. Added evidence verification, architecture notes, benchmark methods and engineering case studies.
- The executable still identifies as 0.8.0, with FluxDB2 storage and replication V2. No 0.9.0 tag has been created.

## 0.8.0 · 25 December 2026

- Preserved the verified Phase 7 source as a local Git baseline. Added bounded configuration, explicit private binding opt-in, protected HTTP roles and a compatibility mode.
- Added process, storage and latency telemetry, separate authenticated-mode liveness and readiness, a provisioned Grafana dashboard and Prometheus scraping.
- Kept FluxDB2 and the v2 replication protocol. Added non-repairing offline verification, recovery diagnostics and SHA-256 checked stopped backups.
- Introduced client deadlines, bounded work per pipeline pass, HTTP admission limits and stricter numeric conversions. Added warning-as-error checks.
- Removed default native Compose port publication. Pinned image inputs, added resource controls, an optional loopback HTTPS playground, synthetic session limits and separate development and test overrides.
- Expanded CTest, sanitizer, fault, monitoring, backup and endurance verification. Added read-only CI templates and an opt-in extended suite.
- Compatibility change. Start the gateway with separate role secrets or explicitly opt in to loopback-only FLUX_DEV=1. Set ALLOW_PRIVATE_BIND=1 only on an isolated network.

## 0.7.0 · Baseline

The local phase7-baseline tag records the five reliability repairs for WAL framing, endpoint ownership, missing storage and atomic, ordered replica updates. Preserve stopped backups before any legacy migration.

## Version policy

Until 1.0, minor releases may change defaults or protocols with migration notes. Patch releases preserve the published configuration and storage contract. Storage layout and replication versions are explicit and independent of the application version. A tag identifies source, while SHA-256 identifies a specific compiled artifact.

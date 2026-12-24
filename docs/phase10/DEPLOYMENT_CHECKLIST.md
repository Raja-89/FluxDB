# Release gates

## Completed locally

- [x] Read Phase 8 reliability and capacity evidence, Phase 9 scope, source, deployment guides and current Compose configuration.
- [x] Clean image build and static production assets. Verified native version, two CPU architectures in pinned manifests and startup of both profiles on AMD64.
- [x] Verify TLS with local CA, real browser commands, cookie isolation, key and session limits, denial of administrative routes and gateway role checks.
- [x] Validate health, authenticated scrape, Grafana, follower visibility, resource limits, disk growth, bounded mixed load and zero-exit service shutdown after the adapter correction.
- [x] Check stopped backup, restore to separate project, pinned identity, persistent value after restart, controlled outage and image rollback.
- [x] Preserve prior evidence and exercise relevant regressions. No multi-hour endurance run.

## Approval and target work still pending

1. Confirm primary or fallback, exact regional quote, maximum spend, existing account access, region, hostname, retention, maintenance window and expiry date of the demo. Obtain explicit approval for each external action. Do not purchase a domain or publish a repository.
2. Verify target access through an approved secure channel. Repeat build and native tests on the chosen architecture. Record the actual image ID, database identity and firewall plan. Review [security controls](SECURITY_CHECKLIST.md).
3. Run up, check, the TLS/cookie tests, load smoke and restore drill on the actual host. Use a disposable rehearsal state with synthetic values. Run browser automation from a workstation through a private tunnel. Keep at least 30% RAM and 20% disk headroom. Stop on OOM, corruption, readiness failure, quota bypass or persistent 5xx.
4. Confirm alert delivery, copy verification, data expiry, disk budget, certificate renewal and rollback owner. Approve the transition separately. Use the controlled publication steps in [the guide](CLOUD_DEPLOYMENT.md).
5. Verify from an independent browser on the public network. Check the trusted hostname, landing, tutorial, second session, session reset, mobile layout and expiry. Verify that /metrics, /stats, /info and /v1/play stay unavailable, plus no external database, monitoring or administration bindings in provider rules. Retest after the first renewal.
6. Record the final HTTPS URL and release time only after success. If any gate fails, close access and follow [rollback](ROLLBACK.md).

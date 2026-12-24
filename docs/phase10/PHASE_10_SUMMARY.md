# Phase 10 · 25 December 2026

**Local private rehearsal passed. Public launch is on hold pending approval and target verification.** No resource, external account, DNS record, domain, GitHub push or public listener was created. The existing Phase 8 and 9 stacks are separate from the disposable exercises.

## Decision

Try Oracle Always Free A1 only if the existing account qualifies and the console confirms zero cost. Start with 1 OCPU, 6 GB RAM, one 50 GB persistent boot disk, one eligible public IPv4 and the lite Compose profile. No student credit or paid upgrade assumed. Capacity may be unavailable and a quiet VM may be reclaimed. For predictable interview access, the paid fallback is OVHcloud India VPS-1 from ₹420 before GST. At an assumed 18% tax the estimate is ₹495.60 per month, about $5.34, subject to the actual checkout and term.

Needed after approval are a region and account with scoped administrative access, private host management, an approved hostname with DNS authorization, certificate issuance and a location for encrypted backups. Public traffic would enter only HTTPS 443 for /, /assets/* and the controlled /play endpoint. No public database, monitoring or operator interface. The site, adapter and API run together on one Linux VM. Full mode adds a same-host replica, Prometheus and Grafana.

## Verified locally

- Both profiles built from the same clean production image, served local TLS and reported healthy services. The frontend is static. The Docker build packages the checked JavaScript, fonts, SVGs and benchmark export. Both public configurations were rendered without binding public ports.
- All four native CTest targets and 78 focused JSONL checks passed across core, regression, upgrade, faults, persistence, unit, replication and HTTP suites. Previous evidence was preserved.
- Chrome exercised two independent sessions, eight routes at five viewport sizes, quota, expiry, error handling, keyboard and automated accessibility checks. The private gateway returned 401, 403 and 200 for anonymous, read and write roles on its protected adapter route. Actual primary loss produced an offline UI. Recovery preserved a synthetic canary.
- A bounded 48-operation HTTPS mix returned zero errors. An authenticated scrape, Grafana health and private replica visibility passed. Both profiles were sampled with Docker stats. See [sizing](RESOURCE_REQUIREMENTS.md).
- A first stop killed the adapter after timeout. The updated adapter drains bounded requests on SIGTERM. Proxy, adapter, API and primary subsequently exited with code 0 and no OOM. An offline verified copy restored to a new volume with matching identity and canary. Image rollback and return to the fixed image passed. No long endurance tests were run.
- During testing one Chrome run timed out waiting for the shard insertion response. A diagnostic rerun and an unchanged suite rerun passed. The timeout was not conclusively explained. Editing a helper during an earlier backup also caused a shell error after restart. A repeat with the final script unchanged passed. The evidence bundle preserves both attempts.

## Limits and next decision

Session lifetime is 10 minutes, with 40 application requests and up to 12 custom keys expiring within 120 seconds. The proposed operator policy keeps three daily encrypted backup copies for up to 72 hours. Old records can outlive TTL in files and provider backups. Reset rotates the namespace. Rollback closes ingress first, then restores a retained compatible image or a verified copy in a new project.

The host was AMD64. Arm image availability was verified by manifest only. Provisioning, trusted public certificates, DNS, provider firewall, regional availability, budget alerts, renewal, off-host delivery, real-device access and public edge controls still require authorized target work. Repeat browser, backup and resource checks there. This single-host demonstration has no high-availability guarantee.

## Reading order

1. [Hosting comparison](HOSTING_COMPARISON.md) and [monthly estimate](MONTHLY_COST_ESTIMATE.md)
2. [Deployment guide](CLOUD_DEPLOYMENT.md) and [resource plan](RESOURCE_REQUIREMENTS.md)
3. [Security](SECURITY_CHECKLIST.md) and [deployment gates](DEPLOYMENT_CHECKLIST.md)
4. [Backup and restore](BACKUP_RESTORE.md), [rollback](ROLLBACK.md) and [operations](OPERATIONS_RUNBOOK.md)

# Operate a short-lived portfolio demo

## Daily

Export FLUX_STATE for the intended deployment. Confirm its project identifier before operating. Run `bash scripts/cloud.sh status` and `bash scripts/cloud.sh check`. Inspect readiness, UUID, version, disk, RSS, commands, rejections, sync/snapshot failures and restarts. Verify a private test write and expiry and the latest backup. Check billing and certificate lifetime. A health check is a signal. Docker restarts exited containers under unless-stopped, but an unhealthy flag alone does not restart them.

On full, the check also validates Grafana's internal database and a Prometheus query. Allow at least one 10-second scrape. From the private operator channel examine the existing dashboard using a temporary private access path. Never publish 3000 or 9090. In Prometheus check up{job="fluxdb"} and fluxdb_keys. Watch the follower's heartbeat and offset through the private authenticated API. Require a fresh sample and verify the synthetic canary after reconnect. An external HTTPS probe can request /assets/logo.svg without consuming sessions. A separate low-frequency synthetic browser check should cover /play. Configure notifications with a verified contact after approval.

## Incidents

- **Service unavailable** — Check operator status and readiness, the last release, memory pressure and the proxy error log. Inspect the specific service with `docker logs --tail 60 "$(cat "$FLUX_STATE/project")-api-1"`. Do not share raw logs. The proxy uses Docker DNS to follow recreated adapters. Close ingress on repeated failures.
- **429** — Check request bursts and time left before assuming an outage. Wait for the session deadline. Avoid raising limits in response to abuse. A shared proxy or campus address can concentrate clients.
- **Storage or identity fault** — Stop admission immediately, preserve files and inspect the last verified copy. Do not delete metadata or truncate the WAL. Follow [restore](BACKUP_RESTORE.md).
- **Replica lag** — Investigate stale heartbeat, CPU, transfer limits and primary availability. The replica is read-only. Never promote automatically. The demo reads the primary.
- **Disk or CPU pressure** — Inspect filesystem, WAL size, checkpoint time and retention. Investigate below 20% free disk, 70% memory use, unexpected evictions, any sync failure or sustained CPU above 80%. Close admission below 10% disk free, on OOM or repeated 5xx. Preserve known-good backups. Never run a system-wide Docker prune.
- **Certificate** — Alert at 30 days, renew before 14 days and repeat publication checks after recreating the proxy. The 14-day self-signed certificate is local only. Verify renewal against the production issuer independently.
- **Security or runaway spend** — Revoke provider ingress and run `bash scripts/cloud.sh close`. Preserve evidence, rotate affected credentials and review the provider bill. Notify the owner through an approved channel.

## Maintenance and stop

Before a release, close traffic, create a verified offline backup, retain the compatible checkout and prior image, then build and start the new candidate privately. Never edit a running shell script. Run checks and seek authorization before reopening. Each backup brings the site back on loopback. Schedule this disruption explicitly. A fresh VM after reclamation needs a compatible release, encrypted copy and new identity verification.

At the agreed end date, close admission, remove only authorized DNS records and run `bash scripts/cloud.sh down`. This retains data. Inventory disks, snapshots, reserved addresses and backups. Obtain approval before deleting any resource. Confirm the final invoice.

# Monitoring FluxDB

```sh
docker compose -f compose.yaml -f compose.monitor.yaml up --build -d --wait
docker compose -f compose.yaml -f compose.monitor.yaml exec prometheus promtool check config /etc/prometheus/prometheus.yml
```

Generate the local secret files first. There are no published telemetry ports. For local viewing only, add compose.viewer.yaml to the file list. It exposes Grafana on 127.0.0.1:3000. Sign in as admin using the generated grafana file on first startup. Persistent Grafana volumes retain the original login. Use an SSH tunnel from an administrator workstation on a private host. Do not publish the UI or scrape target. Regenerate the dashboard with python3 scripts/dashboard.py. The datasource UID is flux-prom. Scrape interval is 10 seconds with a four-second timeout. Prometheus stores at most three days or roughly 512 MB of blocks.

## Metric dictionary

Names below have the fluxdb_ prefix. Numeric INFO fields become gauges or cumulative counters. Totals and cumulative legacy fields reset with the relevant process. Dashboard rate panels use two-minute windows. Scrapes themselves issue INFO and affect command and connection counts.

- commands counts key operations after shape and permission validation. success_total and failed_total track completed dispatch replies and protocol failures. get_total and set_total count attempts. hits and misses cover GET, EXISTS and TTL. evictions counts LRU victims. expired_total counts timer removals, including staging and recovery.
- keys is the live entry count. bytes is charged memory. limit is the sum of per-shard budgets. rss_bytes is primary resident memory. disk_available_bytes and disk_capacity_bytes describe the data filesystem. wal_bytes and snap_bytes are current file sizes.
- clients is admitted native connections. accepted_total counts all accepts, rejected_total counts refusals or admission failures, timeouts_total counts deadline closures. workers_busy counts handlers executing at the sample instant. pending_clients counts clients retaining input behind replies. The synchronous epoll design has no separate worker queue.
- wal_written_bytes_total counts appended frames. sync_total counts completed fdatasync calls and sync_us_total their cumulative microseconds. snapshot_us is the latest checkpoint publication time in microseconds, excluding image construction. snapshots_total includes initialization. sync_failures_total and snapshot_failures_total are process-local. Fatal I/O exits immediately, so alert on target loss and fatal logs even when the last scraped failure count was zero.
- offset is the sampled primary process revision. heartbeat_ms and lag_ops are legacy local fields. Prefer replica_age_ms, replica_lag and replica_connected from a configured peer. Age and lag are -1 when unreachable. Connected means the last heartbeat is at most five seconds old. Sampled revision differences are unreliable across epoch changes. The peer may still serve stale reads.
- uptime_seconds and recovery_us measure process lifetime and primary initialization. build_info carries a fixed release version. gateway_errors_total counts 4xx, 5xx and handler errors, including client mistakes. Database identity is omitted from metric labels.
- request_duration_seconds_bucket, _sum and _count form a cumulative execution histogram in seconds. Bounds in microseconds are 1, 5, 10, 25, 50, 100, 250, 500, 1000, 5000, 50000 and infinity. It excludes wire and scheduling time. A client-side p99 and the histogram p99 answer different questions.

## First alerts to configure

Investigate a missing scrape for two intervals, replica_connected at zero for more than five seconds, falling free space, sustained rejections or increasing sync time. Verify /ready and recent primary logs before restart. If WAL growth persists across the configured checkpoint interval, inspect disk and snapshot status. Avoid deleting WAL files. No external paging service is configured.

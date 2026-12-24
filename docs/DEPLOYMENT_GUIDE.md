# Portfolio demonstration plan

## Topology and budget

For a supervised preview, use a single private Linux VM with a synthetic-only primary, follower, API, demo adapter and TLS reverse proxy. Keep monitoring on an internal network. Two vCPUs and 2 GB RAM are a starting estimate for a small unmonitored preview. Prefer 4 GB and 2 vCPUs for the full stack, or run monitoring elsewhere privately. The two database containers each allow 384 MiB and each monitor 384 MiB, plus 192 MiB for the API, 96 MiB for the adapter and 64 MiB for Nginx. That already approaches 2 GiB before the host, container runtime, build and filesystem cache. Start with 40–80 GB storage, retain separate backups and alert on remaining disk. One million keys consumed roughly 270 MiB peak RSS in one database process. A demo should use orders of magnitude fewer keys. An always-on 80k/s service is outside this estimate.

On 25 December 2026 the public [Lightsail pricing page](https://aws.amazon.com/lightsail/pricing/) listed Linux bundles with public IPv4 at USD 12/month for 2 GB and USD 24/month for 4 GB. The [DigitalOcean table](https://www.digitalocean.com/pricing/droplets) listed a basic 2 GiB single-vCPU instance at USD 12/month and a 4 GiB two-vCPU instance at USD 24/month. A small fixed-price VPS is simpler to budget than assembling persistent disk, address, transfer and compute separately on [Google Cloud](https://cloud.google.com/compute/vm-instance-pricing) or [Oracle Cloud](https://www.oracle.com/cloud/compute/pricing/). Check availability, region, tax, backups, transfer and live quotes before purchasing. No free-tier entitlement is assumed. A recorded walkthrough plus a supervised, time-limited demo minimizes cost. No provider resources were created.

## Private rehearsal

Use a fresh directory, an isolated Compose project and synthetic data. Install Compose 2.24.4+ and enable its current merge extensions. Generate local secrets once. For an ephemeral TLS rehearsal use bash scripts/demo-smoke.sh. For an operator-managed private preview, supply the certificate chain and matching private key as secrets/demo.crt and secrets/demo.key. Restrict the enclosing directory to the owner and make mounted files readable only as needed by the non-root container UID. Use a trusted certificate matching the private hostname. Never copy test keys to a host.

```sh
python3 scripts/make_secrets.py
docker compose -p fluxpreview -f compose.yaml -f compose.demo.yaml config -q
docker compose -p fluxpreview -f compose.yaml -f compose.demo.yaml up --build -d --wait
docker compose -p fluxpreview -f compose.yaml -f compose.demo.yaml exec primary python flux.py INFO
```

Record db_id off-volume, export EXPECTED_DB_ID to that value and repeat the same up command. Add -f compose.monitor.yaml consistently for monitoring. Only the proxy binds 127.0.0.1:8443. Use a private tunnel and the matching certificate hostname. Verify TLS, a SET followed by GET, automatic expiration, readiness, offsets and denial of /metrics from the preview. Stop using the same project and file list with down, preserving named volumes. Never use the development override on this host.

## Recruiter experience and gates

Phase 9 adds bounded PING, SET, GET, DEL, EXISTS, INCR and TTL alongside the original sample API. See [the demo guide](phase9/DEMO_GUIDE.md). An HttpOnly, Secure, SameSite=Strict cookie selects a server-issued random namespace for 10 minutes. The adapter enforces 256 in-memory sessions and 40 requests per session including page loads. The explorer indexes up to 12 user keys per active namespace. All demo keys expire within 120 seconds. Static assets use a separate 15 requests/s bucket. Nginx permits two application requests per second per source address, burst 12 and eight concurrent connections. The body cap is 256 bytes. Native services, admin paths, metrics and bearer tokens stay behind the adapter. Quotas reset on process restart. New sessions and distributed traffic can still exhaust capacity. Never mix this instance with real data.

For a future public preview, put a managed HTTPS ingress with upstream quotas and abuse controls in front of the private proxy. Deny all other host ingress. Review the real client address trust chain, certificate renewal, patching, origin security, timeouts, DNS, resource exhaustion, cost alarms, incident response and a one-command disable procedure. Validate login-free sessions with real browsers and independent review before opening ingress. No public binding is included. The thin Python servers are appropriate only behind a trusted, bounded edge.

Stop admission first during rollback. Preserve the complete directory, restore into a new isolated volume and pin its verified identity. Use matching source and compatible storage from the last good release. Recheck value samples and TTLs before switching the private route. A synthetic preview can instead be discarded and reseeded under an explicitly new identity.

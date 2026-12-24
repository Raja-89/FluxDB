# Security controls

## Locally verified

- [x] Only nginx published a loopback HTTPS port during testing. Both public plans render one IPv4 TCP binding, 443 to 8443. Internal storage, adapter and telemetry networks have no public endpoints.
- [x] Containers run as non-root users with capabilities dropped, no-new-privileges, bounded memory and CPU, restart policies and rotating local logs. The database, API, adapter and proxy have read-only root filesystems. Persistent storage and required scratch directories remain writable.
- [x] TLS 1.2/1.3 configuration, Secure HttpOnly SameSite=Strict cookie, CSP and frame restrictions. Access logging is disabled at the proxy. No bearer credential enters the browser.
- [x] Unauthenticated gateway access returned 401, a read token could not write (403) and the private write token succeeded. Admin and telemetry routes are unavailable through the demo proxy.
- [x] Session prefixes are server-generated. The demo permits PING, SET with bounded EX, GET, DEL, EXISTS, INCR and TTL, plus scoped refresh/reset and the legacy fixed examples. No arbitrary shell, global key listing, SAVE, SYNC or replica controls. HELP and CLEAR are local. A reset retires the namespace without extending its quota.
- [x] Maximum 256 active sessions per adapter, 10 minutes each, 40 application requests including initial page and refresh, 12 indexed custom keys, 40 ASCII key characters, 128 UTF-8 value bytes, 256-byte request body and up to 120 seconds TTL. A small fixed legacy sample set is separate. Nginx rate limits apply in addition to session limits.

## Required on the real host

- [ ] Use a dedicated synthetic-only VM, MFA, least privilege, key-only private administration, security updates, time synchronization and host disk encryption. No public SSH or Docker API. Keep billing and DNS roles separate.
- [ ] Review current image advisories, patch and pin replacements as necessary. Confirm host architecture, ingress and IPv6 rules. Do not use the development Compose override or mount the Docker socket into services.
- [ ] Keep secrets in an owner-only directory outside source and archives. Rotate both API roles and Grafana credentials before public release. For an existing Grafana database, change the stored admin password too. File replacement alone is insufficient.
- [ ] Verify trusted TLS chain, SAN hostname, independent external HTTPS, renewal alerts and DNS ownership. Keep challenge credentials outside containers. Avoid proxying /play through shared caches. Only accept forwarded addresses from explicitly trusted ingress.
- [ ] Arrange edge abuse controls and availability monitoring. Test rate limits from the actual network, including shared IPs. New cookies and distributed requests can exhaust session slots. A process restart loses sessions. Never treat demo isolation as customer-grade tenancy.
- [ ] Retain no customer data. Keys expire logically within two minutes. Old records can persist until checkpoint rotation, in copies, snapshots and operator logs. Document the retention of provider backups before admission. Never promise immediate physical erasure.

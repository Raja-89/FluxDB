# Remaining issues and operating limits

## Before public access

Keep the demo loopback-only with synthetic data. The private database protocol trusts its network. In-process quotas cannot stop distributed session creation or survive adapter restarts. A public launch would require ingress and abuse-control review, managed certificate renewal, capacity testing on the intended host and a rollback rehearsal. Phase 9 makes no claim about public availability.

## Session semantics

- The 40-request ceiling includes page loads, failed requests, refreshes and health checks. Refreshing a page can consume two requests. When exhausted, wait for the 10-minute session to expire before reloading. Multiple tabs share the cookie.
- The explorer indexes the current session only. Other tabs need Refresh for immediate reconciliation. Adapter update times and countdowns are approximate. Eviction or an interrupted response can leave a cached row stale until refresh or expiry. Reset retires the prefix, leaving old data to expire within 120 seconds. It does not erase earlier WAL records.
- Strings are UTF-8 only. The 256-byte encoded request cap may bind before the 128-byte value cap when escaping is necessary. INCR accepts signed 64-bit integers. EXPIRE is unavailable. Use SET with EX when replacing a value.
- The activity chart includes browser and HTTP overhead. It is neither native latency nor whole-server monitoring. The service indicator describes the last request. The distribution is by session key count, not total shard load.

## Evidence limits

Chrome on Linux covered emulated desktop, tablet and mobile dimensions. Real phones, Safari, Firefox and screen-reader sessions were not exercised. Automated axe checks do not certify WCAG conformance. The database's previous durability, manual failover, asynchronous lag and workload-dependent tail latency limitations still apply. Existing Phase 8 throughput and coverage numbers were not remeasured in Phase 9.

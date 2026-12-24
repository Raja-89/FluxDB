# Phase 9 frontend architecture

## Request path

Browser → loopback nginx TLS → Python session adapter → bearer-authenticated HTTP gateway → C++ primary. The read-only replica pulls privately. No database socket, API port, monitoring endpoint or bearer credential is published by the demo override.

The Docker image contains HTML, original SVGs, local Inter and JetBrains Mono fonts, CSS, JavaScript and an allowlisted benchmark export. Font licenses accompany the assets. The browser uses no runtime package manager, CDN, analytics or remote fonts. Hash routing keeps the cookie and history in one document. site.js owns the terminal, editor, session and key views. labs.js owns charts, the shard view and educational models. The original operator dashboard remains under web/.

## Live data contract

GET / creates or resumes a 600-second server-side session. A random Secure, HttpOnly, SameSite=Strict cookie selects a session. Requests to POST /play require X-Flux-Demo set to 1 and a JSON args array. Example payloads are `{"args":["SET","city","Jaipur","EX","60"]}` and `{"args":["GET","city"]}`. The adapter validates verbs and arguments before translating them. Only the adapter constructs the full random key prefix. The previous three fixed samples still use their own legacy payload.

The authenticated /v1/play translator is enabled by FLUX_PLAYGROUND only on the private demo stack and refuses development mode. It accepts a fixed verb list. Two opt-in native operations report the actual shard using the storage hash and apply a two-minute deadline atomically when INCR creates a key. Ordinary native commands retain their previous behavior. There is no raw command forwarding, shell or key scan.

Each session serializes operations and indexes its own values, server-reported shards and adapter update times. Successful replies include the indexed rows, lifetime, quota, command count and command result. REFRESH pings the primary and reads at most 12 indexed keys. RESET rotates the namespace. Old values expire independently. Browser deadlines count down from the adapter's monotonic estimate. TTL directly queries the database. The dashboard counts UTF-8 value bytes and tab-local client durations. Activity makes at most three automatic checks per visit at 15-second intervals while visible with over five requests remaining. Other updates are command-driven or manual.

## Boundaries

Nginx limits application traffic to two requests/s per source with burst 12, static traffic to 15/s with burst 40, concurrent connections to eight and bodies to 256 bytes. A session allows 40 requests including page loads, initial refresh and service checks. Keys use up to 40 ASCII letters, digits or _.:- and values use up to 128 UTF-8 bytes. The adapter holds at most 256 sessions. Header and cookie checks, the same-origin script policy, output escaping and network isolation work together. Capacity and rate limits still require an upstream abuse review before public use.

## Evidence and simulation

Run `python3 scripts/site-data.py /path/to/phase8-evidence` from the source root with the original evidence directory to regenerate the packaged JSON. The exporter checks 324 trials and 328,879,597 successes and selects numeric measurements and configuration labels. Capacity and visibility records are separate. Charts use the median within each displayed group and show ranges on hover or keyboard focus. Trial latencies are per-run percentiles, never pooled. The request journey, seven recovery steps and replica revisions run entirely in browser memory and send no infrastructure controls.

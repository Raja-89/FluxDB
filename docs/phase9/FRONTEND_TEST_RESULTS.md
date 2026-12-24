# Phase 9 verification · 25 December 2026

**Pass for a local private demo.** The packaged site ran behind loopback TLS in an isolated Compose project. Tests used random host ports, synthetic values and separate temporary credentials. The existing Phase 8 services were left running.

## Browser

- Chrome 158.0.8127.107 with Playwright Core 1.66.1 passed all eight routes at 1440×900, 1920×1080, 1280×720, 768×1024 and 390×844. No document overflow or broken images were detected. Automated axe-core 4.14.1 checks found no violations on the eight desktop and eight mobile route states tested.
- The navigation sweep activated 95 internal links across the eight views, including shared links, then checked keyboard skip navigation and Escape with reduced motion. The main run had four expected HTTP errors from negative tests and zero unexpected console errors.
- Two independent contexts stored different values at the same key. Reset in one context preserved the other. The suite exercised preview, examples, tutorial, history, completion, clipboard, HELP, CLEAR, CRUD, expiry, counter creation and increment, invalid commands, type errors, sorting, filtering, pagination, details, reload, automatic activity refresh, shard insertion and removal, quota and loading states.
- The suite exercised the request path, all recovery steps, replica controls, ten chart selections, applicable percentiles, keyboard tooltips and the 324-trial download. A separate outage test observed Offline and HTTP 503 while only the disposable demo primary was stopped. After restart the navigation test verified PONG.
- A TLS test using the generated certificate as trust anchor verified session/header requirements, protected routes, key syntax, verb allowlisting, UTF-8 byte limits, 12-key admission, updates at capacity and reset. The existing HTTPS smoke also verified TLS, cookie flags, legacy namespace isolation, 40-request enforcement and actual 120-second expiry.

## Backend

The Release build passed unit, reliability, integration and operations, 4/4 in 12.40 s. Copies of the Phase 8 unit, phase7, persistence, replication and api runners produced 57 passing JSONL records including upgrade and fault cases. The legacy dashboard test passed. Standard Compose smoke passed backup, recreate, health, restore and isolation checks. No extended endurance or fresh benchmark runs were performed.

## Repeat locally

Use a disposable project with an installed Chrome browser and Node. Set CHROME if the executable differs from /usr/bin/google-chrome. The test harness accepts only loopback HTTPS. Chrome ignores the disposable certificate in automation. The Python tests separately verify it.

```sh
bash scripts/playground.sh up
tmp=$(mktemp -d)
npm install --prefix "$tmp" --ignore-scripts playwright-core@1.66.1 axe-core@4.14.1
export NODE_PATH="$tmp/node_modules"
mkdir -p "$tmp/screenshots"
url=https://127.0.0.1:8443
node tests/browser.cjs "$url" "$tmp/screenshots"
node tests/navigation.cjs "$url"
python3 tests/playground.py "$url" secrets/phase9/demo.crt
bash scripts/playground.sh down
bash scripts/smoke.sh
bash scripts/demo-smoke.sh
```

The browser harness also accepts a final argument of `down` for the offline assertions against an already unavailable disposable primary. The app cannot perform that operation. The separate evidence bundle includes test logs, the regression JSONL and 16 PNG captures. Historical extended test runners require the separate Phase 8 evidence tree.

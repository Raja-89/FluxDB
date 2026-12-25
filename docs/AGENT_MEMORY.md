# FluxDB Memory Lab

The [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/rules) entry point is **/agents/** including the trailing slash. Use the dedicated page URL when publishing. The root URL still opens the database playground.

## Try a handoff

Start the [playground](../README.md#try-the-playground) or an isolated [lite rehearsal](../DEPLOYMENT.md). Use the HTTPS address it prints with `/agents/` appended. Verify the local certificate fingerprint. Use synthetic text only.

1. Save “Verify a counter survives a restart” with a 90-second lifetime. Check the shard and remaining request count. These controls use the database directly and need no model key.
2. Reload, then choose **Read back**. Open **Key explorer** to inspect the same key from the playground. A different browser session has its own namespace.
3. For chat, open **AI model settings** and choose a provider with tool calling and streaming support. The default is Otari. Use a limited test key. Provider fees may apply. The app contains no funded model endpoint.
4. Ask “Resume my checkpoint and suggest one test.” The coordinator delegates to the reviewer, which can only read. Expand the developer trace to see the tool calls.
5. Ask “Save Check the snapshot for 30 seconds.” Inspect the arguments. Cancel and read again, then repeat and approve. After expiry, read back to confirm the key is gone.

A countdown is an estimate from the last response. Another tab can overwrite the key. The database read is authoritative. Resetting the playground retires the namespace. A page load, read or write consumes a session request. The 40-request, 10-minute session, 12-key limit and 120-second maximum expiry still apply. Session metadata lives in the adapter process. Do not promise recovery across adapter restarts or durable user memory.

## Implementation and privacy

The existing project supplies the C++ database, journal, replica, session adapter and playground. The challenge addition includes the agent site, two-agent network, checkpoint actions, read endpoint, UX and tests. No database protocol or storage changes are needed.

- The coordinator can request a confirmed SET through /play. The reviewer only has the read tool. The direct save button is an explicit user write. The tools always address agent.checkpoint, never arbitrary commands. Checkpoints accept up to 96 UTF-8 bytes of plain text.
- GET /agents/checkpoint requires the session and X-Flux-Demo header. The model sees only the checkpoint result. No other playground rows, gateway token or raw database socket are exposed to the model.
- Discovery JSON is readable cross-origin without credentials. Peer calls are closed. The generated frameable bridge shares no actions. The agent page and the normal playground deny framing. Only the agent page permits selected provider connections. Chat messages and tool results go to the selected provider.
- Provider profiles use sessionStorage in the current tab. Use a dedicated origin, close the tab and clear site data after testing. Never put keys in a URL, source, screenshot or recording. Check the provider and spending limit before signing in.
- The [Cognizant reference implementation](https://github.com/cognizant-ai-labs/agentic-web/tree/2775370b561495317472a1edaf879d1dbf28f353) supplies the Apache-2.0 runtime, assistant layout template and network compiler. See demo/agents/LICENSE-Cognizant.txt and runtime/LICENSE.txt. The local byok.js adaptation disables cookie mirroring and switches persistent profile storage to tab storage. Keep these changes when updating upstream. These licenses cover the corresponding third-party material.

## Reproduce verification

Use Node 22 or newer, Chrome, and a checkout of that upstream commit. From the FluxDB repository root set REF to the absolute path to agentic-web. The first check validates generated files. Omit --check to regenerate after editing the HOCON or manifest.

```sh
(cd demo/agents && node "$REF/skills/agentify-website/scripts/build_network.mjs" flux_memory.hocon --manifest agent-manifest.json --check)
ctest --test-dir build --output-on-failure
testdir=$(mktemp -d)
npm install --prefix "$testdir" playwright-core@1.66.1
NODE_PATH="$testdir/node_modules" node tests/agents.cjs https://127.0.0.1:9443
```

Replace 9443 with the actual disposable local port. This test allows the self-signed certificate only on loopback. It intercepts provider requests and exercises the real database. The default Chrome path is /usr/bin/google-chrome. Set CHROME if needed.

For the organizer's scripted check, use a temporary loopback adapter. It requires no real credentials. The checker intercepts the model and tool requests. This does not replace the database test.

```sh
(
  umask 077
  openssl rand -hex 32 > "$testdir/check-token"
  WRITE_TOKEN_FILE="$testdir/check-token" DEMO_PORT=19449 python3 demo/app.py &
  pid=$!
  trap 'kill "$pid"' EXIT
  sleep 1
  node "$REF/conformance/check_site.mjs" http://127.0.0.1:19449/agents/ --local-site --scripted-only
)
```

Before submission, repeat the official check against the actual trusted HTTPS URL with a dedicated, limited conformance key following the [organizer instructions](https://github.com/cognizant-ai-labs/agentic-web/tree/main/conformance). Verify a live handoff with a real model, then capture the deployed site and record the short public YouTube walkthrough. Disclose the existing database and identify the new challenge contributions. A local scripted pass alone does not establish public availability or final eligibility.

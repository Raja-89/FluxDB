"use strict";
const ids = Array.from({ length: 16 }, (_, i) => i),
  sid = (i) => "S" + String(i).padStart(2, "0");
function visuals() {
  const v = $("#viz");
  if (!v) return;
  const rows = live(),
    recent = samples.slice(-12),
    peak = Math.max(1, ...recent.map((x) => x.ms));
  if (route === "activity") {
    v.innerHTML = `<div class="between"><h2>Session activity</h2><button data-act="refresh">Check service</button></div>
 <div class="numbers pad">${
   metric(rows.length, "/ 12", "Active keys") +
   metric(
     rows.reduce((s, x) => s + bytes(x.value), 0),
     "B",
     "Value bytes only",
   ) +
   metric(state.commands, "", "Successful commands") +
   metric(
     state.remaining == null ? "—" : 40 - state.remaining,
     "/ 40",
     "Requests used",
   )
 }</div>
 <section class="panel pad"><h2>Round trip · this tab</h2><p>Last 12 command requests, oldest first. Includes HTTPS and gateway time. Health reflects the last response. Up to three automatic checks, 15 seconds apart, while visible with over five requests left. Each check uses one request.</p>
 ${
   recent.length
     ? `<div class="spark">${recent.map((r) => `<div tabindex="0" title="${esc(r.op)} · ${num(r.ms)} ms" style="height:${(100 * r.ms) / peak}%;background:${r.ok ? "var(--mint)" : "var(--amber)"}"></div>`).join("")}</div>
 ${recent
   .reverse()
   .map(
     (x) =>
       `<div class="row"><span>${x.time}</span><code>${esc(x.op + " " + (x.key || ""))}</code><span>${x.ok ? "OK" : "Error"} · ${num(x.ms)} ms</span></div>`,
   )
   .join("")}`
     : '<p class="empty">Run a command in the terminal to measure latency.</p>'
 }</section>`;
    return;
  }
  const group = (i) => rows.filter((x) => x.shard === i),
    counts = ids.map((i) => group(i).length);
  v.innerHTML = `<div class="grid"><section class="panel"><div class="between"><h2>Storage shards</h2><button id="insert" class="primary">Insert key</button></div>
 <div class="matrix">${ids.map((i) => `<button data-shard="${i}" aria-pressed="${i === selected}" class="${i === lastShard ? "hot" : ""}">${sid(i)}<b>${counts[i]}</b></button>`).join("")}</div>
 <p role="status">${lastShard != null ? esc(lastAction) + " → " + sid(lastShard) : "Insert a key to see its placement."}</p></section>
 <section class="panel"><h2>${sid(selected)} · ${counts[selected]} ${counts[selected] === 1 ? "key" : "keys"}</h2>
 ${
   group(selected)
     .map(
       (x) =>
         `<div class="row"><code>${x.key}</code><button data-del="${x.key}">Remove</button></div>`,
     )
     .join("") || "<p>No session keys in this shard.</p>"
 }
 <div class="spark">${ids.map((i) => `<div tabindex="0" title="${sid(i)} · ${counts[i]} keys" style="height:${(100 * counts[i]) / Math.max(1, ...counts)}%;background:${i === selected ? "var(--mint)" : "var(--blue)"}"><small>${i}</small></div>`).join("")}</div><p>Keys by shard · 0 through 15</p></section></div>
 <p class="pad">One primary, 16 in-process partitions. The server hashes the complete session-prefixed key and returns its actual shard. Separate locks let workers access different partitions concurrently. Hot keys still contend for the same lock.</p>`;
  $("#insert").onclick = () =>
    run("SET sample:" + crypto.randomUUID().slice(0, 6) + " demo");
  $$("[data-shard]").forEach(
    (b) =>
      (b.onclick = () => {
        selected = +b.dataset.shard;
        visuals();
        $("[aria-pressed=true]").focus();
      }),
  );
}
const journey = [
  [
    "TCP socket",
    "A native client opens a trusted TCP connection. Browser commands first cross the HTTPS proxy, session adapter and authenticated HTTP gateway.",
  ],
  [
    "epoll worker",
    "A worker waits for readiness and drains non-blocking I/O. Slow peers do not require a thread each.",
  ],
  [
    "Parser",
    "RESP arrays or inline commands become arguments. A pipeline carries multiple requests in one trip, with replies in order.",
  ],
  [
    "Shard lock",
    "The key hash selects a shard. Expired keys are treated as absent. Live entries participate in a per-shard LRU list.",
  ],
  [
    "Storage",
    "A write records a checksummed mutation in the log and updates the value, expiry index and recency order.",
  ],
  [
    "Reply",
    "The worker buffers the result for the socket. Replication proceeds independently.",
  ],
];
const recovery = [
  [
    "Insert three keys",
    "SET a 1 → SET b 2 → SET c 3. Each write adds a framed WAL record and updates memory. The sync policy controls when storage is flushed.",
    "a=1  b=2  c=3",
    "1–3",
    "—",
  ],
  [
    "Take a snapshot",
    "Copy the state at revision 3 into a checkpoint. Persist its database identity and checksum.",
    "a=1  b=2  c=3",
    "through 3",
    "rev 3",
  ],
  [
    "Update two keys",
    "SET a 8 and SET c 9 add two later records. Assume both reach disk.",
    "a=8  b=2  c=9",
    "4, 5",
    "rev 3",
  ],
  [
    "Restart",
    "Volatile state disappears. Check the manifest and database identity before trusting the files.",
    "empty",
    "4, 5",
    "rev 3",
  ],
  [
    "Load snapshot",
    "Validate the checkpoint checksum and restore its entries.",
    "a=1  b=2  c=3",
    "4, 5",
    "rev 3",
  ],
  [
    "Replay the WAL",
    "Check framing, record sequence and payload checksums before applying the later mutations in order.",
    "a=8  b=2  c=9",
    "4 ✓  5 ✓",
    "rev 3",
  ],
  [
    "Verify state",
    "The checkpoint supplies b. Later WAL records restore a and c. Corrupt records must stop recovery.",
    "a=8  b=2  c=9",
    "verified",
    "rev 3",
  ],
];
function architecture() {
  return `<div class="wrap page">${heading("Architecture", "Inside FluxDB", "Trace a command through one server, then explore persistence and asynchronous replication.")}
<div class="tabs">${["Request path", "WAL & recovery", "Replication"].map((s, i) => `<button data-lab="${i}">${s}</button>`).join("")}</div><div id="lab"></div>
<section class="section split"><h2>Deployment boundary</h2><div><code>Browser → nginx → adapter → API → primary</code><p>Docker Compose publishes only loopback HTTPS in demo mode. The read-only replica pulls from the primary on a private network. Monitoring stays internal. A capacity limit can evict the least recently used entry in a shard.</p><a href="#docs" class="textlink">Read the operating notes ↗</a></div></section></div>`;
}
function lab(mode = 0) {
  let i = 0,
    op = "SET",
    rev = 0,
    seen = 0,
    paused = false,
    val = "—",
    copy = "—",
    message = "Insert a key, then advance the replica.";
  const box = $("#lab"),
    steps = mode ? recovery : journey;
  $$("[data-lab]").forEach((b) => {
    b.classList.toggle("active", +b.dataset.lab === mode);
    b.setAttribute("aria-pressed", +b.dataset.lab === mode);
    b.onclick = () => lab(+b.dataset.lab);
  });
  function draw() {
    const s = steps[i],
      button = (id, label, off = false) =>
        `<button id="${id}" ${off ? "disabled" : ""}>${label}</button>`;
    box.innerHTML = `<div class="panel"><div class="between"><span class="label">${mode ? "Educational simulation · browser only" : "Guided request"}</span>${!mode ? button("swap", "Switch to " + (op === "SET" ? "GET" : "SET")) : ""}</div>
 ${
   mode === 2
     ? `<div class="flow"><div>Primary <code>rev ${rev}</code><strong>color = ${val}</strong></div><span>→ ${rev - seen} behind →</span><div>Read-only replica <code>rev ${seen}</code><strong>color = ${copy}</strong></div></div>
 <p role="status">${message}</p><div class="actions pad">${button("write", val === "—" ? "Insert" : "Update") + button("expire", "Expire", val === "—") + button("pause", paused ? "Resume" : "Pause pull") + button("sync", "Catch up", paused || seen === rev) + button("full", "Full sync", paused)}</div>`
     : `<code>${mode ? "Checkpoint / replay" : op + " username" + (op === "SET" ? " Raja" : "")}</code>
 <div class="path">${steps.map(([title], n) => `<button data-step="${n}" aria-pressed="${n === i}"><small>0${n + 1}</small>${title}</button>`).join("")}</div>
 <div aria-live="polite"><h2>${s[0]}</h2><p>${!mode && op === "GET" && i === 4 ? "Read the live value and update recency. Return nil on a miss. A read adds no SET record." : s[1]}</p>
 ${mode ? `<div class="flow">${["Memory", "WAL", "Snapshot"].map((k, j) => `<div>${k}<code>${s[2 + j]}</code></div>`).join("")}</div>` : ""}</div>
 <div class="actions pad">${button("back", "Back", !i) + button("advance", i === steps.length - 1 ? "Start over" : "Next step →")}</div>`
 }</div>
 ${mode === 1 ? '<h3 class="pad">Phase 7 · When damaged lengths looked like torn writes</h3><p>A corrupted record length could make recovery classify valid later acknowledgements as an incomplete tail and truncate them. Independent header protection catches a damaged length before tail repair. Sequence and payload validation guard replay. A cleanly missing suffix can still evade detection.</p>' : mode === 2 ? '<h3 class="pad">Asynchronous visibility</h3><p>Writes return before the next pull. Catch up applies retained changes. Full sync replaces the view when history is unavailable or the epoch changes. Expiry here is a simplified removal event. Real keys carry deadlines and can expire independently. There is no automatic failover or guarantee of zero data loss.</p>' : ""}`;
  }
  box.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.step != null) i = +b.dataset.step;
    switch (b.id) {
      case "swap":
        op = op === "SET" ? "GET" : "SET";
        i = 0;
        break;
      case "back":
        i--;
        break;
      case "advance":
        i = (i + 1) % steps.length;
        break;
      case "write":
        val = val === "jade" ? "blue" : "jade";
        rev++;
        message =
          "Primary acknowledged SET. The replica still shows its previous revision.";
        break;
      case "expire":
        val = "—";
        rev++;
        message = "Deadline reached on the primary.";
        break;
      case "pause":
        paused = !paused;
        message = paused
          ? "Pull paused. Continue writing to build lag."
          : "Pull enabled. Choose a sync method.";
        break;
      case "sync":
      case "full":
        message =
          b.id === "sync"
            ? `Applied revisions ${seen + 1} through ${rev}.`
            : "Replaced replica state from the primary.";
        seen = rev;
        copy = val;
        break;
    }
    draw();
    const next = b.id ? $("#" + b.id) : $('[data-step="' + i + '"]');
    (next.disabled ? $("#write") || $("#advance") : next).focus();
  };
  draw();
}
const charts = [
  "Pipeline depth",
  "Concurrent clients",
  "Offered rate",
  "WAL sync · paired",
  "WAL sync · three policies",
  "Recovery time",
  "Peak memory",
  "Transport",
  "Replica overhead",
  "Replica visibility",
  "Strict writes · Redis comparison",
];
function benchmarks() {
  return `<div class="wrap page">${heading("Performance lab", "Benchmarks", "Explore 324 archived trials or compare strict writes with Redis. These tests ran on a local machine. Your browser session uses a different network path.")}
<div class="presets">${[
    [0, "Batching"],
    [2, "Tail latency"],
    [5, "Recovery"],
    [6, "Memory"],
    [10, "FluxDB vs Redis"],
  ]
    .map(([i, label]) => `<button data-preset="${i}">${label}</button>`)
    .join("")}</div>
<section class="panel bench"><div class="between"><label>Workload<select id="chart" aria-label="Workload">${charts.map((s, i) => `<option value="${i}">${s}</option>`).join("")}</select></label><label id="measureLabel">Metric<select id="measure" aria-label="Measurement">${["Throughput", "P50", "P95", "P99", "P99.9"].map((s, i) => `<option value="${i}">${s}</option>`).join("")}</select></label></div>
<div id="results" aria-live="polite">Loading archived trials…</div></section>
<div class="between pad"><a class="btn" href="/assets/bench.json" download>Download archive ↓</a><a class="textlink" href="#docs?topic=6">Methodology ↗</a></div>
<div class="section split"><h2>Reading the results</h2><div class="stack"><p>Linux loopback · AMD Ryzen 7 7435HS · GCC Release. Scheduled tests shared CPUs 12–15. Paired short runs used CPUs 6–11. These measurements describe different workloads and give no cloud guarantee.</p>
<p>At 90k/s, all five minutes passed the gate. Median trial P99 was 157 µs, but P99.9 reached a median of 11,745 µs. One trial each at 70k and 100k missed the 5 ms P99 gate. Worst P99 at 100k reached 215.227 ms.</p>
<p>One-million-key snapshot startup took 26.3% longer than the Phase 7 rerun. Always-sync SET throughput fell 7.3%. Recovery includes validation and rebuilding indexes. Per-write sync waits on storage. The comparisons do not isolate a single cause.</p></div></div></div>`;
}
function plot(data) {
  const chart = +$("#chart").value,
    measure = $("#measure"),
    index = +measure.value;
  measure.hidden = [5, 6, 9].includes(chart);
  $("#measureLabel").hidden = measure.hidden;
  $$("[data-preset]").forEach((b) =>
    b.setAttribute("aria-pressed", String(+b.dataset.preset === chart)),
  );
  const field = ["ops_s", "p50_us", "p95_us", "p99_us", "p999_us"][index];
  const unit =
    chart === 5 || chart === 9
      ? "ms"
      : chart === 6
        ? "MiB"
        : index
          ? "µs"
          : "ops/s";
  const series = [],
    trial = (name, test, key) =>
      series.push([name, data.trials.filter(test), key, field]);
  let config = [
    "8 clients · 80% reads · commands per pipeline",
    "GET · 1–1,000 clients · no pipelining",
    "8 clients · 80% reads · offered ops/s · scheduled latency includes waiting",
    "SET · 8 clients · sync policy",
    "SET · 8 clients · sync policy",
    "Startup by key count · 16 B values · elapsed recovery time",
    "Peak RSS by key count · 16 B values",
    "GET · 4 clients · 1,000 keys · native and development HTTP, plus separate authenticated runs",
    "80% reads · 8 clients · primary alone or with an async follower",
    "25 individual write-to-read visibility samples · elapsed time includes observation delay",
  ][chart];
  for (const p of [7, 8]) {
    const build = p === 7 ? "p7compare" : "release",
      name = "Phase " + p;
    if ([0, 2, 3, 8].includes(chart))
      trial(
        name,
        (t) =>
          chart === 2
            ? t.group.startsWith("p" + p + "rate")
            : t.group === "p" + p + { 0: "pipe", 3: "sync", 8: "pair" }[chart],
        (t) =>
          [t.depth, null, t.rate_target, t.sync][chart] ??
          (t.engine === "flux" ? "Solo" : "Follower"),
      );
    if (chart === 5 || chart === 6)
      for (const f of chart === 5 ? ["wal_ms", "snapshot_ms"] : ["peak_kb"])
        series.push([
          name + (chart === 5 ? (f === "wal_ms" ? " WAL" : " snapshot") : ""),
          data.capacity.filter((t) => t.build === build),
          (t) => t.keys,
          f,
        ]);
  }
  if (chart === 1)
    trial(
      "Phase 8",
      (t) => t.group === "clients",
      (t) => t.clients,
    );
  if (chart === 4)
    trial(
      "Phase 8",
      (t) => t.group === "policy",
      (t) => t.sync,
    );
  if (chart === 7)
    trial(
      "Phase 8",
      (t) => ["gateway", "p8auth"].includes(t.group),
      (t) =>
        t.group === "p8auth"
          ? "HTTP auth"
          : t.engine === "flux"
            ? "Native TCP"
            : "HTTP dev",
    );
  if (chart === 9)
    series.push(["Phase 8", data.lag, (t) => t.sample + 1, "visible_ms"]);
  if (chart === 10) {
    config = "Strict SET · 16 clients · 64-byte values · one command at a time";
    for (const name of ["FluxDB", "Redis"])
      trial(
        name,
        (t) => t.db === name,
        (t) => t.db,
      );
  }
  const bars = [];
  series.forEach(([name, rows, key, f], j) => {
    for (const k of new Set(rows.map(key))) {
      const values = rows
        .filter((x) => key(x) === k)
        .map((x) => x[f] / (chart === 6 ? 1024 : 1))
        .sort((a, b) => a - b);
      bars.push({
        j,
        name,
        k,
        v:
          (values[Math.floor(values.length / 2)] +
            values[Math.floor((values.length - 1) / 2)]) /
          2,
        values,
      });
    }
  });
  const max = Math.max(...bars.map((b) => b.v), 0.001);
  const fmt = (n) =>
    chart === 9 || chart === 5
      ? n.toFixed(3)
      : num(field === "ops_s" && chart !== 6 ? Math.round(n) : n);
  const takeaways = [
    "A pipeline sends multiple commands before waiting for replies. Compare depth 1 with 32 to see the effect of batching.",
    "Each client sends one GET at a time. More clients can increase throughput until queueing starts to dominate.",
    "The left column is the offered load. At 90,000 ops/s, all five runs met the target. One run at 100,000 ops/s exceeded the 5 ms P99 limit.",
    "Always waits for disk sync before acknowledging a write. Everysec can acknowledge sooner but risks recent writes during a power failure.",
    "Compare strict, periodic and OS-managed flushing. Faster acknowledgments can come with a larger window of data loss.",
    "WAL recovery replays writes. Snapshot recovery loads a saved image. Compare both at the same number of keys.",
    "RSS measures the server’s resident memory, including indexes and overhead. Compare builds at the same key count.",
    "HTTP adds a gateway and serialization. Authenticated runs also check credentials. The native client connects directly.",
    "Solo means the primary runs alone. Follower means a read-only replica also pulls updates.",
    "Each bar shows how long a write took to appear on the follower, including the time spent checking for it.",
    "Redis had higher median throughput. The two P99 results were close. Both engines waited for durable writes. This test does not measure all workloads.",
  ][chart];
  const reading =
    chart === 6
      ? "MiB of physical memory · lower uses less RAM"
      : chart === 5 || chart === 9
        ? "Milliseconds · lower is faster"
        : index
          ? ["", "Half", "95%", "99%", "99.9%"][index] +
            " of requests finish within this time · lower is faster · 1,000 µs = 1 ms"
          : "Completed operations per second · higher is faster";
  $("#results").innerHTML =
    `<h2>${charts[chart]} · ${unit}</h2><p>${config}</p><div class="hint"><strong>${reading}</strong><p>${takeaways}</p></div>
 <div class="legend">${series.map(([n], i) => `<span class="s${i}">${n}</span>`).join("")}</div>
 ${bars
   .sort((a, b) =>
     String(a.k).localeCompare(String(b.k), "en", { numeric: true }),
   )
   .map(({ j, name, k, v, values }) => {
     const tip = `${name} · ${num(k)} · n=${values.length} · ${fmt(values[0])}–${fmt(values.at(-1))} ${unit}`;
     return `<div class="band s${j}" tabindex="0" aria-label="${tip}, median ${fmt(v)}"><span>${num(k)}</span><div><i style="width:${(v / max) * 100}%"></i></div><b>${fmt(v)}</b><small>${tip}</small></div>`;
   })
   .join("")}
 <p class="help">${chart === 9 ? "Individual samples" : `Median per group · ${[...new Set(bars.map((x) => x.values.length))].join(" or ")} trials per group · ${chart === 10 ? "30 s per trial" : chart === 2 ? "60 s target per trial" : chart === 5 || chart === 6 ? "one dataset per run" : "2 s target per trial"}`}. Hover or focus for range and sample count. Linear scale from zero.</p>${chart === 10 ? '<p class="help">26 Dec 2026 · FluxDB experimental sequencer, four workers vs Redis 8.12.2, one I/O thread. Five alternating pairs on Linux loopback, 10,000 possible keys, one second of warm-up. Separate from the Phase 8 archive.</p><a class="textlink" download href="/assets/strict.json">Download comparison ↓</a>' : '<p class="help">Phase 7 and Phase 8 refer to earlier and later FluxDB builds.</p>'}`;
}
const reference = [
  ["PING", "Check the connection. A healthy server replies PONG."],
  [
    'SET city "New Delhi" EX 60',
    "Store a string for 60 seconds. OK confirms the write. Replacing a key also replaces its deadline.",
  ],
  ["GET city", "Read a string. A missing or expired key returns (nil)."],
  [
    "EXISTS city",
    "Check without reading the value. 1 means present, 0 means absent.",
  ],
  [
    "TTL city",
    "Read seconds remaining. −2 means missing. Native keys with no expiry return −1.",
  ],
  [
    "INCR visits",
    "Add one to an integer. A missing counter starts at 1. An existing deadline stays in place.",
  ],
  [
    "DEL city",
    "Remove one key. 1 means deleted, 0 means it was already absent.",
  ],
  ["HELP", "Print supported commands locally."],
  [
    "CLEAR",
    "Clear the visible transcript. Stored keys and command history stay intact.",
  ],
];
const guides = [
  [
    "Quick start",
    "Run your first commands",
    "Open a private browser session and try these commands in order. Choose Try to load a command, then press Enter to send it. Use synthetic data only.",
  ],
  [
    "Command reference",
    "Terminal commands",
    "The browser exposes seven database commands and two local shortcuts. Use double quotes around values with spaces. Keys accept letters, digits, dots, underscores, colons and hyphens, up to 40 characters.",
  ],
  [
    "Local installation",
    "Build from source",
    "Use Linux, CMake 3.16+, a C++20 compiler and Python 3.10+. From the repository root, build and test the server. This example uses an empty temporary data directory and binds to loopback.",
    'cmake -S . -B build -DCMAKE_BUILD_TYPE=Release\ncmake --build build -j2\nctest --test-dir build --output-on-failure\nDATA_DIR="$(mktemp -d)" BIND=127.0.0.1 ./build/fluxdb',
    "From a second shell in the same directory, run python3 flux.py PING. Expect PONG. Stop the server with Ctrl+C. Reuse the same directory to recover saved data.",
  ],
  [
    "Docker playground",
    "Run the browser demo locally",
    "Install Docker Engine, Compose 2.24.4+, Python 3 and OpenSSL. From the repository root, start the demo and wait for the containers to become healthy.",
    "bash scripts/playground.sh up",
    "Compare the printed certificate fingerprint before visiting https://127.0.0.1:8443. When finished, run bash scripts/playground.sh down. The volume is preserved.",
  ],
  [
    "HTTP API",
    "Send a browser request",
    "From the browser console on this site, use the current session cookie and the demo header. This example reads the connection status and uses one request.",
    'const response = await fetch("/play", {\n  method: "POST",\n  headers: { "Content-Type": "application/json", "X-Flux-Demo": "1" },\n  body: JSON.stringify({ args: ["PING"] })\n})\nconsole.log(await response.json())',
    "Expect result, rows, remaining requests and session lifetime in seconds. The separate private gateway requires bearer authorization for GET, PUT and DELETE on /v1/keys/{key}. PUT takes raw bytes and an optional ?ex=seconds. Never put private credentials in browser code.",
  ],
  [
    "Configuration",
    "Storage and workers",
    "Workers parse pipelined commands and route each key to a shard. SHARDS sets the partition count. WORKERS controls socket workers. DATA_DIR stores the log and snapshots. Use a fresh directory for experiments.",
    'BIND=127.0.0.1 WORKERS=4 SHARDS=16 SYNC=always DATA_DIR="$(mktemp -d)" ./build/fluxdb',
    "SYNC=always waits for a storage sync. The default everysec flushes periodically. os leaves flushing to the operating system. SNAPSHOT_SEC sets the checkpoint interval. Pin EXPECTED_DB_ID when reopening a trusted volume.",
  ],
  [
    "Benchmark method",
    "How the tests work",
    "The scheduled test targets eight clients, 80% reads, 10,000 keys, 64-byte values, 16 shards, four workers and periodic log sync. A fresh primary warms up for half a second. Latency includes waiting from the scheduled arrival.",
    null,
    "Each 60-second run must complete at least 99% of the target with zero errors and P99 at or below 5 ms. The two-second pipeline test measures commands per second in batches. The strict Redis comparison uses a separate build, workload and durability policy.",
  ],
  [
    "Recovery & limits",
    "Recover after a restart",
    "The engine validates database identity, loads a checksummed snapshot and replays later log frames. Back up the entire stopped data directory and test restoring it on a separate host.",
    null,
    "A power failure may lose recent writes under periodic sync. A disconnected write can still commit. Check the result before retrying an increment. Replica reads can lag and failover is manual. Keep the native service on a trusted network.",
  ],
  [
    "Troubleshooting",
    "Fix common issues",
    "Missing key? The demo expires keys within 120 seconds. Use TTL to check the deadline. A session allows 12 keys and 128 UTF-8 bytes per value. INCR needs a signed integer.",
    null,
    "Quota reached? Wait until the ten-minute session ends and reload. You have 40 requests including refreshes. If the server appears offline, use Check service in Activity. Refresh the key explorer to sync another tab. Reset clears the session keys without renewing its quota.",
  ],
];
function docs() {
  return `<div class="wrap page manual"><aside><div class="eyebrow">Documentation</div><input id="findDoc" type="search" aria-label="Search documentation" placeholder="Search docs…"><div id="topics"></div></aside><article id="article"></article></div>`;
}
function bindDocs() {
  const input = $("#findDoc"),
    list = $("#topics"),
    article = $("#article");
  const requested = Number(
    new URLSearchParams(location.hash.split("?")[1]).get("topic"),
  );
  let current =
    Number.isInteger(requested) && guides[requested] ? requested : 0;
  function filter() {
    const q = input.value.trim().toLowerCase();
    list.innerHTML =
      guides
        .map((g, i) =>
          (g.join(" ") + (i === 1 ? reference.flat().join(" ") : ""))
            .toLowerCase()
            .includes(q)
            ? `<button data-topic="${i}" ${i === current ? 'aria-current="page"' : ""}>${g[0]}</button>`
            : "",
        )
        .join("") || '<p role="status">No matches. Try TTL or Docker.</p>';
  }
  function show() {
    const [label, title, desc, code, more] = guides[current];
    const commands =
      current === 0
        ? [
            [
              "SET visits 0 EX 60",
              "Store a counter for 60 seconds. Expect OK.",
            ],
            ["INCR visits", "Increase it by one. Expect 1."],
            ["GET visits", 'Read the result. Expect "1".'],
            ["TTL visits", "Check how many seconds remain."],
          ]
        : current === 1
          ? reference
          : [];
    article.innerHTML = `<div class="label">Docs &nbsp; / &nbsp; ${label}</div><h1>${title}</h1><p class="intro">${desc}</p>
  ${commands.map(([c, explain]) => `<section class="recipe"><div class="between"><code>${esc(c)}</code><button data-try="${esc(c)}" aria-label="Try ${esc(c)} in terminal">Try →</button></div><p>${esc(explain)}</p></section>`).join("")}
  ${code ? `<div class="snippet"><div class="between"><span class="label">${current === 4 ? "JavaScript" : "Shell"}</span><button class="bare" id="copySnippet">Copy</button></div><pre>${esc(code)}</pre></div>` : ""}
  ${more ? `<p>${more}</p>` : ""}
  ${current < 2 ? '<div class="hint"><strong>Keyboard shortcuts</strong><p>↑ ↓ browse history · Tab completes a command or key · Ctrl+U clears input · Ctrl+L clears output · Esc exits expanded view.</p></div>' : ""}
  <div class="between pad"><a class="textlink" href="${current === 6 ? "#benchmarks" : "#play"}">${current === 6 ? "Explore benchmarks" : "Open terminal"} ↗</a><button data-topic="${(current + 1) % guides.length}">${guides[(current + 1) % guides.length][0]} →</button></div>`;
    filter();
    const active = list.querySelector("[aria-current]");
    if (active && list.scrollWidth > list.clientWidth)
      list.scrollLeft = active.offsetLeft - list.offsetLeft - 6;
  }
  input.oninput = filter;
  $(".manual").onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.topic != null) {
      input.value = "";
      location.hash = "docs?topic=" + b.dataset.topic;
      filter();
    }
    if (b.dataset.try) {
      queuedExample = b.dataset.try;
      location.hash = "play";
    }
    if (b.id === "copySnippet")
      try {
        await navigator.clipboard.writeText($(".snippet pre").textContent);
        notify("Copied to clipboard.");
      } catch {
        notify("Select the code to copy it.");
      }
  };
  show();
}
async function bindLabs() {
  if (route === "docs") bindDocs();
  if (route === "architecture") lab();
  if (route !== "benchmarks") return;
  const target = $("#results");
  try {
    const data = await (await fetch("/assets/bench.json")).json();
    if (!target.isConnected) return;
    const redraw = async () => {
      if ($("#chart").value !== "10") return plot(data);
      target.textContent = "Loading comparison…";
      try {
        const comparison = await (await fetch("/assets/strict.json")).json();
        if (target.isConnected && $("#chart").value === "10") plot(comparison);
      } catch {
        if (target.isConnected && $("#chart").value === "10")
          target.textContent = "Comparison unavailable. Reload to retry.";
      }
    };
    $$("[data-preset]").forEach(
      (b) =>
        (b.onclick = () => {
          $("#chart").value = b.dataset.preset;
          $("#chart").onchange();
        }),
    );
    $("#chart").onchange = () => {
      $("#measure").value = $("#chart").value === "2" ? "3" : "0";
      redraw();
    };
    $("#measure").onchange = redraw;
    redraw();
  } catch {
    target.textContent = "Benchmark data unavailable. Reload to retry.";
  }
}

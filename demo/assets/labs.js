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
];
function benchmarks() {
  return `<div class="wrap page">${heading("Historical · Phase 8", "Local benchmarks", "324 trials · 328.9 million successful operations across configurations. All results were collected locally.")}
<section class="panel"><div class="between"><select id="chart" aria-label="Workload">${charts.map((s, i) => `<option value="${i}">${s}</option>`).join("")}</select><select id="measure" aria-label="Measurement">${["Throughput", "P50", "P95", "P99", "P99.9"].map((s, i) => `<option value="${i}">${s}</option>`).join("")}</select></div>
<div id="results" aria-live="polite">Loading archived trials…</div></section>
<div class="between pad"><a class="btn" href="/assets/bench.json" download>Download measurements ↓</a><a class="textlink" href="#docs">Methodology ↗</a></div>
<div class="section split"><h2>Reading the results</h2><div class="stack"><p>Linux loopback · AMD Ryzen 7 7435HS · GCC Release. Scheduled tests shared CPUs 12–15. Paired short runs used CPUs 6–11. These measurements describe different workloads and give no cloud guarantee.</p>
<p>At 90k/s, all five minutes passed the gate. Median trial P99 was 157 µs, but P99.9 reached a median of 11,745 µs. One trial each at 70k and 100k missed the 5 ms P99 gate. Worst P99 at 100k reached 215.227 ms.</p>
<p>One-million-key snapshot startup took 26.3% longer than the Phase 7 rerun. Always-sync SET throughput fell 7.3%. Recovery includes validation and rebuilding indexes. Per-write sync waits on storage. The comparisons do not isolate a single cause.</p></div></div></div>`;
}
function plot(data) {
  const chart = +$("#chart").value,
    measure = $("#measure"),
    index = +measure.value;
  measure.hidden = [5, 6, 9].includes(chart);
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
        v: values[Math.floor(values.length / 2)],
        values,
      });
    }
  });
  const max = Math.max(...bars.map((b) => b.v), 0.001);
  const fmt = (n) =>
    chart === 9 || chart === 5
      ? n.toFixed(3)
      : num(field === "ops_s" && chart !== 6 ? Math.round(n) : n);
  $("#results").innerHTML = `<h2>${charts[chart]} · ${unit}</h2><p>${config}</p>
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
 <p class="help">${chart === 9 ? "Individual samples" : `Median per group · ${[...new Set(bars.map((x) => x.values.length))].join(" or ")} trial(s) each · ${chart === 2 ? "60 s target per trial" : chart === 5 || chart === 6 ? "one dataset per run" : "2 s target per trial"}`}. Hover or focus for range and sample count. Linear scale from zero.</p>`;
}
function docs() {
  return `<div class="wrap page">${heading("Documentation", "Developer guide", "Run a private demo or explore the database directly on a trusted Linux workstation.")}
<div class="doc">${[
    [
      "Quick start",
      "Open the playground and choose Run step 1. Store username, read it, then increment a counter. Select Shards to inspect placement. Use synthetic data only.",
      "SET username Raja\nGET username\nSET counter 0 EX 60\nINCR counter\nTTL counter",
    ],
    [
      "Local installation",
      "Use Linux, CMake 3.16+, a C++20 compiler and Python 3.10+. Run from the repository root. Use a second terminal for python3 flux.py PING.",
      'cmake -S . -B build -DCMAKE_BUILD_TYPE=Release\ncmake --build build -j2\nctest --test-dir build --output-on-failure\nDATA_DIR="$(mktemp -d)" ./build/fluxdb',
    ],
    [
      "Docker playground",
      "Docker Engine, Compose 2.24.4+ and OpenSSL are required. The local helper creates isolated credentials and a self-signed certificate. Open https://127.0.0.1:8443 after checking its fingerprint.",
      "bash scripts/playground.sh up\nbash scripts/playground.sh down",
    ],
    [
      "Command reference",
      help +
        " The demo adds a 120-second expiry by default. INCR preserves the existing deadline. TTL returns seconds, −2 for missing keys and −1 for persistent native keys. Native INFO, SAVE and SYNC stay private.",
    ],
    [
      "API reference",
      "POST /play takes a same-origin session cookie, X-Flux-Demo header set to 1 and a JSON args array. Responses include result, rows, remaining requests and lifetime in seconds. REFRESH reads indexed keys. RESET retires the namespace. The separate private gateway uses bearer authorization for GET, PUT and DELETE on /v1/keys/{key}. PUT accepts ?ex=seconds.",
      '{"args":["SET","city","Jaipur","EX","60"]}',
    ],
    [
      "Architecture & configuration",
      "Workers parse pipelined requests and route keys to locked shards. SHARDS selects the partition count. DATA_DIR holds the log and snapshots. SYNC selects always, everysec or os. SNAPSHOT_SEC controls the checkpoint interval. Pin EXPECTED_DB_ID when reusing a trusted volume.",
    ],
    [
      "Performance methodology",
      "For the scheduled comparison, warm a fresh primary for 0.5 s. Use 16 shards, four workers, everysec, 10,000 keys, 64-byte values and eight clients. Include queueing from scheduled arrival. Require 99% of target throughput, zero errors and P99 ≤ 5 ms in each 60-second run. Short pipelines measure a different workload.",
    ],
    [
      "Reliability & limitations",
      "Check identity and checksums on recovery. Back up complete stopped directories and rehearse restores. Everysec can lose recent writes on power failure. Replication is asynchronous. Native clients require a trusted network.",
    ],
    [
      "Troubleshooting",
      "Check service from Activity after a disconnect. Refresh synchronizes tabs that share a cookie. A page load, a refresh or a submitted request consumes quota. After 40 requests wait until the 10-minute session expires, then reload. Keys expire within 120 seconds. Use at most 12 keys with 128 UTF-8 bytes per value.",
    ],
  ]
    .map(
      ([title, text, code], i) =>
        `<section><span class="label">0${i + 1}</span><div><h2>${title}</h2><p>${esc(text)}</p>${code ? `<pre>${esc(code)}</pre>` : ""}</div></section>`,
    )
    .join("")}</div></div>`;
}
async function bindLabs() {
  if (route === "architecture") lab();
  if (route !== "benchmarks") return;
  const target = $("#results");
  try {
    const data = await (await fetch("/assets/bench.json")).json();
    if (!target.isConnected) return;
    $("#chart").onchange = () => {
      $("#measure").value = $("#chart").value === "2" ? "3" : "0";
      plot(data);
    };
    $("#measure").onchange = () => plot(data);
    plot(data);
  } catch {
    target.textContent = "Benchmark data unavailable. Reload to retry.";
  }
}

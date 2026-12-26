"use strict";
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const esc = (x) =>
  String(x).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const num = (x) => x.toLocaleString("en-US", { maximumFractionDigits: 2 });
const bytes = (s) => new TextEncoder().encode(s).length;
const guide = [
  "SET username Raja",
  "GET username",
  "SET counter 0",
  "INCR counter",
  "GET counter",
];
const tips = [
  "Store a string in your private namespace.",
  "Read it back from the primary.",
  "Create an integer counter.",
  "Increment it atomically without extending its TTL.",
  "Read the updated counter.",
];
const help =
  "SET key value [EX 1–120]\nGET key · DEL key · EXISTS key\nINCR key · TTL key · PING\nHELP · CLEAR (local)\nUse double quotes around values with spaces.";
const verbs = [
  "SET",
  "GET",
  "DEL",
  "EXISTS",
  "INCR",
  "TTL",
  "PING",
  "HELP",
  "CLEAR",
];
let state = { rows: [], remaining: null, commands: 0 },
  until = 0,
  online = "Checking",
  logs = [],
  historyList = [],
  samples = [],
  pending = false,
  step = 0,
  idx = 0,
  draft = "",
  page = 0,
  detail = "",
  search = "",
  order = "key",
  layout = "table",
  lastShard = null,
  selected = 0,
  lastAction = "",
  route = "",
  timer,
  toastTimer;
const main = $("#main");
function notify(s) {
  clearTimeout(toastTimer);
  $("#notice").textContent = s;
  toastTimer = setTimeout(() => ($("#notice").textContent = ""), 3600);
}
function timeLeft(t) {
  return Math.max(0, Math.ceil((t - Date.now()) / 1000));
}
const mmss = (s) => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
function live() {
  return state.rows.filter((r) => r.end > Date.now());
}
function status() {
  return `<span class="status" data-status>${online}</span>`;
}
function heading(label, title, desc) {
  return `<div class="eyebrow">${label}</div><h1>${title}</h1><p class="intro">${desc}</p>`;
}
function metric(n, u, t) {
  return `<div class="metric"><b>${n}<span>${u}</span></b><p>${t}</p></div>`;
}
function pixelLogo() {
  const letters = [
    [31, 16, 16, 30, 16, 16, 16],
    [24, 8, 8, 8, 8, 8, 14],
    [0, 0, 17, 17, 17, 19, 13],
    [0, 0, 17, 10, 4, 10, 17],
    [30, 17, 17, 17, 17, 17, 30],
    [30, 17, 17, 30, 17, 17, 30],
  ];
  let pixels = "";
  letters.forEach((rows, i) =>
    rows.forEach((row, y) => {
      for (let x = 0; x < 5; x++)
        if (row & (16 >> x))
          pixels +=
            '<rect x="' +
            (i * 36 + x * 6) +
            '" y="' +
            y * 6 +
            '" width="5.2" height="5.2" rx=".6"/>';
    }),
  );
  return (
    '<svg class="pixel" aria-hidden="true" viewBox="0 0 210 42">' +
    pixels +
    "</svg>"
  );
}
function terminal(preview = false) {
  return `<div class="terminal ${preview ? "preview" : ""}"><div class="bar"><div class="inline"><span class="lights" aria-hidden="true"><i></i><i></i><i></i></span>fluxdb-cli</div><div class="inline">${status()}<button class="bare" data-act="clear" aria-label="Clear terminal" title="Clear terminal (Ctrl + L)">Clear</button><button type="button" class="bare expand" data-act="expand" aria-label="Expand terminal" aria-pressed="false" title="Expand terminal"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 7V2h5M13 2h5v5M18 13v5h-5M7 18H2v-5"/></svg></button></div></div>
<div class="termout" role="log" aria-label="Command results" tabindex="0"></div>
<form class="inputline" id="command"><span class="mint mono">fluxdb ❯</span><input id="line" aria-label="Database command" placeholder="Enter a command" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="primary">Run ↵</button></form>
<div class="examples">${["PING", "SET username Raja", "GET username", "HELP"].map((c) => `<button data-example="${c}">${c}</button>`).join("")}</div></div>`;
}
function home() {
  return `<div class="halo"><div class="wrap"><section class="hero"><div><div class="kicker"><span>v0.8.0</span> C++20 <i></i> Linux</div>
<h1>Fast in memory.<br><span class="mint">Backed by disk.</span></h1>
<p>FluxDB is a key-value database with sharded storage, a write-ahead log and asynchronous replication. Try it right in your browser.</p>
<div class="actions"><a href="#play" class="btn primary"><span class="mono">&gt;_</span> Open terminal</a><a href="#docs" class="btn">Read the docs <span>→</span></a></div></div>
${terminal(true)}</section></div></div>
<div class="wrap"><section class="stats"><div class="between"><span class="label">Local benchmarks</span><a href="#benchmarks">Explore results →</a></div><div class="numbers">${metric("793,895", "cmd/s", "Pipelined throughput · 32 per batch") + metric("90,000", "ops/s", "Target met in five 60-second runs") + metric("157", "µs", "P99 latency at 90k ops/s") + metric("1M", "keys", "Verified after recovery")}</div></section>
<section class="section split"><div><div class="eyebrow">Architecture</div><h2>From socket to disk.</h2><p>Trace a write through the engine, step through a restart or see what happens when a replica falls behind.</p><a class="btn pad" href="#architecture">Explore the engine →</a></div><img src="/assets/stack.svg" width="540" alt="Network, in-memory storage and write-ahead log layers"></section>
<section class="section split"><div><div class="eyebrow">Developer resources</div><h2>Start with a counter.</h2><p>Run the guided terminal tutorial, then inspect your keys and watch them expire.</p><a class="textlink" href="#play">Try the tutorial →</a></div>
<div class="features">${[
    [
      "Inspect storage shards",
      "See how your keys are distributed across 16 shards.",
      "#shards",
    ],
    [
      "Resume an agent task",
      "Save and read a temporary checkpoint in the Memory Lab.",
      "/agents/",
    ],
    [
      "Understand the limits",
      "Review durability, isolation and recovery before using real data.",
      "#docs",
    ],
  ]
    .map(
      ([a, b, url], i) =>
        `<div><code>0${i + 1}</code><div><h3><a href="${url}">${a} ↗</a></h3><p>${b}</p></div></div>`,
    )
    .join("")}</div></section></div>`;
}
function workspace(tab) {
  return `<div class="wrap page"><div class="between"><div class="eyebrow">Live session</div>${status()}</div><div class="between"><h1>Terminal workspace</h1><button data-act="reset">Reset session</button></div>
<div class="tokens mono muted"><span data-time></span> · <span data-quota></span> · <span data-keys></span></div>
<div class="tabs">${[
    ["play", "Terminal"],
    ["keys", "Key explorer"],
    ["shards", "Shards"],
    ["activity", "Activity"],
  ]
    .map(
      ([k, v]) =>
        `<a href="#${k}" ${tab === k ? 'aria-current="page"' : ""}>${v}</a>`,
    )
    .join("")}</div>
${tab === "play" ? `<div class="workspace">${terminal()}<div class="panel guide" id="guide"></div></div><p class="help">↑ ↓ History &nbsp; · &nbsp; Tab to complete a command &nbsp; · &nbsp; Enter to run &nbsp; · &nbsp; Use synthetic values only.</p>` : ""}
${
  ["keys", "play"].includes(tab)
    ? `<section class="panel pad"><div class="between"><h2>Session keys</h2><div class="actions"><button data-act="refresh">Refresh</button><button data-act="add" class="primary">+ New key</button></div></div>
<div class="tools"><input type="search" id="search" aria-label="Search keys" placeholder="Search keys" value="${esc(search)}"><select id="order" aria-label="Sort keys">${[
        ["key", "Key A–Z"],
        ["size", "Largest first"],
        ["ttl", "Expiring first"],
        ["new", "Most recent"],
      ]
        .map(
          ([k, v]) =>
            `<option value="${k}" ${k === order ? "selected" : ""}>${v}</option>`,
        )
        .join(
          "",
        )}</select><button data-act="layout" id="layout">${layout === "table" ? "Detail view" : "Table view"}</button></div><div id="rows"></div></section>`
    : '<div id="viz"></div>'
}
</div>`;
}
function tutorial() {
  if (!$("#guide")) return;
  $("#guide").innerHTML =
    `<div class="between"><span class="label">Guided tutorial</span><code>${Math.min(step + 1, 5)} / 5</code></div><div class="progress"><div style="width:${step * 20}%"></div></div>${step === 5 ? '<h2>Counter verified</h2><p>Explore your keys or repeat the exercise.</p><button data-act="again">Start again</button>' : `<h2>${["Write a key", "Read a key", "Create a counter", "Increment", "Check the result"][step]}</h2><p>${tips[step]}</p><code>${guide[step]}</code><button data-act="next">Run step ${step + 1} →</button>`}`;
}
function updateLog() {
  const box = $(".termout");
  if (!box) return;
  box.innerHTML = logs.length
    ? logs
        .map(
          ({ c, result, ms, error }, i) =>
            `<div class="log"><button class="copy" data-copy="${i}" aria-label="Copy command and output">Copy</button><span class="prompt">❯</span><span class="cmd">${esc(c.split(" ")[0])}</span>${esc(c.slice(c.split(" ")[0].length))}<br><span class="${error ? "bad" : ""}">${esc(result)}</span><small>${ms == null ? "local" : ms.toFixed(1) + " ms"}</small></div>`,
        )
        .join("")
    : `<div class="welcome">${pixelLogo()}<div>FluxDB shell <span>v0.8.0</span></div><div class="muted">Type <code>HELP</code> for commands or try <code>PING</code>.</div><div class="limits">Session keys expire within 120s. Use test data.</div></div>`;
  box.scrollTop = box.scrollHeight;
}
function table() {
  if (!$("#rows")) return;
  let items = live()
    .filter((x) => x.key.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) =>
      order === "key"
        ? a.key.localeCompare(b.key)
        : order === "size"
          ? bytes(b.value) - bytes(a.value)
          : order === "new"
            ? b.updated - a.updated
            : a.end - b.end,
    );
  page = Math.min(page, Math.max(0, Math.ceil(items.length / 5) - 1));
  const cur = items.find((x) => x.key === detail) || items[0],
    ttl = (x) => `<span data-ttl="${x.end}">${timeLeft(x.end)}s</span>`;
  const actions = (x) =>
    `<button class="bare" data-edit="${x.key}">Edit</button><button class="bare bad" data-del="${x.key}">Delete</button>`;
  $("#rows").innerHTML = !cur
    ? `<div class="empty">${search ? "No matching keys. Change the search." : "No keys yet. Run SET or create a key above."}</div>`
    : layout === "detail"
      ? `<div class="keydetail"><div class="examples">${items.map((x) => `<button data-detail="${x.key}">${x.key}</button>`).join("")}</div><h3>${cur.key}</h3><pre>${esc(JSON.stringify(cur.value))}</pre><p>String · ${bytes(cur.value)} bytes · Shard ${cur.shard} · ${ttl(cur)} left</p><small>Updated ${new Date(cur.updated).toLocaleTimeString()}</small><div class="actions">${actions(cur)}</div></div>`
      : `<table class="table"><thead><tr><th>Key</th><th>Value</th><th>Bytes</th><th>TTL</th><th>Shard</th><th aria-label="Actions"></th></tr></thead><tbody>${items
          .slice(page * 5, page * 5 + 5)
          .map(
            (x) =>
              `<tr><td><button class="bare" data-detail="${x.key}">${x.key}</button></td><td>${esc(x.value) || '""'}</td><td>${bytes(x.value)}</td><td>${ttl(x)}</td><td>${x.shard}</td><td>${actions(x)}</td></tr>`,
          )
          .join(
            "",
          )}</tbody></table><div class="between pad"><button data-act="prev" ${page ? "" : "disabled"}>Previous</button><small>Page ${page + 1} of ${Math.ceil(items.length / 5)}</small><button data-act="more" ${items.length > (page + 1) * 5 ? "" : "disabled"}>Next</button></div>`;
}
function tick() {
  $$("[data-status]").forEach((el) => {
    el.textContent = pending ? "Running…" : online;
    el.className =
      "status " +
      (online === "Connected" ? "" : online === "Offline" ? "bad" : "warn");
  });
  if ($("[data-time]")) {
    $("[data-time]").textContent = until
      ? mmss(timeLeft(until)) + " left"
      : "Connecting…";
    $("[data-quota]").textContent =
      (state.remaining ?? "—") + " / 40 requests left";
    $("[data-keys]").textContent = live().length + " / 12 keys";
  }
  $$("[data-ttl]").forEach(
    (x) => (x.textContent = timeLeft(+x.dataset.ttl) + "s"),
  );
  if (until && Date.now() >= until && online !== "Expired") {
    online = "Expired";
    state.rows = [];
    refreshUI();
    notify("Session expired. Reload to start a new session.");
    return;
  }
  if (state.rows.length !== live().length) {
    const expired = state.rows.find((x) => x.end <= Date.now());
    lastShard = expired.shard;
    lastAction = "Expired " + expired.key;
    state.rows = live();
    table();
    visuals();
  }
}
function refreshUI() {
  updateLog();
  tutorial();
  table();
  visuals();
  tick();
}
function parse(text) {
  const a = [],
    rx = /"(?:\\.|[^"\\])*"|[^\s"]+/gy;
  let i = 0;
  while (i < text.length) {
    if (/\s/.test(text[i])) {
      i++;
      continue;
    }
    rx.lastIndex = i;
    const m = rx.exec(text);
    if (!m || (rx.lastIndex < text.length && !/\s/.test(text[rx.lastIndex])))
      throw Error("Check quotes and spaces.");
    a.push(m[0][0] === '"' ? JSON.parse(m[0]) : m[0]);
    i = rx.lastIndex;
  }
  if (!a.length) throw Error("Enter a command.");
  a[0] = a[0].toUpperCase();
  return a;
}
function log(c, result, ms, error = false) {
  logs.push({ c, result, ms, error });
  logs = logs.slice(-40);
  updateLog();
}
async function run(c, quiet = false) {
  if (pending) {
    notify("Wait for the current command.");
    return false;
  }
  c = c.trim();
  if (!quiet) {
    historyList.push(c);
    historyList = historyList.slice(-40);
    idx = historyList.length;
  }
  let args;
  try {
    args = parse(c);
  } catch (e) {
    log(c, e.message, null, true);
    return false;
  }
  const [op, key] = args;
  if (op === "HELP") {
    log(c, help);
    return true;
  }
  if (op === "CLEAR") {
    logs = [];
    updateLog();
    return true;
  }
  if (bytes(JSON.stringify({ args })) > 256) {
    notify("Request exceeds 256 bytes.");
    return false;
  }
  pending = true;
  tick();
  const start = performance.now(),
    prev = live().find((x) => x.key === key);
  try {
    const res = await fetch("/play", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Flux-Demo": "1" },
      body: JSON.stringify({ args }),
      signal: AbortSignal.timeout(7000),
    });
    const data = await res.json().catch(() => null),
      ms = performance.now() - start;
    if (data?.rows) {
      until = Date.now() + data.lifetime * 1000;
      state = {
        ...data,
        rows: data.rows.map((x) => ({ ...x, end: Date.now() + x.ms })),
      };
    }
    online =
      res.status === 429
        ? "Quota reached"
        : res.status >= 500
          ? "Offline"
          : "Connected";
    if (res.status === 429 && !data) {
      online = "Rate limited";
      throw Error("Too many requests. Retry in a few seconds.");
    }
    if (res.status === 429) state.remaining = 0;
    if (!quiet)
      samples.push({
        op,
        key,
        ms,
        ok: res.ok,
        time: new Date().toLocaleTimeString(),
      });
    if (!res.ok)
      throw Error(
        res.status === 429
          ? "Quota reached. Wait for the session to expire."
          : data?.error || "Database unavailable. Retry shortly.",
      );
    if (op === "RESET") {
      draft = "";
      if ($("#line")) $("#line").value = "";
      logs = [];
      historyList = [];
      samples = [];
      step = page = idx = 0;
      detail = search = "";
      lastShard = null;
      lastAction = "";
      if ($("#search")) $("#search").value = "";
      notify("Session keys cleared.");
      return true;
    }
    if (["SET", "INCR", "DEL"].includes(op)) {
      lastShard = state.rows.find((x) => x.key === key)?.shard ?? prev?.shard;
      lastAction = op + " " + key;
      if (lastShard != null) selected = lastShard;
    }
    if (!quiet)
      log(
        c,
        data.result === null
          ? "(nil)"
          : op === "GET"
            ? JSON.stringify(data.result)
            : String(data.result),
        ms,
      );
    if (c === guide[step] && data.result !== null) step++;
    return true;
  } catch (e) {
    if (e.name === "TypeError" || e.name === "TimeoutError") online = "Offline";
    const msg =
      online === "Offline"
        ? "Database unavailable. Use Refresh to reconnect."
        : e.message;
    if (!quiet) log(c, msg, performance.now() - start, true);
    notify(msg);
    return false;
  } finally {
    pending = false;
    refreshUI();
  }
}
function edit(name) {
  const f = $("#editor form"),
    x = live().find((x) => x.key === name);
  f.elements.value.setCustomValidity("");
  f.elements.key.value = x?.key || "";
  f.elements.key.readOnly = !!x;
  f.elements.value.value = x?.value || "";
  f.elements.ttl.value = 120;
  $("#editor").showModal();
}
$("#editor form").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target.elements;
  if (bytes(f.value.value) > 128) {
    f.value.setCustomValidity("Maximum 128 UTF-8 bytes");
    f.value.reportValidity();
    return;
  }
  $("#editor").close();
  if (
    await run(
      "SET " +
        f.key.value +
        " " +
        JSON.stringify(f.value.value) +
        " EX " +
        f.ttl.value,
    )
  )
    notify("Key saved.");
};
$("#editor input[name=value]").oninput = (e) => e.target.setCustomValidity("");
$("#editor input[name=key]").pattern = "[A-Za-z0-9_.:\\-]{1,40}";
let queuedExample = "";
function toggleTerminal() {
  const box = $(".terminal");
  if (!box) return;
  const open = box.classList.toggle("expanded");
  const b = box.querySelector(".expand");
  b.setAttribute("aria-pressed", String(open));
  b.title = open ? "Restore terminal (Esc)" : "Expand terminal";
  b.setAttribute("aria-label", b.title);
  for (const el of $$("header, footer, main *")) {
    if (el.contains(box) || box.contains(el)) continue;
    if (el.parentElement.contains(box)) el.inert = open;
  }
  $("#line").focus();
  $(".termout").scrollTop = $(".termout").scrollHeight;
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $(".terminal.expanded")) toggleTerminal();
});
function bindWork() {
  if ($("#command")) {
    $("#line").value = queuedExample || (route === "home" ? "PING" : "");
    if (queuedExample) {
      queuedExample = "";
      $("#line").focus();
    }
    $(".termout").onclick = (e) => {
      if (!e.target.closest("button") && !window.getSelection().toString())
        $("#line").focus();
    };
    $("#command").onsubmit = (e) => {
      e.preventDefault();
      const line = $("#line");
      if (pending) return;
      const c = line.value;
      line.value = "";
      run(c);
      line.focus();
    };
    $("#line").onkeydown = (e) => {
      const f = e.target;
      if (e.ctrlKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        logs = [];
        updateLog();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "u") {
        e.preventDefault();
        f.value = "";
        return;
      }
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        if (idx === historyList.length) draft = f.value;
        idx = Math.min(
          historyList.length,
          Math.max(0, idx + (e.key === "ArrowUp" ? -1 : 1)),
        );
        f.value = historyList[idx] ?? draft;
        f.setSelectionRange(f.value.length, f.value.length);
      }
      if (e.key === "Tab" && !e.shiftKey && f.value) {
        const parts = f.value.split(" "),
          s = parts.pop(),
          list = parts.length ? live().map((x) => x.key) : verbs,
          m = list.filter((x) => x.toLowerCase().startsWith(s.toLowerCase()));
        if (s && m.length === 1 && s !== m[0]) {
          e.preventDefault();
          f.value = [...parts, m[0]].join(" ") + (parts.length ? "" : " ");
        }
      }
    };
  }
  if ($("#search")) {
    $("#search").oninput = (e) => {
      search = e.target.value;
      page = 0;
      table();
    };
    $("#order").onchange = (e) => {
      order = e.target.value;
      page = 0;
      table();
    };
  }
  refreshUI();
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (b.classList.contains("menu")) {
    $("#nav").classList.toggle("open");
    b.setAttribute("aria-expanded", $("#nav").classList.contains("open"));
    return;
  }
  if ("close" in d) b.closest("dialog").close();
  if (b.id === "resetYes") {
    $("#confirm").close();
    await run("RESET");
  }
  if (d.example) {
    $("#line").value = d.example;
    $("#line").focus();
  }
  if (d.copy != null) {
    const item = logs[+d.copy];
    try {
      await navigator.clipboard.writeText(item.c + "\n" + item.result);
      notify("Copied command and output.");
    } catch {
      notify("Clipboard unavailable. Select the output to copy.");
    }
  }
  if (d.edit) edit(d.edit);
  if (d.del) await run("DEL " + d.del);
  if (d.detail) {
    detail = d.detail;
    layout = "detail";
    $("#layout").textContent = "Table view";
    table();
  }
  switch (d.act) {
    case "expand":
      toggleTerminal();
      break;
    case "next":
      await run(guide[step]);
      break;
    case "again":
      step = 0;
      tutorial();
      break;
    case "clear":
      logs = [];
      updateLog();
      break;
    case "reset":
      $("#confirm").showModal();
      break;
    case "refresh":
      if (await run("REFRESH", true)) notify("Keys refreshed.");
      break;
    case "add":
      edit();
      break;
    case "prev":
      page--;
      table();
      break;
    case "more":
      page++;
      table();
      break;
    case "layout":
      layout = layout === "table" ? "detail" : "table";
      b.textContent = layout === "table" ? "Detail view" : "Table view";
      table();
      break;
  }
});
function render() {
  if ($(".terminal.expanded")) toggleTerminal();
  route = location.hash.slice(1).split("?")[0] || "home";
  if (
    ![
      "play",
      "keys",
      "shards",
      "activity",
      "docs",
      "benchmarks",
      "architecture",
    ].includes(route)
  )
    route = "home";
  clearInterval(timer);
  if (route === "activity") {
    let checks = 0;
    timer = setInterval(() => {
      if (++checks >= 3) clearInterval(timer);
      if (
        !document.hidden &&
        !pending &&
        state.remaining > 5 &&
        timeLeft(until)
      )
        run("REFRESH", true);
    }, 15000);
  }
  const work = ["play", "keys", "shards", "activity"].includes(route);
  $("#nav").classList.remove("open");
  $(".menu").setAttribute("aria-expanded", "false");
  $$("#nav a").forEach((x) => {
    if (x.hash === "#" + (work ? "play" : route))
      x.setAttribute("aria-current", "page");
    else x.removeAttribute("aria-current");
  });
  $("#notice").textContent = "";
  main.innerHTML = work
    ? workspace(route)
    : route === "architecture"
      ? architecture()
      : route === "benchmarks"
        ? benchmarks()
        : route === "docs"
          ? docs()
          : home();
  document.title =
    (work
      ? "Playground"
      : $("#nav [aria-current]")?.textContent || "Overview") + " · FluxDB";
  window.scrollTo({ top: 0, behavior: "instant" });
  main.focus({ preventScroll: true });
  if (work || route === "home") bindWork();
  else bindLabs();
}
window.addEventListener("hashchange", render);
window.addEventListener("DOMContentLoaded", () => {
  render();
  if (!["docs", "architecture", "benchmarks"].includes(route))
    run("REFRESH", true);
  setInterval(tick, 1000);
});
window.addEventListener("hashchange", () => {
  if (
    !until &&
    !pending &&
    ["home", "play", "keys", "shards", "activity"].includes(route)
  )
    run("REFRESH", true);
});
$("#toTop").onclick = () => {
  window.scrollTo({ top: 0 });
  $(".nav .brand").focus({ preventScroll: true });
};

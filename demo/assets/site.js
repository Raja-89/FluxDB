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
function terminal(preview = false) {
  return `<div class="terminal ${preview ? "preview" : ""}"><div class="bar"><div class="inline"><span class="mint mono">&gt;_</span> FluxDB CLI</div><div class="inline">${status()}<button class="bare" data-act="clear" aria-label="Clear terminal">Clear</button></div></div>
<div class="termout" role="log" aria-label="Command results" tabindex="0"></div>
<form class="inputline" id="command"><span class="mint mono">❯</span><input id="line" aria-label="Database command" placeholder="Enter a command" autocomplete="off" autocapitalize="off" spellcheck="false"><button class="primary">Run ↵</button></form>
<div class="examples">${["PING", "SET username Raja", "GET username", "HELP"].map((c) => `<button data-example="${c}">${c}</button>`).join("")}</div></div>`;
}
function home() {
  return `<div class="wrap"><section class="hero"><div><div class="eyebrow">C++20 &nbsp; / &nbsp; Key-value database</div>
<h1>In-memory storage.<br><span class="mint">Built in C++.</span></h1>
<p>FluxDB is a persistent key-value database with sharded storage, a write-ahead log, and asynchronous replication.</p>
<div class="actions"><a href="#play" class="btn primary"><span class="mono">&gt;_</span> Open playground</a><a href="#architecture" class="btn">View architecture <span>→</span></a></div></div>
<img class="art" src="/assets/stack.svg" width="600" alt="Exploded drawing of the input, memory and write-ahead log layers"></section>
<section class="stats"><div class="between"><span class="label">Local benchmarks · Phase 8</span><a href="#benchmarks">Explore results ↗</a></div><div class="numbers">${metric("793,895", "cmd/s", "Short pipeline · depth 32") + metric("90,000", "ops/s", "Five 60-second trials") + metric("157", "µs", "Median trial p99 at 90k/s") + metric("1M", "keys", "Verified after restore")}</div></section>
<section class="section split"><div><div class="eyebrow">Live playground</div><h2>Run a real command.</h2><p>Start with PING or store a value. Each key belongs to your session and expires within two minutes.</p><a href="#play" class="textlink">Open the full workspace →</a></div>${terminal(true)}</section>
<section class="section split"><div><div class="eyebrow">Under the hood</div><h2>From socket to disk.</h2><p>Follow a request through the server or replay recovery in a safe simulation.</p><a href="#docs" class="btn pad">Documentation ↗</a> <a class="btn pad" href="/agents/">Agent memory lab ↗</a></div>
<div class="features">${[
    [
      "One listener, multiple workers",
      "Nonblocking epoll workers preserve pipelined reply order.",
    ],
    [
      "16 storage shards",
      "Each shard owns its hash table, expiration index, LRU list and lock.",
    ],
    [
      "Durability and replication",
      "Checksummed log frames protect recovery. A read-only follower pulls changes asynchronously.",
    ],
  ]
    .map(
      ([a, b], i) =>
        `<div><code>0${i + 1}</code><div><h3>${a}</h3><p>${b}</p></div></div>`,
    )
    .join("")}</div></section>
<section class="section"><h2>Project boundaries</h2><p>Built by Raja Rathour as a systems engineering project. The native protocol assumes a trusted network. Replica reads may lag, checkpoints can pause requests, and failover is manual. Historical local tests included 10,000 idle connections. Phase 8 recorded 156 passed checks, 95% C++ line coverage and 328.9 million successful operations across 324 benchmark trials.</p></section></div>`;
}
function workspace(tab) {
  return `<div class="wrap page"><div class="between"><div class="eyebrow">Live session</div>${status()}</div><div class="between"><h1>Playground</h1><button data-act="reset">Reset session</button></div>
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
    : '<div class="muted">Ready for your first command.<br>Run <code>HELP</code> to see the available syntax.</div>';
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
function bindWork() {
  if ($("#command")) {
    $("#line").value = route === "home" ? "PING" : "";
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
  route = location.hash.slice(1) || "home";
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

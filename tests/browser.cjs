// Use only against an isolated, disposable loopback demo.
const { chromium } = require("playwright-core"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const [, , base, dir, mode] = process.argv;
assert.match(base, /^https:\/\/127\.0\.0\.1:\d+$/);
const sleep = (t) => new Promise((r) => setTimeout(r, t));
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || "/usr/bin/google-chrome",
    args: ["--disable-dev-shm-usage"],
  });
  const errors = [],
    expected = [];
  try {
    console.log(browser.version());
    async function open(hash = "home") {
      const p = await browser.newPage({
        ignoreHTTPSErrors: true,
        permissions: ["clipboard-read", "clipboard-write"],
        viewport: { width: 1440, height: 900 },
      });
      p.setDefaultTimeout(5500);
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("console", (m) => {
        if (m.type() === "error") {
          if (
            m.location().url === base + "/play" &&
            /400|429|503/.test(m.text())
          )
            expected.push(m.text());
          else errors.push(m.text());
        }
      });
      let loading;
      await p.route(
        "**/play",
        async (r) => {
          loading = await p.locator("[data-status]").first().textContent();
          await r.continue();
        },
        { times: 1 },
      );
      await p.goto(base + "/#" + hash, { waitUntil: "domcontentloaded" });
      await p.evaluate(() => document.fonts.ready);
      await p.waitForFunction(
        () =>
          document.querySelector("[data-status]").textContent !== "Running…",
      );
      assert.equal(loading, "Running…");
      return p;
    }
    const p = await open(mode === "down" ? "play" : "home");
    const click = (s) => p.locator(s).first().click(),
      act = (a) => click('[data-act="' + a + '"]');
    async function send(page, action, status = 200) {
      await sleep(510);
      const response = page.waitForResponse((r) => r.url() === base + "/play");
      await action();
      const r = await response;
      assert.equal(r.status(), status, await r.text());
      await page.waitForFunction(
        () =>
          document.querySelector("[data-status]")?.textContent !== "Running…",
      );
      return r.json();
    }
    const cmd = (text, status = 200, page = p) =>
      send(
        page,
        async () => {
          await page.fill("#line", text);
          await page.press("#line", "Enter");
        },
        status,
      );
    const shot = async (name) => {
      await p.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await p.screenshot({ path: dir + "/" + name + ".png" });
    };
    const tab = async (key) => {
      await click('.tabs a[href="#' + key + '"]');
      await p.waitForSelector('.tabs a[aria-current][href="#' + key + '"]');
    };
    if (mode === "down") {
      assert.match(await p.innerText("main"), /Offline/);
      await cmd("PING", 503);
      assert.match(await p.innerText(".termout"), /unavailable/);
      assert.deepEqual(errors, []);
      console.log("PASS actual backend outage");
      return;
    }
    assert.equal(await p.innerText("[data-status]"), "Connected");
    await shot("overview-1440");
    assert.equal(
      (await send(p, () => click("#command button"))).result,
      "PONG",
    );
    await click('.hero a[href="#play"]');
    await p.waitForSelector("#guide");
    assert.match(await p.innerText("#rows"), /No keys/);
    for (let i = 0; i < 5; i++) await send(p, () => act("next"));
    assert.match(await p.innerText("#guide"), /Counter verified/);
    await act("again");
    await click(".log:last-child .copy");
    assert.match(
      await p.evaluate(() => navigator.clipboard.readText()),
      /GET counter/,
    );
    await p.press("#line", "ArrowUp");
    assert.equal(await p.inputValue("#line"), "GET counter");
    await p.press("#line", "ArrowDown");
    await p.fill("#line", "PI");
    await p.press("#line", "Tab");
    assert.equal((await p.inputValue("#line")).trim(), "PING");
    for (const c of ["PING", "SET username Raja", "GET username", "HELP"]) {
      await click('[data-example="' + c + '"]');
      assert.equal(await p.inputValue("#line"), c);
    }
    await p.press("#line", "Enter");
    assert.match(await p.innerText(".termout"), /TTL/);
    await shot("terminal");
    await act("clear");
    assert.equal(await p.locator(".log").count(), 0);
    const q = await open("play");
    assert.equal((await cmd("GET username", 200, q)).result, null);
    await cmd("SET username private", 200, q);
    assert.equal((await cmd("GET username")).result, "Raja");
    console.log(
      "PASS independent cookie isolation, tutorial, history, autocomplete, copy and examples",
    );
    assert.equal((await cmd("EXISTS username")).result, 1);
    assert.ok((await cmd("TTL username")).result > 0);
    await cmd("SET short ok EX 2");
    await sleep(3100);
    assert.equal(await p.locator("[data-detail=short]").count(), 0);
    assert.equal((await cmd("GET short")).result, null);
    await cmd("EXPIRE username 4", 400);
    await cmd("SAVE", 400);
    await cmd("INCR username", 400);
    assert.match(await p.innerText(".termout"), /integer/);
    await p.fill("#line", "CLEAR");
    await p.press("#line", "Enter");
    assert.equal(await p.locator(".log").count(), 0);
    for (let i = 0; i < 4; i++) await cmd("SET k" + i + " value" + i);
    await tab("keys");
    await act("more");
    assert.match(await p.innerText("#rows"), /Page 2/);
    await act("prev");
    for (const o of ["ttl", "size", "new", "key"])
      await p.selectOption("#order", o);
    await p.fill("#search", "absent");
    assert.match(await p.innerText("#rows"), /No matching/);
    await p.fill("#search", "");
    await act("add");
    await click("#editor [data-close]");
    await act("add");
    await p.fill("[name=key]", "city");
    await p.fill("[name=value]", "New Delhi");
    await send(p, () => click("#editor .primary"));
    await click("[data-detail=city]");
    assert.match(await p.innerText(".keydetail"), /New Delhi/);
    await click("[data-edit=city]");
    await p.fill("[name=value]", "<b>Jaipur</b>");
    await send(p, () => click("#editor .primary"));
    await act("layout");
    await shot("explorer");
    await send(p, () => act("refresh"));
    await tab("play");
    assert.equal((await cmd("GET city")).result, "<b>Jaipur</b>");
    assert.equal(await p.locator("#rows b").count(), 0);
    await send(p, () => click("[data-del=city]"));
    assert.equal((await cmd("GET city")).result, null);
    assert.equal((await cmd("DEL k0")).result, 1);
    await tab("shards");
    await click('[data-shard="3"]');
    const result = await send(p, () => click("#insert")),
      row = result.rows.find((x) => x.key.startsWith("sample:"));
    assert.equal(await p.getAttribute(".hot", "data-shard"), String(row.shard));
    await shot("shards");
    await send(p, () => click('[data-del^="sample:"]'));
    assert.match(await p.innerText("#viz"), /DEL sample/);
    await tab("activity");
    await shot("activity");
    await send(p, () => act("refresh"));
    console.log(
      "PASS CRUD, TTL, validation, escaped value, pagination, shard mapping, service refresh",
    );
    await act("reset");
    await click("#confirm [data-close]");
    await act("reset");
    const reset = await send(p, () => click("#resetYes"));
    assert.equal(reset.rows.length, 0);
    await tab("play");
    assert.equal((await cmd("GET username")).result, null);
    assert.equal((await cmd("GET username", 200, q)).result, "private");
    let left = reset.remaining - 1;
    while (left-- > 0) await cmd("PING");
    await cmd("PING", 429);
    assert.match(await p.innerText(".termout"), /Quota reached/);
    console.log("PASS reset isolation, quota");
    await click('nav a[href="#architecture"]');
    await click("#swap");
    for (let i = 0; i < 6; i++) await click("#advance");
    await click('[data-lab="1"]');
    await click("#advance");
    await click("#back");
    for (let i = 0; i < 7; i++) await click('[data-step="' + i + '"]');
    assert.match(await p.innerText("#lab"), /a=8 b=2 c=9/);
    await shot("recovery");
    await click('[data-lab="2"]');
    for (const b of [
      "write",
      "pause",
      "write",
      "pause",
      "sync",
      "expire",
      "full",
    ])
      await click("#" + b);
    assert.match(await p.innerText("#lab"), /0 behind/);
    await click('[data-lab="0"]');
    await click('nav a[href="#benchmarks"]');
    await p.waitForSelector(".band");
    assert.match(await p.innerText("#results"), /793,895/);
    for (let i = 0; i < 10; i++) {
      await p.selectOption("#chart", String(i));
      if (i === 2) {
        assert.match(await p.innerText("#results"), /157/);
        await shot("latency");
      }
      if (await p.isVisible("#measure"))
        for (let j = 0; j < 5; j++) await p.selectOption("#measure", String(j));
      assert.doesNotMatch(await p.innerText("#results"), /NaN|undefined/);
      await p.locator(".band").first().focus();
      assert(await p.locator(".band small").first().isVisible());
    }
    const dl = p.waitForEvent("download");
    await click("[download]");
    assert.equal(
      JSON.parse(fs.readFileSync(await (await dl).path())).trials.length,
      324,
    );
    console.log(
      "PASS simulations and ten chart configurations with archive download",
    );
    await click('nav a[href="#docs"]');
    await click('nav a[href="#home"]');
    await p.evaluate(
      fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8"),
    );
    for (const [width, height] of [
      [1440, 900],
      [1920, 1080],
      [1280, 720],
      [768, 1024],
      [390, 844],
    ]) {
      await p.setViewportSize({ width, height });
      for (const h of [
        "home",
        "play",
        "keys",
        "shards",
        "activity",
        "architecture",
        "benchmarks",
        "docs",
      ]) {
        await p.evaluate((h) => {
          location.hash = h;
        }, h);
        await p.waitForFunction((h) => route === h, h);
        await p.waitForTimeout(105);
        if (h === "benchmarks") await p.waitForSelector(".band");
        const delta = await p.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        );
        assert.equal(delta, 0, h + " overflow " + width);
        assert(
          await p.evaluate(() =>
            [...document.images].every((i) => i.complete && i.naturalWidth),
          ),
        );
        if (width === 1440 || width === 390) {
          const issues = await p.evaluate(async () =>
            (await axe.run()).violations.map((v) => [
              v.id,
              v.nodes[0].target.join(),
            ]),
          );
          assert.deepEqual(
            issues,
            [],
            h + " axe " + width + " " + JSON.stringify(issues),
          );
        }
        if (
          (h === "home" && width !== 1440) ||
          (width === 390 && ["benchmarks", "architecture", "docs"].includes(h))
        )
          await shot(h + "-" + width);
      }
      console.log("PASS 8 routes", width, height);
    }
    await click(".menu");
    await click('nav a[href="#play"]');
    await p.waitForSelector("#line");
    await q.reload();
    await q.waitForSelector("[data-detail=username]");
    assert.match(await q.innerText("#rows"), /private/);
    await cmd("INCR count", 200, q);
    assert.ok((await cmd("TTL count", 200, q)).result > 0);
    await q.setViewportSize({ width: 390, height: 844 });
    await q.screenshot({ path: dir + "/terminal-mobile.png" });
    await q.click('a[href="#keys"]');
    await q.waitForSelector(".table");
    assert(
      await q.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await q.screenshot({ path: dir + "/keys-mobile.png" });
    await q.click('a[href="#activity"]');
    const poll = await q.waitForResponse((r) => r.url() === base + "/play", {
      timeout: 18000,
    });
    assert.equal((await poll.json()).result, "Refreshed");
    console.log(
      "PASS loading state, page reload, INCR expiry on create, populated mobile table and automatic activity check",
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS mobile menu, images, overflow and axe. Expected HTTP errors",
      expected.length,
      "unexpected",
      errors.length,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

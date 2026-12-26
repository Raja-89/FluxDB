const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const base = process.argv[2];
assert.match(base, /^https:\/\/127\.0\.0\.1:\d+$/);
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  });
  try {
    const p = await browser.newPage({
      ignoreHTTPSErrors: true,
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    p.setDefaultTimeout(5000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(base + "/#home");
    await p.waitForFunction(
      () => document.querySelector("[data-status]").textContent === "Connected",
    );
    await p.press("#line", "Enter");
    await p.waitForSelector(".log");
    assert.match(await p.innerText(".termout"), /PONG/);
    console.log("PASS HTTPS browser PING after startup");
    for (const section of [
      "home",
      "play",
      "keys",
      "shards",
      "activity",
      "architecture",
      "benchmarks",
      "docs",
    ]) {
      const visit = async () => {
        await p.evaluate((h) => (location.hash = h), section);
        await p.waitForFunction(
          (h) =>
            route === h &&
            location.hash === "#" + h &&
            (h !== "docs" ||
              document.querySelector('[data-topic="0"][aria-current]')),
          section,
        );
      };
      await visit();
      const links = p.locator('a[href^="#"]:not(.skip)');
      const count = await links.count();
      for (let i = 0; i < count; i++) {
        await visit();
        const target = await links.nth(i).getAttribute("href");
        await links.nth(i).click();
        await p.waitForFunction((hash) => {
          const [name, query] = hash.slice(1).split("?");
          if (
            location.hash !== hash ||
            route !== name ||
            !document.querySelector("main h1")
          )
            return false;
          const topic = new URLSearchParams(query).get("topic") || "0";
          return (
            name !== "docs" ||
            document.querySelector('[data-topic="' + topic + '"][aria-current]')
          );
        }, target);
      }
      console.log("PASS", section, count, "links");
    }
    await p.locator(".brand").first().focus();
    await p.keyboard.press("Shift+Tab");
    assert(
      await p.locator(".skip").evaluate((x) => document.activeElement === x),
    );
    await p.keyboard.press("Enter");
    await p.waitForFunction(
      () => document.activeElement === document.querySelector("main"),
    );
    await p.click('nav a[href="#play"]');
    await p.click('[data-act="add"]');
    await p.keyboard.press("Escape");
    assert(!(await p.isVisible("#editor")));
    await p.click('nav a[href="#docs"]');
    await p.fill("#findDoc", "INCR");
    await p.click('[data-topic="1"]');
    await p.click('[data-try="INCR visits"]');
    assert.equal(await p.inputValue("#line"), "INCR visits");
    assert.equal(await p.locator(".log").count(), 1);
    await p.click('[data-act="expand"]');
    await p.waitForSelector(".terminal.expanded");
    await p.press("#line", "Control+u");
    assert.equal(await p.inputValue("#line"), "");
    await p.press("#line", "Control+l");
    assert.equal(await p.locator(".log").count(), 0);
    await p.keyboard.press("Escape");
    assert.equal(await p.locator(".terminal.expanded").count(), 0);
    await p.click('nav a[href="#benchmarks"]');
    await p.waitForSelector(".band");
    await p.click('[data-preset="10"]');
    await p.waitForSelector(".band");
    assert.match(await p.innerText("#results"), /10,472/);
    assert.match(await p.innerText("#results"), /14,371/);
    await p.selectOption("#measure", "3");
    await p.waitForSelector(".band");
    assert.match(await p.innerText("#results"), /2,128.23/);
    await p.click('a[href="#docs?topic=6"]');
    await p.waitForSelector('[data-topic="6"][aria-current]');
    assert.match(await p.innerText("main h1"), /How the tests work/);
    console.log(
      "PASS runnable docs, shortcuts, expand, comparison and methodology",
    );
    assert.deepEqual(errors, []);
    console.log("PASS keyboard skip link and dialog close with reduced motion");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

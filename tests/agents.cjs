// Run on an isolated TLS rehearsal only. No network requests to a model provider.
const {chromium} = require("playwright-core");
const assert = require("node:assert/strict");
const base = process.argv[2];
assert.match(base, /^https:\/\/127\.0\.0\.1:\d+$/);

async function test(browser) {
  const page = await browser.newPage({ignoreHTTPSErrors:true});
  page.setDefaultTimeout(6500);
  page.on("response",r=>{if(r.status()>=400)errors.push([r.status(),r.url()]);});

  const errors = [], exchanges = [];
  page.on("pageerror", e => errors.push(e.message));
  const task = "Restart the blue counter";
  const steps = [["reviewer",{request:"Resume"}],["website_read_checkpoint",{}],
                 "Test the blue counter after restart.", "Handoff verified."];
  await page.route("**/*", async route => {
    const req = route.request();
    if (req.url().startsWith(base + "/")) return route.continue();
    if (req.url() !== "https://api.otari.ai/api/v1/chat/completions") return route.abort();
    const body = req.postDataJSON();
    const step = steps[exchanges.length];
    exchanges.push(body);
    const delta = typeof step === "string" ? {content:step} : {
      tool_calls:[{index:0,id:"call_"+exchanges.length,type:"function",
                   function:{name:step[0],arguments:JSON.stringify(step[1])}}]
    };
    const chunk = {model:"test-model",choices:[{index:0,delta,
      finish_reason:delta.content ? "stop" : "tool_calls"}]};
    await route.fulfill({contentType:"text/event-stream",headers:{"Access-Control-Allow-Origin":"*"},
      body:"data: "+JSON.stringify(chunk)+"\n\ndata: [DONE]\n\n"});
  });
  await page.goto(base+"/agents/");
  await page.waitForSelector("#ns-key");
  await page.fill("#task",task);
  await page.click("#checkpoint button");
  await page.getByText(task,{exact:true}).waitFor();
  await page.reload();
  await page.fill("#ns-key","test-only-placeholder");
  await page.click("#ns-apply");
  await page.fill("#ns-input","Resume my checkpoint");
  await page.click("#ns-send");
  try {
    await page.getByText("Handoff verified.",{exact:true}).first().waitFor();
  } catch (error) {
    console.log((await page.locator("body").innerText()).slice(-650),exchanges.map(e=>e.tools?.map(t=>t.function.name)));
    throw error;
  }
  assert.equal(exchanges.length,4);
  assert.ok(!JSON.stringify(exchanges[1]).includes(task));
  assert.ok(JSON.stringify(exchanges[2]).includes(task));
  assert.deepEqual(exchanges[1].tools.map(t=>t.function.name),["website_read_checkpoint"]);
  assert.ok(!(await page.context().cookies()).some(c=>c.value.includes("test-only")));
  assert.ok(!(await page.evaluate(()=>JSON.stringify(localStorage))).includes("test-only"));
  let writes = 0;
  page.on("request", req => {if (req.url() === base+"/play") writes++;});
  for (const approve of [false,true]) {
    const reply = approve ? "Saved after approval." : "Cancelled by visitor.";
    steps.push(["website_save_checkpoint",{task:"Inspect replica",seconds:60}],reply);
    await page.fill("#ns-input","Save Inspect replica for 60 seconds");
    await page.click("#ns-send");
    await page.locator("dialog").getByText(/Inspect replica/).waitFor();
    assert.equal(writes,0);
    await page.getByRole("button",{name:approve?"Confirm actions":"Cancel",exact:true}).click();
    await page.getByText(reply,{exact:true}).first().waitFor();
    assert.equal(writes,approve?1:0);
    await page.click("#read");
    await page.locator("#value").getByText(approve?"Inspect replica":task,{exact:true}).waitFor();
  }
  const second = await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:375,height:800}});
  await second.goto(base+"/agents/");
  await second.waitForSelector("#ns-key");
  await second.click("#read");
  await second.getByText("No active checkpoint.").waitFor();
  assert.ok(await second.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await second.fill("#task","é".repeat(49));
  await second.click("#checkpoint button");
  await second.getByText(/Use 1–96/).waitFor();
  await second.fill("#task","<b>literal</b>");
  await second.fill("#ttl","1");
  await second.click("#checkpoint button");
  await second.getByText("<b>literal</b>",{exact:true}).waitFor();
  await second.getByText(/TTL elapsed/).waitFor();
  await second.click("#read");
  await second.getByText("No active checkpoint.").waitFor();
  assert.deepEqual(errors,[]);
  console.log("PASS chat write approval and cancellation, scripted delegation, live read after reload, session isolation, mobile width, byte limit, literal text and expiry");
}
(async()=>{
  const browser = await chromium.launch({executablePath:process.env.CHROME||"/usr/bin/google-chrome"});
  try {await test(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e); process.exitCode=1;});

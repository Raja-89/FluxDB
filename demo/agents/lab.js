import { read, save } from "./site-actions.js";
const byId = id => document.getElementById(id);
let expires = 0;
function tick() {
  if (!expires) return;
  const left = Math.max(0, expires - performance.now());
  byId("life").value = left / 1000;
  byId("clock").textContent = Math.ceil(left / 1000) + "s";
  if (!left) {
    expires = 0;
    byId("value").textContent = "TTL elapsed. Read back to verify.";
  }
}
setInterval(tick, 250);
window.addEventListener("checkpoint", ({detail: {result, write, ms, remaining}}) => {
  expires = performance.now() + ms;
  tick();
  byId("value").textContent = result.task ?? "No active checkpoint.";
  byId("status").textContent = (write ? "SET" : "GET") +
    (ms ? " · Shard " + result.shard : "") + " · " + remaining + " requests left";
});
async function run(write) {
  try {
    const result = write ? await save({task: byId("task").value, seconds: byId("ttl").valueAsNumber}) : await read();
    if (!result.ok) byId("status").textContent = result.reason;
  } catch (error) {
    byId("status").textContent = error.message;
  }
}
byId("checkpoint").onsubmit = event => { event.preventDefault(); run(true); };
byId("read").onclick = () => run(false);
try {
  const {boot} = await import("./runtime/index.js");
  await boot("#agent-app", {originUrl: new URL("./", import.meta.url).href,
    sandboxWorkerUrl: new URL("./runtime/sandbox-worker.js", import.meta.url).href});
  byId("boot").hidden = true;
} catch {
  byId("boot").textContent = "Chat could not load. Reload to retry or use the direct controls above.";
}

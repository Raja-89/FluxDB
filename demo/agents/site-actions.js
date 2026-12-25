// The model can address one key only. Never return the /play snapshot to it.
const key = "agent.checkpoint";
let busy = false;

async function checkpoint(task, seconds, signal) {
  if (busy) return { ok: false, reason: "A request is already running." };
  const write = task !== undefined;
  if (write && (typeof task !== "string" || !task.trim() ||
      /[\x00-\x1f\x7f]/.test(task) || new TextEncoder().encode(task).length > 96 ||
      !Number.isInteger(seconds) || seconds < 1 || seconds > 120)) {
    return { ok: false, reason: "Use 1–96 UTF-8 bytes of plain text and 1–120 seconds." };
  }
  const args = ["SET", key, task, "EX", String(seconds)];
  busy = true;
  try {
    const response = await fetch(write ? "/play" : "/agents/checkpoint", {
      method: write ? "POST" : "GET", headers: {"X-Flux-Demo": "1", "Content-Type": "application/json"},
      body: write ? JSON.stringify({args}) : undefined, signal: signal || AbortSignal.timeout(6000)
    });
    if (!response.ok) {
      if (response.status === 429) throw Error("Session expired or quota exhausted. Try later.");
      throw Error("Database unavailable or operation refused. Read again to verify.");
    }
    const data = await response.json();
    const row = data.rows.find(item => item.key === key);
    const result = row && (write || data.result !== null)
      ? {ok: true, task: write ? task : data.result, secondsLeft: Math.ceil(row.ms/1000), shard: row.shard}
      : {ok: true, task: null, secondsLeft: 0};
    window.dispatchEvent(new CustomEvent("checkpoint", {detail: {
      result, write, ms: row?.ms || 0, remaining: data.remaining
    }}));
    return result;
  } finally {
    busy = false;
  }
}

export const read = (_, ctx) => checkpoint(undefined, undefined, ctx?.signal);
export const save = ({task, seconds}, ctx) => typeof task === "string"
  ? checkpoint(task, seconds, ctx?.signal) : {ok: false, reason: "Missing task"};

export function registerActions(actions) {
  actions.register({
    name: "read_checkpoint", effect: "read", availability: "local-only",
    description: "Fetch the current FluxDB checkpoint, remaining seconds and shard. Null means missing or expired.",
    inputSchema: {type:"object", properties:{}, additionalProperties:false},
    execute: read
  });
  actions.register({
    name: "save_checkpoint", effect: "irreversible", availability: "local-only",
    description: "Replace the session checkpoint with a short task after visitor confirmation. Default to 90 seconds.",
    inputSchema: {type:"object", additionalProperties:false, required:["task","seconds"],
      properties:{task:{type:"string",description:"Plain task, at most 96 UTF-8 bytes"},
                  seconds:{type:"integer",minimum:1,maximum:120}}},
    execute: save
  });
}

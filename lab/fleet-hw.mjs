// The fleet's machines as their workers last reported them (workers/<name>.json): slots, cores, memory, how fresh, busy.
// Read-only. usage: node lab/fleet-hw.mjs
import { labStore } from "./lib.mjs";
const store = await labStore(), now = Date.now(), rows = [];
for (const k of (await store.list("workers/")).filter(k => k.endsWith(".json"))) {
  try { const w = JSON.parse(await store.get(k)); if (now - w.t < 3600e3) rows.push(w); } catch { /* being written */ }
}
const byKind = {};
for (const w of rows) { const key = `${w.slots} slots, ${w.hw?.memGB} GB`; (byKind[key] ||= []).push(w); }
for (const [k, ws] of Object.entries(byKind)) console.log(`${String(ws.length).padStart(3)} machines: ${k} (${(ws[0].hw?.memGB / ws[0].slots).toFixed(1)} GB a slot); pools ${[...new Set(ws.map(w => w.pool))].join(", ")}`);
console.log(`${rows.length} machines heard from in the last hour, ${rows.reduce((s, w) => s + w.slots, 0)} slots`);

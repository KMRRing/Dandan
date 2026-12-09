// When the fleet last reported: each worker beat's age, newest first, with its pool and slots. Read-only; for telling a fleet
// that stopped beating (0 machines in fleet-check) from one that beats but takes nothing.
// usage: node lab/fleet-last.mjs [n=15]
import { labStore } from "./lib.mjs";
const store = await labStore(), now = Date.now(), n = Number(process.argv[2] || 15);
const names = await store.list("workers/");
const ws = [];
for (let i = 0; i < names.length; i += 25) ws.push(...(await Promise.all(names.slice(i, i + 25).map(async k => { try { return JSON.parse(await store.get(k)); } catch { return null; } }))).filter(Boolean));
ws.sort((a, b) => b.t - a.t);
console.log(`${new Date(now).toISOString().slice(0, 16)}Z: ${ws.length} beat files; newest ${ws.length ? Math.round((now - ws[0].t) / 60000) : "-"} min old`);
for (const w of ws.slice(0, n)) console.log(`  ${new Date(w.t).toISOString().slice(5, 16)}Z  ${String(Math.round((now - w.t) / 60000)).padStart(5)} min ago  ${(w.pool || "VM").padEnd(14)} ${w.slots} slots, ${(w.busy || []).length} busy`);

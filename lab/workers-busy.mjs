// Read-only: each live machine's busy shards and its recent finishes (what a machine is doing, e.g. one writing far too
// often). usage: node lab/workers-busy.mjs [name filter]
import { labStore } from "./lib.mjs";

const store = await labStore(), now = Date.now(), want = process.argv[2] || "";
for (const n of await store.list("workers/")) {
  if (!n.includes(want)) continue;
  let w; try { w = JSON.parse(await store.get(n)); } catch { continue; }
  if (now - w.t > 5 * 60000) continue;
  const fin = (w.fin || []).filter(([, , at]) => now - at < 15 * 60000);
  console.log(`${n.replace(/^workers\//, "")} ${w.pool || "VM"} ${w.hw?.present || w.slots} cores: busy ${(w.busy || []).length}/${w.slots} [${(w.busy || []).map(b => (typeof b === "string" ? b : b.shard || JSON.stringify(b))).join(" ")}]; finished in 15 min ${fin.length}${fin.length ? ` (${[...new Set(fin.map(f => f[0]))].join(" ")}, mean ${Math.round(fin.reduce((a, f) => a + f[1], 0) / fin.length)} s)` : ""}`);
}

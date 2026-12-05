// Summary of the river targets' noise floor (lab/holdem/hd-noise.mjs): per spot and the means. Read-only.
// usage: node lab/hd-noise-sum.mjs <job>
import { labStore } from "./lib.mjs";
const store = await labStore(), id = process.argv[2], rows = [];
for (const n of (await store.list(`results/${id}/`)).filter(n => /part-\d+\.jsonl$/.test(n))) for (const l of ((await store.get(n)) || "").split("\n")) if (l.startsWith("{")) rows.push(JSON.parse(l));
const mean = k => rows.reduce((s, r) => s + r[k], 0) / (rows.length || 1);
for (const r of rows.sort((x, y) => x.shard - y.shard)) console.log(`  spot ${r.shard} pot ${r.pot}: ${r.passes} passes to ${r.exploitability} bb (stored ${r.stored}); all ${r.allPot.toFixed(4)}, weighted ${r.weightedPot.toFixed(4)}, on-range ${r.onRangePot.toFixed(4)}`);
console.log(`hd-noise-sum ${id}: ${rows.length} spots; stored against tight, pot-normalised: all ${mean("allPot").toFixed(4)}, range-weighted ${mean("weightedPot").toFixed(4)}, on-range ${mean("onRangePot").toFixed(4)}`);

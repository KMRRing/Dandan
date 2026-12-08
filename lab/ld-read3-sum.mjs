// Read 3's summary (lab/liars/ld-read3.mjs rows): the net's error at the hybrid's cut queries from height-2 decisions, by how
// the cut was labelled and by its own height, against rebel1's late held-out error (0.0134); and the hybrid's strategy against
// Modicum's there: mean KL, and each kind of action's share (call, pi, raise to height 2, to height 3) side by side. Read-only.
// usage: node lab/ld-read3-sum.mjs <job>
import { labStore } from "./lib.mjs";

const store = await labStore(), job = process.argv[2], rows = [];
for (const n of (await store.list(`results/${job}/`)).filter(n => /part-\d+\.jsonl$/.test(n)))
  for (const l of ((await store.get(n)) || "").split("\n")) if (l.startsWith("{")) rows.push(JSON.parse(l));
const mean = xs => xs.reduce((s, x) => s + x, 0) / (xs.length || 1), se = xs => { const m = mean(xs); return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, xs.length - 1) / (xs.length || 1)); };
const cuts = rows.flatMap(r => r.cuts);
console.log(`${job}: ${rows.length} height-2 decisions (${rows.filter(r => r.exact).length} under the exact limit, so no cuts), ${cuts.length} cut queries labelled; rebel1's late held-out error 0.0134`);
for (const [name, f] of [["all cuts", () => true], ["labelled exactly", c => c.exact], ["labelled at depth 4", c => !c.exact], ["cut at height 2", c => c.height === 2], ["cut at height 3", c => c.height === 3]]) {
  const e = cuts.filter(f).map(c => c.err);
  if (e.length) console.log(`  ${name}: ${e.length}, net error ${mean(e).toFixed(4)} ± ${se(e).toFixed(4)} (${(mean(e) / 0.0134).toFixed(1)}x the late held-out)`);
}
for (const ex of [false, true]) { const k = rows.filter(r => r.exact === ex).map(r => r.kl); if (k.length) console.log(`  KL(hybrid ‖ Modicum), ${ex ? "under" : "over"} the exact limit: ${mean(k).toFixed(4)} ± ${se(k).toFixed(4)} over ${k.length} decisions`); }
const xs = rows.filter(r => r.klx);
if (xs.length) for (const it of Object.keys(xs[0].klx)) { const k = xs.map(r => r.klx[it]), d = xs.map(r => r.klx[it] - r.kl); console.log(`  under the limit at ${it} iterations: KL ${mean(k).toFixed(4)} ± ${se(k).toFixed(4)} over ${k.length} decisions (change from 200, paired: ${mean(d).toFixed(4)} ± ${se(d).toFixed(4)})`); }
const kind = a => (a === "kai" ? "call (kai)" : a === "pi" ? "pi" : `raise to ${a[0]}`);
const tot = {};
for (const r of rows) r.acts.forEach((a, i) => { const t = (tot[kind(a)] ||= { h: 0, m: 0 }); t.h += r.hybrid[i] / rows.length; t.m += r.modicum[i] / rows.length; });
console.log("  action shares, mean over decisions (hybrid | Modicum):");
for (const [k, t] of Object.entries(tot)) console.log(`    ${k}: ${t.h.toFixed(3)} | ${t.m.toFixed(3)}  (${t.h > t.m ? "over" : "under"}plays by ${Math.abs(t.h - t.m).toFixed(3)})`);

// Read 4's summary (lab/liars/ld-read4.mjs rows): exploitability of the exact solve at height-2 decisions, with and without the
// gadget at each iteration count, and of Modicum's root strategy, on two metrics (full subtree profile; root strategy over
// an exact equilibrium below, the only one Modicum has). Means ± SE over decisions, then the paired differences the plan asks
// for: more passes with the gadget, the gadget's effect at each count, Modicum against the gadget solve at 200. Read-only.
// usage: node lab/ld-read4-sum.mjs <job>
import { labStore } from "./lib.mjs";

const store = await labStore(), job = process.argv[2], rows = [];
for (const n of (await store.list(`results/${job}/`)).filter(n => /part-\d+\.jsonl$/.test(n)))
  for (const l of ((await store.get(n)) || "").split("\n")) if (l.startsWith("{")) rows.push(JSON.parse(l));
const mean = xs => xs.reduce((s, x) => s + x, 0) / (xs.length || 1), se = xs => { const m = mean(xs); return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, xs.length - 1) / (xs.length || 1)); };
const fmt = xs => `${mean(xs).toFixed(5)} ± ${se(xs).toFixed(5)}`;
if (!rows.length) { console.log(`${job}: no decisions`); process.exit(0); }
console.log(`${job}: ${rows.length} height-2 decisions under the exact limit (mean nodes ${Math.round(mean(rows.map(r => r.size)))}, ${mean(rows.map(r => r.sec)).toFixed(0)} s each); stakes a round, mean of the two seats' convention`);
console.log(`  reference solve's own gap ${fmt(rows.map(r => r.refGap))}, its root measure (the floor for root) ${fmt(rows.map(r => r.refRoot))}`);
const get = (r, m, k) => (m === "refRoot" ? r.refRoot : r[m][k]);
const keys = [...new Set(rows.flatMap(r => Object.keys(r.root)))], its = [...new Set(keys.filter(k => /\d/.test(k)).map(k => +k.slice(1)))].sort((x, y) => x - y);
const diff = (m, f, g, label) => {
  const d = rows.filter(r => get(r, m, f) !== undefined && get(r, m, g) !== undefined).map(r => get(r, m, f) - get(r, m, g));
  if (d.length) console.log(`    ${label}: ${fmt(d)}  (${d.length} decisions)`);
};
for (const [m, name] of [["full", "full profile"], ["fullMover", "full profile, mover's side only (the gadget's opponent junk left out)"], ["root", "root strategy over an exact equilibrium below"]]) {
  console.log(`  ${name}:`);
  for (const k of keys) { const x = rows.map(r => r[m]?.[k]).filter(v => v !== undefined); if (x.length) console.log(`    ${k.startsWith("g") ? "gadget" : k.startsWith("p") ? "plain " : "Modicum"} ${k.replace(/\D/g, "")}: ${fmt(x)}`); }
  console.log("  paired differences:");
  if (its.length > 1) diff(m, `g${its.at(-1)}`, `g${its[0]}`, `(i) gadget ${its.at(-1)} - ${its[0]}`);
  for (const it of its) diff(m, `p${it}`, `g${it}`, `(ii) plain - gadget at ${it}`);
  if (m === "root") diff(m, "mod", `g${its[0]}`, `(iii) Modicum - gadget ${its[0]}`);
}

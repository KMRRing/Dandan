// Liar's Dice held-out hygiene (Fable 10 Dec 16:45Z). A state's input x is its public bid path plus blueprint ranges, so
// rounds that reach a height by the same path repeat x: training keeps those repeats (they are how often play goes there),
// but a held-out state that is also a training state is leakage. This reports, before anything else, any rows with the
// same x and different labels (the solve is deterministic and the dice don't enter x, so that would mean x misses
// something the label depends on), then each net's held-out error by height the old way (every held row) and the new
// way (distinct held states not in any training set).
// usage: node lab/liars/ld-held-check.mjs <a> <b> train=<dirs> held=<dirs> nets=<net.json,...> [tol=1e-4]
import fs from "node:fs";
import path from "node:path";
import { hands } from "./ld-engine.mjs";
import { valueNet } from "./ld-value.mjs";

const [a, b] = process.argv.slice(2, 4).map(Number), args = process.argv.slice(4);
const opt = (k, d) => args.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const H = [hands(a), hands(b)], tol = Number(opt("tol", 1e-4));

/** Rows of every .jsonl under each comma-separated directory, keyed by x; `height` is "late" for untagged (exact h6) rows. */
function rowsIn(dirs) {
  let bids = null; const rows = [];
  for (const d of dirs.split(",")) for (const f of fs.readdirSync(d, { recursive: true }).filter(f => f.endsWith(".jsonl")))
    for (const l of fs.readFileSync(path.join(d, f), "utf8").split("\n")) {
      if (!l.startsWith("{")) continue;
      const r = JSON.parse(l);
      if (r.bids) bids ??= r.bids; else if (r.x) rows.push({ key: JSON.stringify(r.x), x: r.x, y: r.y, height: r.height ?? "late", by: r.by ?? "exact" });
    }
  return { bids, rows };
}
const train = rowsIn(opt("train")), held = rowsIn(opt("held")), bids = train.bids ?? held.bids;

// same x, different label: report first
const byKey = new Map();
for (const r of [...train.rows, ...held.rows]) (byKey.get(r.key) ?? byKey.set(r.key, []).get(r.key)).push(r);
let groups = 0, clash = 0, worst = 0, clashBy = {};
for (const rs of byKey.values()) {
  if (rs.length < 2) continue;
  groups++;
  const d = Math.max(...rs.slice(1).map(r => Math.max(...r.y.map((v, i) => Math.abs(v - rs[0].y[i])))));
  if (d > tol) { clash++; worst = Math.max(worst, d); const k = [...new Set(rs.map(r => r.by))].sort().join("+"); clashBy[k] = (clashBy[k] ?? 0) + 1; }
}
console.log(`label consistency: ${groups} repeated states across train and held, ${clash} with labels differing by more than ${tol}` +
  (clash ? ` (worst ${worst.toFixed(5)}; by how labelled: ${JSON.stringify(clashBy)})` : ""));

const trainKeys = new Set(train.rows.map(r => r.key));
const distinct = [...new Map(held.rows.map(r => [r.key, r])).values()], clean = distinct.filter(r => !trainKeys.has(r.key));
const heights = [...new Set(held.rows.map(r => r.height))].sort((x, y) => String(y).localeCompare(String(x)));
console.log(`held-out: ${held.rows.length} rows, ${distinct.length} distinct states, ${clean.length} not in training`);
for (const h of heights) {
  const n0 = held.rows.filter(r => r.height === h).length, n1 = clean.filter(r => r.height === h).length;
  console.log(`  ${h === "late" ? "h6 (late)" : `h${h}`}: ${n0} rows, ${n1} clean distinct states`);
}

const ones = H.map(hs => hs.map(() => 1));
function errorOn(net, rows) {
  let e = 0, m = 0;
  for (const r of rows) { const v = net.withInput(r.x, ones).flat(); v.forEach((x, i) => { e += Math.abs(x - r.y[i]); m++; }); }
  return m ? e / m : NaN;
}
for (const f of opt("nets").split(",")) {
  const net = valueNet(JSON.parse(fs.readFileSync(f, "utf8")), H, bids);
  console.log(`${path.basename(f)}: ` + heights.map(h => {
    const old = errorOn(net, held.rows.filter(r => r.height === h)), now = errorOn(net, clean.filter(r => r.height === h));
    return `${h === "late" ? "h6" : `h${h}`} old ${old.toFixed(5)} new ${now.toFixed(5)}`;
  }).join(", "));
  const sub = k => clean.filter(r => r.height === 4 && r.by === k);
  if (sub("net").length && sub("exact").length) console.log(`  h4 new, by label: exact ${errorOn(net, sub("exact")).toFixed(5)} (${sub("exact").length}), net ${errorOn(net, sub("net")).toFixed(5)} (${sub("net").length})`);
}

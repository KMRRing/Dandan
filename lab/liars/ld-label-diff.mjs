// Liar's Dice label error (Fable 10 Dec 10:32Z, 3v3 check 2): the same states labelled twice, by depth-2 solves over a value
// net and again deeper (exact where the subtree fits the cap, depth-3 over the net otherwise); rows pair by their input.
// The mean absolute gap is the cheap label's error against the better one, split by how the deeper label was made.
// usage: node lab/liars/ld-label-diff.mjs dir:<cheap labels> dir:<deeper labels>
import fs from "node:fs";
import path from "node:path";

const [cheap, deep] = process.argv.slice(2).map(a => a.replace(/^dir:/, ""));
function rows(d) {
  const m = new Map(); m.rows = 0;      // rows, beside the distinct states: rounds reaching a height by the same public path repeat x
  for (const f of fs.readdirSync(d, { recursive: true }).filter(f => f.endsWith(".jsonl")))
    for (const l of fs.readFileSync(path.join(d, f), "utf8").split("\n")) {
      if (!l.startsWith("{")) continue;
      const r = JSON.parse(l);
      if (r.x) { m.set(JSON.stringify(r.x), r); m.rows++; }
    }
  return m;
}
const A = rows(cheap), B = rows(deep), gap = { exact: [0, 0, 0], net: [0, 0, 0], both: [0, 0, 0], test: [0, 0, 0] };
for (const [k, b] of B) {
  const a = A.get(k);
  if (!a) continue;
  const e = b.y.reduce((s, y, i) => s + Math.abs(y - a.y[i]), 0);
  // where both are exact the gap is solver noise; where only the deeper one is, it is the cheap label's real error
  for (const k of [b.by === "net" ? "net" : "exact", ...(b.by === "net" ? [] : [a.by === "net" ? "test" : "both"])]) { gap[k][0] += e; gap[k][1] += b.y.length; gap[k][2]++; }
}
const line = ([e, m, n]) => n ? `${(e / m).toFixed(5)} on ${n} states` : "none";
console.log(`${B.rows} deeper rows (${B.size} distinct states), ${gap.exact[2] + gap.net[2]} distinct states paired with ${A.size} cheap ones (${A.rows} rows)`);
console.log(`  label gap where the deeper label is exact: ${line(gap.exact)}; where it is depth-3 over the net: ${line(gap.net)}`);
console.log(`  of the exact ones, cheap label also exact: ${line(gap.both)}; cheap label depth-2 over the net: ${line(gap.test)}`);
console.log(`  all: ${line([gap.exact[0] + gap.net[0], gap.exact[1] + gap.net[1], gap.exact[2] + gap.net[2]])}`);

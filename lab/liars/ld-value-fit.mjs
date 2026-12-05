// Can the value net fit exact targets? (Fable 4 Dec 14:50Z) Public belief states are reached as self-play reaches them (the
// full game's CFR solution, moves drawn from its strategy over the mover's range, a share of moves at random), each
// labelled with exact per-hand values from a full solve of its subgame at floored ranges (ld-rebel.mjs's convention), and
// the same net trained on them (ld_value.py). If held-out error reaches ~0.005 the net is capable and ReBeL's loop targets
// are the problem; if not, the net is.
// usage: node lab/liars/ld-value-fit.mjs <a> <b> <dir> [states=2000] [solve=200] [explore=0.25] [nets=128,128;256,256] [epochs=300] [read=0] [passes=100] [seed=1]
//        [out=<path>: keep the first net there] [net=<path>: skip labelling and training, read that net] [probe=200] [cuts=0]
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { hands, tree, solveSubgame, continualStrategy } from "./ld-engine.mjs";
import { solver } from "./ld-small.mjs";
import { bidIndex, inputOf, mass, valueNet } from "./ld-value.mjs";
import { floored, frontierOf, exploitability } from "./ld-rebel.mjs";
import { seeded } from "../../seats.js";

const [a, b] = process.argv.slice(2, 4).map(Number), dir = process.argv[4];
const opt = (k, d) => { const x = process.argv.find(y => y.startsWith(`${k}=`)); return x ? x.slice(k.length + 1) : d; };
const H = [hands(a), hands(b)], trees = [tree(a, b, 0), tree(a, b, 1)], bids = bidIndex(trees), rng = seeded(Number(opt("seed", 1)));
const states = Number(opt("states", 2000)), iters = Number(opt("solve", 200)), explore = Number(opt("explore", 0.25)), eps = 1e-3, t0 = Date.now();
const given = opt("net", ""), shapes = opt("nets", opt("h", "128,128")).split(";"), netPath = h => given || `${dir}/fit-net-${h.replace(/,/g, "x")}.json`;
fs.mkdirSync(dir, { recursive: true });
if (!given) {
const full = trees.map(T => { const s = solver(T, H); for (let t = 1; t <= 1000; t++) s.step(t); return s; });
const rows = [];
while (rows.length < states) {
  const k = rows.length % 2, T = trees[k];
  let n = T.root, ranges = [H[0].map(() => 1), H[1].map(() => 1)];
  while (!n.leaf && rows.length < states) {
    const fl = ranges.map(r => floored(r, eps)), { values } = solveSubgame(n, H, fl, { iters });
    rows.push({ x: inputOf(n, fl, H, bids).map(v => +v.toFixed(5)), y: [0, 1].flatMap(s => { const m = mass(H, 1 - s, fl[1 - s]) || 1; return values[s].map(v => +(v / m).toFixed(5)); }) });
    const me = n.who, sig = H[me].map((_, h) => full[k].avg(n, h)), w = H[me].map((x, i) => x.p * ranges[me][i]), tot = w.reduce((s, x) => s + x, 0);
    const ps = rng() < explore ? n.acts.map(() => 1 / n.acts.length) : n.acts.map((_, ai) => w.reduce((s, x, i) => s + x * sig[i][ai], 0) / tot);
    let u = rng(), ai = 0; for (; ai < ps.length - 1; ai++) { u -= ps[ai]; if (u < 0) break; }
    const nr = ranges[me].map((x, i) => x * sig[i][ai]);
    if (!nr.some(x => x > 1e-12)) break;
    const mx = Math.max(...nr); ranges = [...ranges]; ranges[me] = nr.map(x => x / mx); n = n.kids[ai];
  }
}
// cuts=K (Fable 5 Dec 13:05Z, pre-authorised for when the probe finds the cut queries off-distribution): K more states
// drawn uniformly (reservoir) from the cut queries an exact-cut read makes (ld-cut-continual.mjs's b2 frontier: continual
// re-solving at depth 2, each cut a subgame solve at floored ranges), labelled by that very solve, beside the path states.
// ReBeL's data comes from inside the search for the same reason: the net is asked at iterate ranges, not only on the path.
const K = Number(opt("cuts", 0)), pathStates = rows.length;
if (K) {
  const cutRows = [];
  let calls = 0;
  const cut = (n, reach) => {
    const fl = reach.map(r => floored(r, eps)), { values } = solveSubgame(n, H, fl, { iters }), j = calls++ < K ? cutRows.length : Math.floor(rng() * calls);
    if (j < K) cutRows[j] = { x: inputOf(n, fl, H, bids).map(v => +v.toFixed(5)), y: [0, 1].flatMap(s => { const m = mass(H, 1 - s, fl[1 - s]) || 1; return values[s].map(v => +(v / m).toFixed(5)); }) };
    return [0, 1].map(s => values[s].map(v => v / (mass(H, 1 - s, fl[1 - s]) || 1) * mass(H, 1 - s, reach[1 - s])));
  };
  for (const T of trees) continualStrategy(T, H, Number(opt("passes", 100)), { depth: 2, frontier: cut });
  rows.push(...cutRows);
  console.log(`ld-value-fit: ${cutRows.length} cut states sampled from an exact-cut read's ${calls} queries (${((Date.now() - t0) / 60000).toFixed(1)} min so far)`);
}
const data = `${dir}/fit.jsonl`;
fs.writeFileSync(data, JSON.stringify({ bids }) + "\n" + rows.map(r => JSON.stringify(r)).join("\n") + "\n");
console.log(`ld-value-fit ${a}v${b}: ${rows.length} states labelled exactly (${pathStates} on the path) (${iters}-pass solves) in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
// nets=128,128;256,256;512,512 trains each shape on the same labels (Fable 4 Dec 18:50Z: train until held-out error stops
// falling, and report the floor)
for (const h of shapes) {
  const log = execFileSync("python3", [new URL("./ld_value.py", import.meta.url).pathname, data, "--out", `${dir}/fit-net-${h.replace(/,/g, "x")}.json`, "--h", h, "--epochs", opt("epochs", "300")], { encoding: "utf8" });
  console.log(`net ${h}:\n` + log.trim().split("\n").filter(l => /epoch/.test(l)).join("\n"));
}
if (opt("out", "")) fs.copyFileSync(netPath(shapes[0]), opt("out", ""));
}

// read=1 (Fable 5 Dec 09:00Z, (iii)): the engine with each fitted net as its frontier, read exactly at 100 passes, depth 2:
// with targets this close to exact, play should reach the exact cut's 0.0078 if the method is sound
if (opt("read", "0") === "1") for (const h of given ? [given] : shapes) {
  const j = JSON.parse(fs.readFileSync(netPath(h), "utf8")), front = frontierOf(j, H, bids);
  // probe=k (5 Dec 12:45Z): the read gave 0.33 with a net that fits on-path states to 0.0055, so keep a uniform sample
  // (reservoir) of the cuts the read actually asks, label them exactly, and compare the net's error there with predict-zero
  const k = Number(opt("probe", 0)), seen = [];
  let calls = 0;
  const asked = (n, reach) => {
    calls++;
    if (seen.length < k) seen.push({ n, reach: reach.map(r => [...r]) }); else if (k) { const i = Math.floor(rng() * calls); if (i < k) seen[i] = { n, reach: reach.map(r => [...r]) }; }
    return front(n, reach);
  };
  console.log(`net ${h} as the frontier: engine exploitability ${exploitability(a, b, H, asked, { passes: Number(opt("passes", 100)), depth: 2 }).toFixed(4)}`);
  if (!k) continue;
  let dn = 0, dz = 0, m = 0;
  for (const { n, reach } of seen) {
    const fl = reach.map(r => floored(r, eps)), { values } = solveSubgame(n, H, fl, { iters }), v = valueNet(j, H, bids)(n, fl);
    for (const s of [0, 1]) { const ms = mass(H, 1 - s, fl[1 - s]) || 1; values[s].forEach((x, i) => { const d = Math.abs(v[s][i] - x) / ms, z = Math.abs(x) / ms; dn += d; dz += z; m++; }); }
  }
  console.log(`  probe: ${seen.length} of the read's ${calls} cut queries labelled exactly: net mean abs error ${(dn / m).toFixed(5)}, predict-zero ${(dz / m).toFixed(5)}`);
}

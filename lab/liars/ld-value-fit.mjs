// Can the value net fit exact targets? (Fable 4 Dec 14:50Z) Public belief states are reached as self-play reaches them (the
// full game's CFR solution, moves drawn from its strategy over the mover's range, a share of moves at random), each
// labelled with exact per-hand values from a full solve of its subgame at floored ranges (ld-rebel.mjs's convention), and
// the same net trained on them (ld_value.py). If held-out error reaches ~0.005 the net is capable and ReBeL's loop targets
// are the problem; if not, the net is.
// usage: node lab/liars/ld-value-fit.mjs <a> <b> <dir> [states=2000] [solve=200] [explore=0.25] [nets=128,128;256,256] [epochs=300] [read=0] [passes=100] [seed=1]
//        [out=<path>: keep the first net there] [net=<path>: skip labelling and training, read that net] [probe=200] [cuts=0]
//        [init=<net>: warm start] [dagger=R per=6000: R rounds on the net-driven read's own cut queries]
//        [twopart=1 hw=10: ld_value.py --twopart --head-weight hw]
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
const train = (h, out, init) => execFileSync("python3", [new URL("./ld_value.py", import.meta.url).pathname, `${dir}/fit.jsonl`, "--out", out, "--h", h, "--epochs", opt("epochs", "300"), ...(init ? ["--init", init] : []), ...(opt("twopart", "0") === "1" ? ["--twopart", "--head-weight", opt("hw", "10")] : [])], { encoding: "utf8" })
  .trim().split("\n").filter(l => /epoch/.test(l)).slice(-1).join("\n");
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
fs.writeFileSync(data, JSON.stringify({ bids, n0: H[0].length }) + "\n" + rows.map(r => JSON.stringify(r)).join("\n") + "\n");
console.log(`ld-value-fit ${a}v${b}: ${rows.length} states labelled exactly (${pathStates} on the path) (${iters}-pass solves) in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
// nets=128,128;256,256;512,512 trains each shape on the same labels (Fable 4 Dec 18:50Z: train until held-out error stops
// falling, and report the floor)
for (const h of shapes) console.log(`net ${h}:\n` + train(h, netPath(h), opt("init", "")));
if (opt("out", "")) fs.copyFileSync(netPath(shapes[0]), opt("out", ""));
}

// The engine with net j as its frontier, read exactly at depth 2; k of the cut queries it makes kept uniformly (reservoir)
// and labelled exactly, as training rows, with the net's error on them beside predict-zero.
function readNet(j, k) {
  const front = frontierOf(j, H, bids), seen = [];
  let calls = 0;
  const asked = (n, reach) => {
    const i = calls++ < k ? seen.length : Math.floor(rng() * calls);
    if (i < k) seen[i] = { n, reach: reach.map(r => [...r]) };
    return front(n, reach);
  };
  const ex = exploitability(a, b, H, asked, { passes: Number(opt("passes", 100)), depth: 2 }), net = valueNet(j, H, bids), rows = [];
  let dn = 0, dz = 0, m = 0;
  for (const { n, reach } of seen) {
    const fl = reach.map(r => floored(r, eps)), { values } = solveSubgame(n, H, fl, { iters }), v = net(n, fl), ms = [0, 1].map(s => mass(H, 1 - s, fl[1 - s]) || 1);
    for (const s of [0, 1]) values[s].forEach((x, i) => { dn += Math.abs(v[s][i] - x) / ms[s]; dz += Math.abs(x) / ms[s]; m++; });
    rows.push({ x: inputOf(n, fl, H, bids).map(v => +v.toFixed(5)), y: [0, 1].flatMap(s => values[s].map(v => +(v / ms[s]).toFixed(5))) });
  }
  return { ex, calls, rows, err: dn / (m || 1), zero: dz / (m || 1) };
}

// read=1 (Fable 5 Dec 09:00Z, (iii)): the engine with each fitted net as its frontier, read exactly at 100 passes, depth 2.
// probe=k (5 Dec 12:45Z): the net's error at k of the cuts the read actually asks, against predict-zero.
if (opt("read", "0") === "1") for (const h of given ? [given] : shapes) {
  const { ex, calls, rows, err, zero } = readNet(JSON.parse(fs.readFileSync(netPath(h), "utf8")), Number(opt("probe", 0)));
  console.log(`net ${h} as the frontier: engine exploitability ${ex.toFixed(4)}`);
  if (rows.length) console.log(`  probe: ${rows.length} of the read's ${calls} cut queries labelled exactly: net mean abs error ${err.toFixed(5)}, predict-zero ${zero.toFixed(5)}`);
}

// dagger=R (Fable 5 Dec 17:10Z): cuts taken from an exact-cut read sit where the exact engine goes; once the net is the
// frontier the iterates move and it asks elsewhere. So each round reads with the current net, labels per= of its own cut
// queries exactly, adds them and retrains (warm start); reports exploitability and the error on that round's own queries.
const R = Number(opt("dagger", 0)), h0 = shapes[0];
for (let r = 1, path = netPath(h0); r <= R + 1; r++) {
  const { ex, calls, rows, err, zero } = readNet(JSON.parse(fs.readFileSync(path, "utf8")), r <= R ? Number(opt("per", 6000)) : 0);
  console.log(`dagger ${r - 1}: engine exploitability ${ex.toFixed(4)}` + (rows.length ? `; error on ${rows.length} of its ${calls} cut queries ${err.toFixed(5)} (predict-zero ${zero.toFixed(5)})` : "") + ` (${((Date.now() - t0) / 60000).toFixed(1)} min)`);
  if (r > R) break;
  fs.appendFileSync(`${dir}/fit.jsonl`, rows.map(x => JSON.stringify(x)).join("\n") + "\n");
  const next = `${dir}/dagger-${r}.json`;
  console.log(`  retrained: ${train(h0, next, path)}`);
  path = next;
  if (opt("out", "")) fs.copyFileSync(path, opt("out", ""));
}

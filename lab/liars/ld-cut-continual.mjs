// The continual read with cut values defined for every hand (Fable 4 Dec 08:45Z, test (2)): continual re-solving at depth 2
// over the whole 1v1 game, each cut valued by a subgame solve at ranges floored with ε of uniform (ld-cut-check.mjs's b2),
// per-hand values rescaled to the true opponent mass; exploitability read exactly, beside Modicum's 0.016.
// noise=σ (5 Dec 21:20Z): add independent Gaussian noise of mean absolute size σ to each normalised cut value, the error a
// net makes (DAgger nets reach 0.005-0.009 at their own cuts yet read 0.08-0.16): is the read that sensitive to random error?
// It reads ~0.0098 at σ 0.005, so random error isn't it. net=<path> comp=full|bias|resid (5 Dec 23:20Z): the error's shape.
// At every cut, the net's error e = net - exact (normalised) splits into each seat's bias (e's mean over that seat's hands,
// weighted by its own floored range: the cut's value as a whole) and the rest (how value is spread over hands); the cut is
// read as exact + full e, exact + bias alone, or exact + the rest alone, and the mean sizes of each part are printed.
// usage: node lab/liars/ld-cut-continual.mjs <a> <b> [passes=100] [inner=200] [eps=1e-3] [noise=0] [seed=1] [net=<path> comp=full] [depth=2]
import { hands, tree, solveSubgame, continualStrategy } from "./ld-engine.mjs";
import { bestResponse } from "./ld-small.mjs";
import { seeded } from "../../seats.js";
import fs from "node:fs";
import { bidIndex, valueNet } from "./ld-value.mjs";
const [a, b] = process.argv.slice(2, 4).map(Number), opt = (k, d) => { const x = process.argv.find(y => y.startsWith(`${k}=`)); return x ? Number(x.slice(k.length + 1)) : d; };
const H = [hands(a), hands(b)], passes = opt("passes", 100), inner = opt("inner", 200), eps = opt("eps", 1e-3), t0 = Date.now();
const depth = opt("depth", 2);   // depth=3, 4 (Fable 6 Dec 09:15Z): is deeper re-solving less sensitive to the frontier's error?
const noise = opt("noise", 0) * Math.sqrt(Math.PI / 2), rng = seeded(opt("seed", 1));
const gauss = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
const mass = (s, r) => r.reduce((t, x, h) => t + x * H[s][h].p, 0);
const str = (k, d) => process.argv.find(y => y.startsWith(`${k}=`))?.slice(k.length + 1) ?? d, netPath = str("net", ""), comp = str("comp", "full");
const net = netPath && valueNet(JSON.parse(fs.readFileSync(netPath, "utf8")), H, bidIndex([tree(a, b, 0), tree(a, b, 1)]));
const size = { e: 0, bias: 0, rest: 0, n: 0, bySeat: [[0, 0], [0, 0]] };       // bySeat[mover?][signed bias sum]
const cut = (n, reach) => {
  const fl = reach.map(r => { const mx = Math.max(...r, 1e-300); return r.map(x => (1 - eps) * x / mx + eps); });
  const { values } = solveSubgame(n, H, fl, { iters: inner }), v = net && net(n, fl);
  return [0, 1].map(s => {
    const m = mass(1 - s, fl[1 - s]), x = values[s].map(y => y / m + noise * gauss());
    if (net) {
      const e = v[s].map((y, h) => y / m - values[s][h] / m), w = fl[s].map((r, h) => r * H[s][h].p), W = w.reduce((t, y) => t + y, 0);
      const bias = e.reduce((t, y, h) => t + y * w[h], 0) / W;
      size.e += e.reduce((t, y, h) => t + Math.abs(y) * w[h], 0) / W; size.bias += Math.abs(bias); size.rest += e.reduce((t, y, h) => t + Math.abs(y - bias) * w[h], 0) / W; size.n++;
      size.bySeat[n.who === s ? 0 : 1][0] += bias; size.bySeat[n.who === s ? 0 : 1][1]++;
      e.forEach((y, h) => { x[h] += comp === "bias" ? bias : comp === "resid" ? y - bias : y; });
    }
    return x.map(y => y * mass(1 - s, reach[1 - s]));
  });
};
// starter=s out=<path> (6 Dec 20:35Z): one starter alone, its result written as a line, so the fleet can split a read that
// outruns GitHub's 350 minutes (2v1's exact floor did)
const one = process.argv.find(y => y.startsWith("starter=")), outPath = process.argv.find(y => y.startsWith("out="))?.slice(4);
let e = 0;
for (const s of one ? [Number(one.slice(8))] : [0, 1]) {
  const T = tree(a, b, s), sig = continualStrategy(T, H, passes, { depth, frontier: cut });
  const x = (bestResponse(T, H, 0, sig) + bestResponse(T, H, 1, sig)) / 2; e += x / (one ? 1 : 2);
  console.log(`  starter ${s}: ${x.toFixed(4)} (${((Date.now() - t0) / 60000).toFixed(0)} min)`);
  if (outPath) fs.appendFileSync(outPath, JSON.stringify({ a, b, depth, passes, inner, starter: s, exploitability: x, min: Math.round((Date.now() - t0) / 60000) }) + "\n");
}
if (net) console.log(`  net error at the cuts (own-range weighted, normalised): ${(size.e / size.n).toFixed(5)}; seat bias ${(size.bias / size.n).toFixed(5)}, rest ${(size.rest / size.n).toFixed(5)}; signed bias for the seat to act at the cut ${(size.bySeat[0][0] / size.bySeat[0][1]).toFixed(5)}, the other ${(size.bySeat[1][0] / size.bySeat[1][1]).toFixed(5)}`);
console.log(`ld-cut-continual ${a}v${b}: depth ${depth}, ${passes} passes, floored cuts (ε ${eps}, inner ${inner}, noise ${opt("noise", 0)}${net ? `, ${netPath} ${comp}` : ""}): exploitability ${e.toFixed(4)}`);

// The continual read with cut values defined for every hand (Fable 4 Dec 08:45Z, test (2)): continual re-solving at depth 2
// over the whole 1v1 game, each cut valued by a subgame solve at ranges floored with ε of uniform (ld-cut-check.mjs's b2),
// per-hand values rescaled to the true opponent mass; exploitability read exactly, beside Modicum's 0.016.
// noise=σ (5 Dec 21:20Z): add independent Gaussian noise of mean absolute size σ to each normalised cut value, the error a
// net makes (DAgger nets reach 0.005-0.009 at their own cuts yet read 0.08-0.16): is the read that sensitive to random error?
// usage: node lab/liars/ld-cut-continual.mjs <a> <b> [passes=100] [inner=200] [eps=1e-3] [noise=0] [seed=1]
import { hands, tree, solveSubgame, continualStrategy } from "./ld-engine.mjs";
import { bestResponse } from "./ld-small.mjs";
import { seeded } from "../../seats.js";
const [a, b] = process.argv.slice(2, 4).map(Number), opt = (k, d) => { const x = process.argv.find(y => y.startsWith(`${k}=`)); return x ? Number(x.slice(k.length + 1)) : d; };
const H = [hands(a), hands(b)], passes = opt("passes", 100), inner = opt("inner", 200), eps = opt("eps", 1e-3), t0 = Date.now();
const noise = opt("noise", 0) * Math.sqrt(Math.PI / 2), rng = seeded(opt("seed", 1));
const gauss = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
const mass = (s, r) => r.reduce((t, x, h) => t + x * H[s][h].p, 0);
const cut = (n, reach) => {
  const fl = reach.map(r => { const mx = Math.max(...r, 1e-300); return r.map(x => (1 - eps) * x / mx + eps); });
  const { values } = solveSubgame(n, H, fl, { iters: inner });
  return [0, 1].map(s => values[s].map(v => (v / mass(1 - s, fl[1 - s]) + noise * gauss()) * mass(1 - s, reach[1 - s])));
};
let e = 0;
for (const s of [0, 1]) {
  const T = tree(a, b, s), sig = continualStrategy(T, H, passes, { depth: 2, frontier: cut });
  const x = (bestResponse(T, H, 0, sig) + bestResponse(T, H, 1, sig)) / 2; e += x / 2;
  console.log(`  starter ${s}: ${x.toFixed(4)} (${((Date.now() - t0) / 60000).toFixed(0)} min)`);
}
console.log(`ld-cut-continual ${a}v${b}: depth 2, ${passes} passes, floored cuts (ε ${eps}, inner ${inner}, noise ${opt("noise", 0)}): exploitability ${e.toFixed(4)}`);

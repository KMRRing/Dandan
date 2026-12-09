// usage: node lab/liars/ld-cut-check.mjs <passes,...> <inner passes> <b|b2,...>   (1v1, starter 0; exact)
// Fable 4 Dec 04:50Z: test (1) again with cut values defined for every hand. (b) each seat's best-response counterfactual
// values below the cut against the other seat's strategy from a subgame solve at the pass's ranges (CFR-D). (b2) the
// subgame solved at ranges with a floor (ε of uniform mixed in), its per-hand values rescaled to the true opponent mass.
import { hands, tree, solveSubgame, leafMatrix } from "./ld-engine.mjs";
import { bestResponse, solver } from "./ld-small.mjs";
const H = [hands(1), hands(1)], inner = Number(process.argv[3] || 100), modes = process.argv[4].split(",");
const mass = (s, r) => r.reduce((t, x, h) => t + x * H[s][h].p, 0);
// seat i's best-response counterfactual values per hand at n, the other seat playing sig, reaches r
function brCfv(n, r, sig, i) {
  if (n.leaf) {
    const U = leafMatrix(n, H), n1 = H[1].length, v = H[i].map(() => 0);
    H[0].forEach((_, a) => H[1].forEach((_, b) => { const u = U[a * n1 + b]; if (i === 0) v[a] += H[1][b].p * r[1][b] * u; else v[b] -= H[0][a].p * r[0][a] * u; }));
    return v;
  }
  if (n.who === i) {
    const kids = n.kids.map(k => brCfv(k, r, sig, i));
    return H[i].map((_, h) => Math.max(...kids.map(k => k[h])));
  }
  const o = n.who, out = H[i].map(() => 0);
  n.kids.forEach((k, ai) => {
    const rr = [r[0], r[1]]; rr[o] = r[o].map((x, h) => x * sig(n, h)[ai]);
    brCfv(k, rr, sig, i).forEach((x, h) => { out[h] += x; });
  });
  return out;
}
const cutB = (n, reach) => {
  const keep = new Map(); solveSubgame(n, H, reach, { iters: inner, keep });
  const sig = (m, h) => keep.get(m)?.[h] ?? m.acts.map(() => 1 / m.acts.length);
  return [brCfv(n, reach, sig, 0), brCfv(n, reach, sig, 1)];
};
const eps = 1e-3;
const cutB2 = (n, reach) => {
  const fl = reach.map(r => { const mx = Math.max(...r, 1e-300); return r.map(x => (1 - eps) * x / mx + eps); });
  const { values } = solveSubgame(n, H, fl, { iters: inner });
  // per-hand expected values against the floored opponent range, then in counterfactual units against the true one
  return [0, 1].map(s => values[s].map(v => (v / mass(1 - s, fl[1 - s])) * mass(1 - s, reach[1 - s])));
};
const T = tree(1, 1, 0), full = solver(T, H);
for (let t = 1; t <= 2000; t++) full.step(t);
const rest = (n, h) => full.avg(n, h), exp = sig => (bestResponse(T, H, 0, sig) + bestResponse(T, H, 1, sig)) / 2;
for (const P of process.argv[2].split(",").map(Number)) for (const mode of modes) {
  const keep = new Map(), ones = [H[0].map(() => 1), H[1].map(() => 1)];
  solveSubgame(T.root, H, ones, { iters: P, keep, depth: 2, frontier: mode === "b" ? cutB : cutB2 });
  const top = keep.get(T.root), sig = (n, h) => (n === T.root ? top[h] : rest(n, h));
  console.log(`1v1 starter 0, ${P} passes, cut (${mode}), inner ${inner}: root strategy + full CFR below ${exp(sig).toFixed(4)}`);
}

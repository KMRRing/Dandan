// Liar's Dice diagnosis read 4 (Fable 8 Dec 14:10Z): read 3's xiters compared the gadget solve at 200 passes with plain
// re-solves at 400/800 (its `protect` was dropped), so KL to Modicum could not say whether more passes or the gadget moves
// the strategy. Here exploitability is measured directly, on the height-2 decisions under the exact limit, which are
// generated exactly as ld-read3 does (same self-play, rng stream and args: the hybrid's own solve there carries no gadget,
// but its `next` is kept so the gadget has the values the previous decision left, as continual re-solving gives it).
// At each decision, in the subtree at n on the ranges the hybrid used (floored, ld-rebel.mjs), both measured against those
// ranges (the gadget's entering chances are the re-solve's device, not the opponent's), for the exact solve with the gadget
// and without it at each of `eiters` passes, and for Modicum's strategy:
//   full  : (best response of the mover against the opponent's strategy + the opponent's against the mover's) / 2, the whole
//           subtree profile from solveSubgame's `keep`: ld-small's exploitability (mean of the two seats) on this subtree.
//           A gadget solve leaves the opponent's hands that rarely "enter" on junk (uniform) strategies, so fullMover
//           alone is also written: (V* + the opponent's best response to the mover's strategy) / 2.
//   root  : only the mover's root strategy is taken; below it the mover plays an exact equilibrium (`riters` passes, no
//           gadget) on the ranges the root strategy induces, the opponent best responds; the mover's guarantee against V*,
//           the subgame's value, halved to the same mean-of-two-seats unit. Modicum's resolve cuts at depth 2 with
//           blueprint leaves, so it has a root strategy and no subtree one: this is the metric all of them share.
// V* is the midpoint of the reference solve's two guarantees (`riters` passes, gap written as refGap); refRoot is the root
// measure applied to that reference's own root strategy, so what root can't tell from zero is visible.
// Units: stakes a round for a hand pair drawn from the two ranges (every value divided by the product of the ranges' masses).
// budget= (seconds, 0 = none): no new decision is measured past it, so a shard ends inside its slot whatever the subtrees' sizes
// (a decision costs ~ (2 x sum(eiters) + 8 x riters) passes over its subtree, 42 ms a pass per 5k nodes).
// usage: node lab/liars/ld-read4.mjs <shard> <shards> <out> <decisions> <seed> [a=2 b=1] [vnet=...] [blueprint=...]
//   [passes=100] [mpasses=30] [top=8] [exact=50000] [per=2] [eiters=200,800] [riters=200] [budget=0]
import fs from "node:fs";
import { hands, lazyTree, solveSubgame, leafMatrix } from "./ld-engine.mjs";
import { frontierOf, floored, heightOf } from "./ld-rebel.mjs";
import { makePlayer } from "./ld-round.mjs";
import { seeded } from "../../seats.js";

const [shard, , out, want, seed] = process.argv.slice(2), opt = (k, d) => process.argv.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const a = Number(opt("a", 2)), b = Number(opt("b", 1)), H = [hands(a), hands(b)];
const j = JSON.parse(fs.readFileSync(opt("vnet", "lab/liars/nets/2v1-rebel1.json"), "utf8")), bids = j.bids;
const front = frontierOf(j, H, bids);
const passes = Number(opt("passes", 100)), cap = Number(opt("exact", 50000)), per = Number(opt("per", 2)), eps = 1e-3;
const eiters = opt("eiters", "200,800").split(",").map(Number), riters = Number(opt("riters", 200));
const modicum = makePlayer({ a, b, blueprint: opt("blueprint", "lab/liars/nets/2v1-p11.json"), passes: Number(opt("mpasses", 30)), top: Number(opt("top", 8)) });
const rng = seeded(Number(seed) * 7919 + Number(shard));

function small(n) { let left = cap; const walk = m => { if (--left <= 0) return; if (!m.leaf) for (const c of m.kids) { walk(c); if (left <= 0) return; } }; walk(n); return left > 0; }
const size = n => { let k = 0; const walk = m => { k++; if (!m.leaf) m.kids.forEach(walk); }; walk(n); return k; };
/** As ld-read3's hybrid: the rng is drawn for the reservoir of cuts exactly as there, or the trajectory (and so the decisions) differs. */
function hybrid(n, ranges) {
  if (small(n)) return { ...solveSubgame(n, H, ranges, { iters: 200 }), exact: true };
  const seen = []; let calls = 0;
  const asked = (m, reach) => { const i = calls++ < per ? seen.length : Math.floor(rng() * calls); if (i < per) seen[i] = 1; return front(m, reach); };
  return { ...solveSubgame(n, H, ranges, { iters: passes, depth: 2, frontier: asked }), exact: false };
}

const uniform = n => n.acts.map(() => 1 / n.acts.length);
const sigOf = keep => (n, h) => keep.get(n)?.[h] ?? uniform(n);
const mass = (s, r) => H[s].reduce((t, h, i) => t + h.p * r[i], 0);

/** Seat i's best-response value against `sig` for the other seat, in the units of the ranges (unnormalised). */
function br(root, i, sig, ranges) {
  const o = 1 - i, n1 = H[1].length, sign = i === 0 ? 1 : -1, po = H[o].map(h => h.p), ni = H[i].length;
  const walk = (n, rO) => {
    if (n.leaf) {
      const M = leafMatrix(n, H), v = new Array(ni).fill(0);
      for (let x = 0; x < ni; x++) for (let y = 0; y < po.length; y++) v[x] += po[y] * rO[y] * sign * (i === 0 ? M[x * n1 + y] : M[y * n1 + x]);
      return v;
    }
    if (n.who === i) { const kids = n.kids.map(k => walk(k, rO)); return Array.from({ length: ni }, (_, h) => Math.max(...kids.map(v => v[h]))); }
    const v = new Array(ni).fill(0), ps = H[o].map((_, h) => sig(n, h));
    n.kids.forEach((k, ai) => {
      const r = rO.map((x, h) => x * ps[h][ai]);
      if (r.some(x => x > 0)) walk(k, r).forEach((x, h) => { v[h] += x; });
    });
    return v;
  };
  const v = walk(root, ranges[o]);
  return v.reduce((s, x, h) => s + H[i][h].p * ranges[i][h] * x, 0);
}

/** The mover's strategy at the root (`strategy`, a row a hand) with an exact equilibrium below: what the mover is guaranteed
 *  against a best-responding opponent, summed over the root's actions (the opponent's information sets are separate under
 *  each, so its best response splits by action). */
function guarantee(root, ranges, strategy) {
  const me = root.who;
  let g = 0;
  root.kids.forEach((k, ai) => {
    const r = [ranges[0], ranges[1]];
    r[me] = ranges[me].map((x, h) => x * strategy[h][ai]);
    if (!r[me].some(x => x > 0)) return;
    if (k.leaf) { g -= br(k, 1 - me, () => null, r); return; }
    const keep = new Map();
    solveSubgame(k, H, r, { iters: riters, keep });
    g -= br(k, 1 - me, sigOf(keep), r);
  });
  return g;
}

const t0 = Date.now();
fs.writeFileSync(out, "");
let got = 0, rounds = 0;
const budget = Number(opt("budget", 0)) * 1000, over = () => budget > 0 && Date.now() - t0 > budget;
while (got < Number(want) && !over()) {
  let n = lazyTree(a, b, rounds++ % 2).root, ranges = [H[0].map(() => 1), H[1].map(() => 1)], protect = null;
  while (!n.leaf && got < Number(want) && !over()) {
    const fl = ranges.map(r => floored(r, eps)), me = n.who, hy = hybrid(n, fl);
    if (heightOf(n) === 2 && !n.afterPi && hy.exact && protect) {
      const td = Date.now(), Z = mass(0, fl[0]) * mass(1, fl[1]);
      // the reference: V*, the subgame's value, from its own long solve
      const refKeep = new Map(), ref = solveSubgame(n, H, fl, { iters: riters, keep: refKeep }), rs = sigOf(refKeep);
      const low = -br(n, 1 - me, rs, fl), high = br(n, me, rs, fl), V = (low + high) / 2;
      const norm = x => +(x / Z).toFixed(6), loss = s => norm(V - guarantee(n, fl, s)) / 2;
      const row = { hist: n.hist.trim(), who: me, acts: n.acts, size: size(n), V: norm(V), refGap: norm(high - low), refRoot: +loss(ref.strategy).toFixed(6), full: {}, fullMover: {}, root: {} };
      for (const it of eiters) for (const gad of [true, false]) {
        const keep = new Map(), s = solveSubgame(n, H, fl, { iters: it, protect: gad ? protect : null, keep }), sg = sigOf(keep), key = `${gad ? "g" : "p"}${it}`;
        const bm = br(n, me, sg, fl), bo = br(n, 1 - me, sg, fl);
        row.full[key] = +((norm(bm) + norm(bo)) / 2).toFixed(6);
        row.fullMover[key] = +((norm(V) + norm(bo)) / 2).toFixed(6);
        row.root[key] = +loss(s.strategy).toFixed(6);
      }
      row.root.mod = +loss(modicum.resolveAt(n, fl, null).strategy).toFixed(6);
      row.sec = +((Date.now() - td) / 1000).toFixed(1);
      fs.appendFileSync(out, JSON.stringify(row) + "\n");
      got++;
    }
    const wm = H[me].map((h, i) => h.p * ranges[me][i]), t = wm.reduce((s, x) => s + x, 0);
    const marginal = n.acts.map((_, ai) => wm.reduce((s, x, i) => s + x * hy.strategy[i][ai], 0) / t);
    let u = rng(), ai = 0;
    for (; ai < marginal.length - 1; ai++) { u -= marginal[ai]; if (u < 0) break; }
    const next = [ranges[0], ranges[1]];
    next[me] = ranges[me].map((r, i) => r * hy.strategy[i][ai]);
    // the values the hybrid's solve here leaves below the move it played: what the next decision's gadget protects
    protect = hy.next[ai] ?? null;
    ranges = next; n = n.kids[ai];
  }
}
console.log(`ld-read4 shard ${shard}: ${got} height-2 exact decisions from ${rounds} rounds in ${((Date.now() - t0) / 60000).toFixed(1)} min`);

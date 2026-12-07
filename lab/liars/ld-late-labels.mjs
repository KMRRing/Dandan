// Liar's Dice exact labels from late decisions (Fable 7 Dec 01:28Z, route (c) anchored by (a)): at 2v1 an exact solve
// fits only once the bids are high and the rest of the round is small, so this plays rounds with the p4 blueprint on dealt
// dice (each move random with chance `explore`), tracks both seats' public ranges by the blueprint's strategy, and at each
// decision whose remaining subtree has fewer than `cap` nodes solves it exactly at the floored ranges (`iters` passes).
// Each label is a training row as ld-value-fit's: the net's input at the floored ranges, each seat's values per hand
// normalised by the other's mass. The rows are the 2v1 net's first labels and, from another seed, its fixed held-out set
// (the drift guard for the bootstrapped rounds).
// usage: node lab/liars/ld-late-labels.mjs <shard> <shards> <out> <a> <b> blueprint=<net> [rows=200] [cap=50000]
//        [iters=200] [explore=0.25] [take=0.5] [eps=1e-3] [seed=1]
import fs from "node:fs";
import { hands, lazyTree, solveSubgame } from "./ld-engine.mjs";
import { policyNet } from "./ld-policy.mjs";
import { inputOf, mass } from "./ld-value.mjs";
import { floored } from "./ld-rebel.mjs";
import { seeded } from "../../seats.js";

const [shard, , out, a, b] = process.argv.slice(2), args = process.argv.slice(7);
const opt = (k, d) => args.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const H = [hands(Number(a)), hands(Number(b))], j = JSON.parse(fs.readFileSync(opt("blueprint"), "utf8")), bids = j.bids;
const blue = policyNet(j, H, bids), rng = seeded(Number(opt("seed", 1)) * 7919 + Number(shard));
const want = Number(opt("rows", 200)), cap = Number(opt("cap", 50000)), iters = Number(opt("iters", 200));
const explore = Number(opt("explore", 0.25)), take = Number(opt("take", 0.5)), eps = Number(opt("eps", 1e-3));

/** Nodes below n, counting stops at `cap` (the subtree is too big to solve exactly). */
function size(n, left = { k: cap }) {
  if (--left.k <= 0) return cap;
  if (!n.leaf) for (const c of n.kids) { size(c, left); if (left.k <= 0) return cap; }
  return cap - left.k;
}
const pick = p => { let x = rng(), i = 0; for (; i < p.length - 1 && (x -= p[i]) > 0; i++); return i; };
const deal = s => pick(H[s].map(h => h.p));

fs.writeFileSync(out, JSON.stringify({ bids, n0: H[0].length }) + "\n");
const t0 = Date.now();
let rows = 0, rounds = 0;
while (rows < want) {
  const T = lazyTree(Number(a), Number(b), rounds++ % 2), hand = [deal(0), deal(1)];
  let n = T.root, ranges = H.map(hs => hs.map(() => 1));
  while (!n.leaf && rows < want) {
    if (rng() < take && size(n) < cap) {
      const fl = ranges.map(r => floored(r, eps)), { values } = solveSubgame(n, H, fl, { iters });
      const y = [0, 1].flatMap(s => { const m = mass(H, 1 - s, fl[1 - s]) || 1; return values[s].map(v => +(v / m).toFixed(5)); });
      fs.appendFileSync(out, JSON.stringify({ x: inputOf(n, fl, H, bids).map(v => +v.toFixed(5)), y, hist: n.hist.trim() }) + "\n");
      rows++;
    }
    const strategy = H[n.who].map((_, h) => blue(n, h)), act = rng() < explore ? Math.floor(rng() * n.acts.length) : pick(strategy[hand[n.who]]);
    ranges = ranges.map((r, s) => (s === n.who ? r.map((x, h) => x * strategy[h][act]) : r));
    if (!ranges[n.who].some(x => x > 0)) ranges[n.who] = H[n.who].map(() => 1);   // an explored move the blueprint never makes
    n = n.kids[act];
  }
}
console.log(`ld-late-labels ${a}v${b} shard ${shard}: ${rows} exact labels from ${rounds} rounds in ${((Date.now() - t0) / 60000).toFixed(1)} min`);

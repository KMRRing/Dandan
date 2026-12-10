// Liar's Dice depth-3 convergence at 3v3 (Fable 10 Dec 16:45Z): on states the h4 labeller meets (ld-late-labels' walk,
// blueprint ranges) whose subtree fits `cap`, the exact solve against depth-2 at 100 passes and depth-3 at 100/400/1000
// passes, each over the value net `lnet`, with the time per state. A gap falling with passes means depth-3 was unconverged;
// a flat one means the net at the deeper cuts. One line a state as it finishes, then a summary.
// usage: node lab/liars/ld-d3-conv.mjs <shard> <shards> <out> <a> <b> blueprint=<net> lnet=<value net> [height=4]
//        [cap=200000] [states=3] [min=5000] [iters=200] [explore=0.25] [seed=1] [eps=1e-3] [settings=d2p100,d3p100,d3p400,d3p1000]
import fs from "node:fs";
import { hands, lazyTree, solveSubgame } from "./ld-engine.mjs";
import { policyNet } from "./ld-policy.mjs";
import { mass } from "./ld-value.mjs";
import { floored, frontierOf, heightOf } from "./ld-rebel.mjs";
import { seeded } from "../../seats.js";

const [shard, , out, a, b] = process.argv.slice(2), args = process.argv.slice(7);
const opt = (k, d) => args.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const H = [hands(Number(a)), hands(Number(b))], j = JSON.parse(fs.readFileSync(opt("blueprint"), "utf8")), bids = j.bids;
const blue = policyNet(j, H, bids), rng = seeded(Number(opt("seed", 1)) * 7919 + Number(shard)), eps = Number(opt("eps", 1e-3));
const front = frontierOf(JSON.parse(fs.readFileSync(opt("lnet"), "utf8")), H, bids, eps);
const atHeight = Number(opt("height", 4)), cap = Number(opt("cap", 200000)), want = Number(opt("states", 3));
const minSize = Number(opt("min", 5000)), iters = Number(opt("iters", 200)), explore = Number(opt("explore", 0.25));
const settings = opt("settings", "d2p100,d3p100,d3p400,d3p1000").split(",").map(s => ({ name: s, depth: +s.slice(1, s.indexOf("p")), passes: +s.slice(s.indexOf("p") + 1) }));

function size(n, left = { k: cap }) {
  if (--left.k <= 0) return cap;
  if (!n.leaf) for (const c of n.kids) { size(c, left); if (left.k <= 0) return cap; }
  return cap - left.k;
}
const pick = p => { let x = rng(), i = 0; for (; i < p.length - 1 && (x -= p[i]) > 0; i++); return i; };
const norm = (values, fl) => [0, 1].flatMap(s => { const m = mass(H, 1 - s, fl[1 - s]) || 1; return values[s].map(v => v / m); });
const gap = (u, v) => u.reduce((s, x, i) => s + Math.abs(x - v[i]), 0) / u.length;

const results = [];
fs.writeFileSync(out, "");
for (let rounds = 0; results.length < want && rounds < 5000; rounds++) {
  const T = lazyTree(Number(a), Number(b), rounds % 2), hand = [0, 1].map(s => pick(H[s].map(h => h.p)));
  let n = T.root, ranges = H.map(hs => hs.map(() => 1));
  while (!n.leaf && heightOf(n) <= atHeight && results.length < want) {
    if (heightOf(n) === atHeight) {
      const s = size(n);
      if (s > minSize && s < cap) {
        const fl = ranges.map(r => floored(r, eps)), row = { hist: n.hist.trim(), nodes: s, ms: {}, gap: {} };
        let t = Date.now();
        const exact = norm(solveSubgame(n, H, fl, { iters }).values, fl);
        row.ms.exact = Date.now() - t;
        for (const { name, depth, passes } of settings) {
          t = Date.now();
          row.gap[name] = +gap(exact, norm(solveSubgame(n, H, fl, { iters: passes, depth, frontier: front }).values, fl)).toFixed(5);
          row.ms[name] = Date.now() - t;
        }
        results.push(row);
        fs.appendFileSync(out, JSON.stringify(row) + "\n");
        console.log(`state ${results.length}: ${s} nodes, gap ${JSON.stringify(row.gap)}, ms ${JSON.stringify(row.ms)}`);
      }
    }
    const strategy = H[n.who].map((_, h) => blue(n, h)), act = rng() < explore ? Math.floor(rng() * n.acts.length) : pick(strategy[hand[n.who]]);
    ranges = ranges.map((r, s) => (s === n.who ? r.map((x, h) => x * strategy[h][act]) : r));
    if (!ranges[n.who].some(x => x > 0)) ranges[n.who] = H[n.who].map(() => 1);
    n = n.kids[act];
  }
}
const mean = f => results.reduce((s, r) => s + f(r), 0) / (results.length || 1);
console.log(`shard ${shard} summary over ${results.length} states: ` + ["exact", ...settings.map(s => s.name)].map(k =>
  `${k}${k === "exact" ? "" : ` gap ${mean(r => r.gap[k]).toFixed(4)}`} ${(mean(r => r.ms[k]) / 1000).toFixed(1)} s`).join("; "));

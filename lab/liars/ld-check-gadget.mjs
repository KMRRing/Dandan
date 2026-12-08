// Gadget input check (Fable 8 Dec 20:05Z): replays ld-read4's self-play and, at each of its measured nodes, sets the carried
// protect against the plain solve's own values for the same seat. usage: node lab/liars/ld-check-gadget.mjs <shard> <decisions> <seed> [iters=800]
import fs from "node:fs";
import { hands, lazyTree, solveSubgame } from "./ld-engine.mjs";
import { frontierOf, floored, heightOf } from "./ld-rebel.mjs";
import { makePlayer } from "./ld-round.mjs";
import { seeded } from "../../seats.js";
const [shard, want, seed] = process.argv.slice(2), opt = (k, d) => process.argv.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const a = 2, b = 1, H = [hands(a), hands(b)];
const j = JSON.parse(fs.readFileSync("lab/liars/nets/2v1-rebel1.json", "utf8")), front = frontierOf(j, H, j.bids);
const passes = 100, cap = 50000, per = 2, eps = 1e-3, iters = Number(opt("iters", 800));
const rng = seeded(Number(seed) * 7919 + Number(shard));
function small(n) { let left = cap; const walk = m => { if (--left <= 0) return; if (!m.leaf) for (const c of m.kids) { walk(c); if (left <= 0) return; } }; walk(n); return left > 0; }
function hybrid(n, ranges) {
  if (small(n)) return { ...solveSubgame(n, H, ranges, { iters: 200 }), exact: true };
  const seen = []; let calls = 0;
  const asked = (m, reach) => { const i = calls++ < per ? seen.length : Math.floor(rng() * calls); if (i < per) seen[i] = 1; return front(m, reach); };
  return { ...solveSubgame(n, H, ranges, { iters: passes, depth: 2, frontier: asked }), exact: false };
}
let got = 0, rounds = 0;
while (got < Number(want)) {
  let n = lazyTree(a, b, rounds++ % 2).root, ranges = [H[0].map(() => 1), H[1].map(() => 1)], protect = null, prev = null;
  while (!n.leaf && got < Number(want)) {
    const fl = ranges.map(r => floored(r, eps)), me = n.who, hy = hybrid(n, fl);
    if (heightOf(n) === 2 && !n.afterPi && hy.exact && protect) {
      const opp = 1 - me, plain = solveSubgame(n, H, fl, { iters }), pv = plain.values[opp];
      const gad = solveSubgame(n, H, fl, { iters: 200, protect });
      const w = H[opp].map((h, i) => h.p * fl[opp][i]), W = w.reduce((s, x) => s + x, 0);
      const dot = (x) => x.reduce((s, v, i) => s + v * w[i], 0) / W;
      let above = 0, aboveMass = 0, worst = 0, ae = 0;
      protect.forEach((x, i) => { const d = x - pv[i]; ae += Math.abs(d) * w[i] / W; if (d > 1e-3) { above++; aboveMass += w[i] / W; worst = Math.max(worst, d); } });
      const ctl = solveSubgame(n, H, fl, { iters: 200, protect: pv.map(x => x - 1e-9) }), mAbs = (x, y) => x.reduce((t, v, i) => t + Math.abs(v - y[i]) * w[i] / W, 0);
      const Z = H[me].reduce((s, h, i) => s + h.p * fl[me][i], 0);
      console.log(JSON.stringify({ hist: n.hist.trim(), me, prevHist: prev, nProt: protect.length, nOpp: H[opp].length, protMean: +dot(protect).toFixed(5), plainMean: +dot(pv).toFixed(5),
        ratioMeans: +(dot(protect) / dot(pv)).toFixed(3), meanAbsDiff: +ae.toFixed(5), nAbove: above, massAbove: +aboveMass.toFixed(3), worstAbove: +worst.toFixed(4), massOpp: +W.toFixed(4), massMe: +Z.toFixed(4),
        ctlMean: +dot(ctl.values[opp]).toFixed(5), ctlVsPlainAbs: +mAbs(ctl.values[opp], pv).toFixed(5), gadVsProtAbs: +mAbs(gad.values[opp], protect).toFixed(5), gadVsPlainAbs: +mAbs(gad.values[opp], pv).toFixed(5), gadMean: +dot(gad.values[opp]).toFixed(5), protMaxHand: Math.max(...protect.map(Math.abs)).toFixed(3), plainMaxHand: Math.max(...pv.map(Math.abs)).toFixed(3) }));
      if (process.env.VERBOSE) console.log(H[opp].map((h, i) => `${h.dice.join('')} w=${(w[i] / W).toFixed(3)} prot=${protect[i].toFixed(3)} plain=${pv[i].toFixed(3)} gad=${gad.values[opp][i].toFixed(3)}`).join('\n'));
      got++;
    }
    const wm = H[me].map((h, i) => h.p * ranges[me][i]), t = wm.reduce((s, x) => s + x, 0);
    const marginal = n.acts.map((_, ai) => wm.reduce((s, x, i) => s + x * hy.strategy[i][ai], 0) / t);
    let u = rng(), ai = 0;
    for (; ai < marginal.length - 1; ai++) { u -= marginal[ai]; if (u < 0) break; }
    const next = [ranges[0], ranges[1]];
    next[me] = ranges[me].map((r, i) => r * hy.strategy[i][ai]);
    protect = hy.next[ai] ?? null; prev = n.hist.trim() + " (exact " + hy.exact + ")";
    ranges = next; n = n.kids[ai];
  }
}

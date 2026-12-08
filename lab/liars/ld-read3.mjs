// Liar's Dice diagnosis read 3 (Fable 7 Dec 21:46Z, 8 Dec 03:52Z): where rebel1 loses is the height-2 decisions, the first
// raise after the opening, so read the net there. rebel1-hybrid plays itself (both seats on its own strategy, as the gates'
// engine plays); at each decision whose standing bid has height 2 it records
//   the cut queries its depth-2 re-solve makes, a few sampled per decision, each labelled: solved to the end where the subtree
//   is under the exact limit, else a depth-4 solve with the net at the deeper cuts; the net's error there, normalised as
//   ld-rebel-sampled.mjs reads its held-out error (rebel1's late held-out error: 0.0134);
//   and how far its strategy is from Modicum's on the same node and ranges: KL(hybrid ‖ Modicum) per hand, weighted by the
//   mover's reach, and both strategies' action shares (which bids it over- or under-plays).
// One line a decision. usage: node lab/liars/ld-read3.mjs <shard> <shards> <out> <decisions> <seed> [a=2 b=1]
//   [vnet=lab/liars/nets/2v1-rebel1.json] [blueprint=lab/liars/nets/2v1-p11.json] [passes=100] [mpasses=30] [top=8]
//   [exact=50000] [per=2] [height=2] [xiters=<more exact-solve iteration counts, e.g. 400,800>] [exactonly=0]
//   [rows=0] [rowsout=<out>.rows.jsonl] [nomodicum=0]
// xiters (Fable 8 Dec 10:14Z, the exact solve's own gap, KL 0.093 under the limit): at decisions under the exact limit it
// solves again at each count on the same ranges and records KL to Modicum for each (klx); exactonly=1 keeps only those
// decisions, with no cut labels, for that check alone.
// rows=1 (Fable 8 Dec, rebel2's labels): every cut whose subtree is under the exact limit is also written as a training row
// in ld-late-labels.mjs's format, tagged with its own height, to rowsout (own file: ld-rebel-sampled's rowsIn reads every
// .jsonl under a dir, and the decision lines aren't rows). height=2,3 samples decisions at several heights; per= is the cuts
// kept a decision, so a larger per is more rows a solve. nomodicum=1 skips Modicum (its load and its re-solve, most of a
// decision's time once the rows are the point): the decision lines then carry no kl or modicum shares.
// label=net (Fable 10:14Z, rebel2 step 2): with rows=1 and cutheight=3, the cuts sampled are only those at that height, and
// one NOT under the exact limit is labelled by a depth-2 solve from it (`passes`) with the net at lnet=<json> at its own
// cuts, which land at height >= cutheight + 1 or stay at cutheight on a higher face (the row's `lift` is the share of
// those queries at a greater height), rather than by the vnet depth-4 solve the error is read on. Such a row is tagged by:"net".
import fs from "node:fs";
import { hands, lazyTree, solveSubgame } from "./ld-engine.mjs";
import { inputOf, mass, valueNet } from "./ld-value.mjs";
import { frontierOf, floored, heightOf } from "./ld-rebel.mjs";
import { makePlayer } from "./ld-round.mjs";
import { seeded } from "../../seats.js";

const [shard, , out, want, seed] = process.argv.slice(2), opt = (k, d) => process.argv.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const a = Number(opt("a", 2)), b = Number(opt("b", 1)), H = [hands(a), hands(b)];
const j = JSON.parse(fs.readFileSync(opt("vnet", "lab/liars/nets/2v1-rebel1.json"), "utf8")), bids = j.bids;
const front = frontierOf(j, H, bids), net = valueNet(j, H, bids);
const xiters = opt("xiters", "").split(",").filter(Boolean).map(Number), exactOnly = opt("exactonly", "0") === "1";
const passes = Number(opt("passes", 100)), cap = Number(opt("exact", 50000)), per = Number(opt("per", 2)), heights = opt("height", "2").split(",").map(Number), eps = 1e-3;
const labelNet = opt("label", "") === "net", cutHeights = opt("cutheight", "").split(",").filter(Boolean).map(Number);
const lfront = labelNet ? frontierOf(JSON.parse(fs.readFileSync(opt("lnet", ""), "utf8")), H, bids) : null;
const writeRows = opt("rows", "0") === "1", rowsOut = opt("rowsout", `${out}.rows.jsonl`), noModicum = opt("nomodicum", "0") === "1";
const modicum = noModicum ? null : makePlayer({ a, b, blueprint: opt("blueprint", "lab/liars/nets/2v1-p11.json"), passes: Number(opt("mpasses", 30)), top: Number(opt("top", 8)) });
const rng = seeded(Number(seed) * 7919 + Number(shard));

function small(n) { let left = cap; const walk = m => { if (--left <= 0) return; if (!m.leaf) for (const c of m.kids) { walk(c); if (left <= 0) return; } }; walk(n); return left > 0; }
/** The hybrid's solve at n, the cut queries it made (reservoir of `per`) with it. */
function hybrid(n, ranges) {
  if (small(n)) return { ...solveSubgame(n, H, ranges, { iters: 200 }), cuts: [], exact: true };
  const seen = []; let calls = 0;
  const asked = (m, reach) => { if (!cutHeights.length || cutHeights.includes(heightOf(m))) sample(m, reach); return front(m, reach); };
  const sample = (m, reach) => { const i = calls++ < per ? seen.length : Math.floor(rng() * calls); if (i < per) seen[i] = { n: m, reach: reach.map(x => [...x]) }; };
  return { ...solveSubgame(n, H, ranges, { iters: passes, depth: 2, frontier: asked }), cuts: seen, calls, exact: false };
}
/** The net's error at a cut against its label (normalised as ld-rebel-sampled.mjs's errorOn), and how it was labelled. */
function label({ n, reach }) {
  const fl = reach.map(x => floored(x, eps)), exact = small(n);
  const { values } = exact ? solveSubgame(n, H, fl, { iters: 200 }) : solveSubgame(n, H, fl, { iters: passes, depth: 4, frontier: front });
  let y = values, lift;
  if (labelNet && !exact) {
    // the labeller's own cuts, counted once each, to check that they sit above the row's height
    const asked = new Set(), h0 = heightOf(n), note = m => asked.add(m);
    const counting = Object.assign((m, r, ...rest) => { note(m); return lfront(m, r, ...rest); }, lfront.batch && { batch: list => { list.forEach(({ n: m }) => note(m)); return lfront.batch(list); } });
    y = solveSubgame(n, H, fl, { iters: passes, depth: 2, frontier: counting }).values;
    lift = +([...asked].filter(m => heightOf(m) > h0).length / (asked.size || 1)).toFixed(3);
  }
  const v = net(n, fl);
  let e = 0, k = 0;
  for (const s of [0, 1]) { const m = mass(H, 1 - s, fl[1 - s]) || 1; values[s].forEach((x, i) => { e += Math.abs(v[s][i] - x) / m; k++; }); }
  if (writeRows && (exact || lift !== undefined)) {
    const row = [0, 1].flatMap(s => { const m = mass(H, 1 - s, fl[1 - s]) || 1; return y[s].map(x => +(x / m).toFixed(5)); });
    fs.appendFileSync(rowsOut, JSON.stringify({ x: inputOf(n, fl, H, bids).map(x => +x.toFixed(5)), y: row, hist: n.hist.trim(), height: heightOf(n), ...(lift !== undefined ? { by: "net", lift } : {}) }) + "\n");
  }
  return { err: +(e / k).toFixed(5), exact, height: heightOf(n), lift };
}
const kl = (p, q) => p.reduce((s, x, i) => s + (x > 1e-12 ? x * Math.log(x / Math.max(q[i] ?? 0, 1e-9)) : 0), 0);
const shares = (S, w) => { const t = w.reduce((s, x) => s + x, 0) || 1; return S[0].map((_, ai) => +(S.reduce((s, row, h) => s + w[h] * row[ai], 0) / t).toFixed(4)); };

fs.writeFileSync(out, "");
if (writeRows) fs.writeFileSync(rowsOut, JSON.stringify({ bids, n0: H[0].length }) + "\n");
const t0 = Date.now();
let got = 0, rounds = 0;
while (got < Number(want)) {
  let n = lazyTree(a, b, rounds++ % 2).root, ranges = [H[0].map(() => 1), H[1].map(() => 1)];
  while (!n.leaf && got < Number(want)) {
    const fl = ranges.map(r => floored(r, eps)), me = n.who, hy = hybrid(n, fl);
    if (heights.includes(heightOf(n)) && !n.afterPi && (hy.exact || !exactOnly)) {
      const mo = modicum?.resolveAt(n, fl, null), w = H[me].map((h, i) => h.p * ranges[me][i]);
      const tw = w.reduce((s, x) => s + x, 0) || 1, klTo = S => S.reduce((s, row, h) => s + w[h] * kl(row, mo.strategy[h]), 0) / tw, k = mo && klTo(hy.strategy);
      const klx = mo && hy.exact && xiters.length ? Object.fromEntries(xiters.map(it => [it, +klTo(solveSubgame(n, H, fl, { iters: it }).strategy).toFixed(5)])) : undefined;
      fs.appendFileSync(out, JSON.stringify({ hist: n.hist.trim(), who: me, acts: n.acts, exact: hy.exact, calls: hy.calls ?? 0, kl: mo && +k.toFixed(5), klx,
        hybrid: shares(hy.strategy, w), modicum: mo && shares(mo.strategy, w), cuts: exactOnly ? [] : hy.cuts.map(label) }) + "\n");
      got++;
    }
    const wm = H[me].map((h, i) => h.p * ranges[me][i]), t = wm.reduce((s, x) => s + x, 0);
    const marginal = n.acts.map((_, ai) => wm.reduce((s, x, i) => s + x * hy.strategy[i][ai], 0) / t);
    let u = rng(), ai = 0;
    for (; ai < marginal.length - 1; ai++) { u -= marginal[ai]; if (u < 0) break; }
    const next = [ranges[0], ranges[1]];
    next[me] = ranges[me].map((r, i) => r * hy.strategy[i][ai]);
    ranges = next; n = n.kids[ai];
  }
}
console.log(`ld-read3 shard ${shard}: ${got} height-${heights.join(",")} decisions from ${rounds} rounds in ${((Date.now() - t0) / 60000).toFixed(1)} min`);

// Liar's Dice exact labels from late decisions (Fable 7 Dec 01:28Z, route (c) anchored by (a)): at 2v1 an exact solve
// fits only once the bids are high and the rest of the round is small, so this plays rounds with the p4 blueprint on dealt
// dice (each move random with chance `explore`), tracks both seats' public ranges by the blueprint's strategy, and at each
// decision whose remaining subtree has fewer than `cap` nodes solves it exactly at the floored ranges (`iters` passes).
// Each label is a training row as ld-value-fit's: the net's input at the floored ranges, each seat's values per hand
// normalised by the other's mass. The rows are the 2v1 net's first labels and, from another seed, its fixed held-out set
// (the drift guard for the bootstrapped rounds).
// usage: node lab/liars/ld-late-labels.mjs <shard> <shards> <out> <a> <b> blueprint=<net> [rows=200] [cap=50000]
//        [iters=200] [explore=0.25] [take=0.5] [eps=1e-3] [seed=1] [lnet=<value net> height=<h> [passes=100] [depth=2] [nosamecut=1 [samecutplies=6]]]
// lnet (Fable 9 Dec, 3v3 recipe v1: labels built backwards by bid height): the rounds play as above, but only decisions whose
// standing bid has height == `height` are labelled, and each by a depth-`depth` solve (`passes`) with the value net `lnet` at
// its cuts, which land above that height where the net is already good (exact instead where the subtree is under `cap`).
// Those are the inputs a re-solve's cut queries at that height would feed the net being trained. A row also carries `height`
// and, when the net labelled it, by:"net" and `lift` (the share of the labeller's cut queries above the row's height); the
// default take is then 1, since every state at that height is wanted, and a round ends once the bids pass it.
// nosamecut=1 (Fable 10 Dec 22:58Z; default off, rows byte-identical when absent): a depth cut may land at the labelled
// height itself (a call or a same-height raise doesn't lift the bid), where no net is trained yet (3v3 h4: 28 of 188 sampled
// cut queries, error 0.48-0.68). With it a solve never cuts at a state of height <= the row's: it expands past `depth`
// until the height rises or the leaf is terminal (solveSubgame's cutOk). Applies at every height; costs more nodes per state.
// Cut-query set (Fable 10 Dec 18:38Z): a depth-limited solve asks the value net at its cuts with ranges the solve itself
// made, mostly inputs the net never trained on (clean held-out error ~3x the training-distribution error), so the labels
// should cover those inputs and a held-out set of them is the measure that predicts label quality. Three options, each off
// by default and, when absent, leaving the rows byte-identical:
//   cutlog=<p>     with lnet: log each frontier query (one() and batch()) with chance p to <out>.cuts.jsonl, deduped per
//                  shard by (hist, reach): {hist, who, height, reach (floored, 5 dp), from (the labelled state's height)};
//                  `who` is there because the hist alone doesn't say who opened. Own rng, so the walk and labels don't move.
//   fromcuts=<d,d> instead of walking, relabel the *.cuts.jsonl rows under these dirs (this shard's index mod shards, at
//                  most rows=): rebuilt by walking lazyTree along hist, labelled as above at the logged floored reach,
//                  rows get kind:"cut". Needs the same a b and, unless a node is under cap, lnet. split=held|train
//                  keeps a fixed tenth of the cuts (by a hash of the rounded input x) or the other nine tenths;
//                  skip=<k> passes over the first k of this shard's share, for a further batch.
//   perturb=<s>    each labelled state's ranges are multiplied by exp(s*z), z standard normal, before flooring (ReBeL-style
//                  varied beliefs, cheaper than cuts); rows get kind:"perturb". Own rng, the walk visits the same states.
import fs from "node:fs";
import { hands, lazyTree, solveSubgame } from "./ld-engine.mjs";
import { policyNet } from "./ld-policy.mjs";
import { inputOf, mass } from "./ld-value.mjs";
import { floored, frontierOf, heightOf } from "./ld-rebel.mjs";
import { seeded } from "../../seats.js";

const [shard, , out, a, b] = process.argv.slice(2), args = process.argv.slice(7);
const opt = (k, d) => args.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const H = [hands(Number(a)), hands(Number(b))], j = JSON.parse(fs.readFileSync(opt("blueprint"), "utf8")), bids = j.bids;
const blue = policyNet(j, H, bids), rng = seeded(Number(opt("seed", 1)) * 7919 + Number(shard));
const want = Number(opt("rows", 200)), cap = Number(opt("cap", 50000)), iters = Number(opt("iters", 200));
const explore = Number(opt("explore", 0.25)), eps = Number(opt("eps", 1e-3));
const lnet = opt("lnet", ""), atHeight = Number(opt("height", 0)), take = Number(opt("take", lnet ? 1 : 0.5));
const lfront = lnet ? frontierOf(JSON.parse(fs.readFileSync(lnet, "utf8")), H, bids, eps) : null;
const passes = Number(opt("passes", 100)), depth = Number(opt("depth", 2));
const cutlog = Number(opt("cutlog", 0)), fromcuts = opt("fromcuts", ""), perturb = Number(opt("perturb", 0));
// separate streams so logging and perturbing never shift the walk's draws
const aux = salt => seeded((Number(opt("seed", 1)) * 7919 + Number(shard)) * 31 + salt), cutRng = aux(1), pertRng = aux(2);
const gauss = () => Math.sqrt(-2 * Math.log(1 - pertRng())) * Math.cos(2 * Math.PI * pertRng());
const nosamecut = opt("nosamecut", "0") === "1", samecutPlies = Number(opt("samecutplies", 6));
const cutFile = `${out}.cuts.jsonl`, seen = new Set();

/** Nodes below n, counting stops at `cap` (the subtree is too big to solve exactly). */
function size(n, left = { k: cap }) {
  if (--left.k <= 0) return cap;
  if (!n.leaf) for (const c of n.kids) { size(c, left); if (left.k <= 0) return cap; }
  return cap - left.k;
}
const pick = p => { let x = rng(), i = 0; for (; i < p.length - 1 && (x -= p[i]) > 0; i++); return i; };
const deal = s => pick(H[s].map(h => h.p));

/** Solve (n, floored ranges fl) and append its row: exact where the subtree is under cap (or without lnet), else by net. */
function label(n, fl, kind) {
  const exact = !lnet || size(n) < cap, asked = new Set(), h0 = heightOf(n);
  // the net floors the reach itself, so the logged query is that floored reach and relabelling it takes it as fl as it is
  const note = (m, reach) => {
    if (!(cutRng() < cutlog)) return;
    const r = reach.map(v => Array.from(floored(v, eps), x => +x.toFixed(5))), key = `${m.hist}|${JSON.stringify(r)}`;
    if (seen.has(key)) return;
    seen.add(key);
    fs.appendFileSync(cutFile, JSON.stringify({ hist: m.hist.trim(), who: m.who, height: heightOf(m), reach: r, from: h0 }) + "\n");
  };
  const counting = lnet && Object.assign((m, r, ...rest) => { asked.add(m); note(m, r); return lfront(m, r, ...rest); },
    lfront.batch && { batch: list => { list.forEach(({ n: m, reach }) => { asked.add(m); note(m, reach); }); return lfront.batch(list); } });
  // the expansion guard (Fable 11 Dec 00:42Z): past `samecutplies` plies beyond the depth a same-height node is cut anyway,
  // and the row says so (forced), so an unbounded same-height subtree can't stall a shard
  const plies = m => m.hist.trim().split(/\s+/).length - n.hist.trim().split(/\s+/).length;
  let forced = 0;
  const cutOk = m => heightOf(m) > h0 || (plies(m) >= depth + samecutPlies && ++forced > 0);
  const { values } = exact ? solveSubgame(n, H, fl, { iters }) : solveSubgame(n, H, fl, { iters: passes, depth, frontier: counting, ...(nosamecut && { cutOk }) });
  const y = [0, 1].flatMap(s => { const m = mass(H, 1 - s, fl[1 - s]) || 1; return values[s].map(v => +(v / m).toFixed(5)); });
  fs.appendFileSync(out, JSON.stringify({ x: inputOf(n, fl, H, bids).map(v => +v.toFixed(5)), y, hist: n.hist.trim(),
    ...(lnet && { height: h0, ...(!exact && { by: "net", lift: +([...asked].filter(m => heightOf(m) > h0).length / (asked.size || 1)).toFixed(3) }) }),
    ...(kind && { kind }), ...(forced && { forced: 1 }) }) + "\n");
}

/** A logged cut's node again: the hist's moves walked down lazyTree from whichever opener leaves `who` to move there. */
function rebuild(hist, who) {
  for (const starter of [0, 1]) {
    let n = lazyTree(Number(a), Number(b), starter).root;
    for (const t of hist.split(/\s+/).filter(Boolean)) { const i = n.leaf ? -1 : n.acts.indexOf(t); if (i < 0) { n = null; break; } n = n.kids[i]; }
    if (n && !n.leaf && n.who === who && n.hist.trim() === hist) return n;
  }
  throw new Error(`cannot rebuild ${hist} (who ${who})`);
}

fs.writeFileSync(out, JSON.stringify({ bids, n0: H[0].length }) + "\n");
const t0 = Date.now();
let rows = 0, rounds = 0;
if (fromcuts) {
  const files = fromcuts.split(",").flatMap(d => fs.readdirSync(d).filter(f => f.endsWith(".cuts.jsonl")).sort().map(f => `${d}/${f}`));
  // split=held keeps the tenth of cuts whose rounded input x (what the net sees) hashes to 0 mod 10, split=train the rest:
  // disjoint by x by construction, however the shards divide them (Fable 11 Dec 06:47Z; hashing (hist, reach) let 43 of
  // 188 held states share an x with training through rounding, in a-ld-cut-3v3 and a-ld-cut2-3v3)
  const split = opt("split", ""), tenth = l => [...l].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 10 === 0;
  const xOf = c => JSON.stringify(inputOf(rebuild(c.hist, c.who), c.reach, H, bids).map(v => +v.toFixed(5)));
  const mine = files.flatMap(f => fs.readFileSync(f, "utf8").split("\n").filter(Boolean))
    .filter(l => !split || (split === "held") === tenth(xOf(JSON.parse(l))))
    .filter((_, i) => i % Number(process.argv[3]) === Number(shard)).slice(Number(opt("skip", 0)));   // skip: a later batch of the same share
  for (const line of mine) {
    if (rows >= want) break;
    const c = JSON.parse(line);
    label(rebuild(c.hist, c.who), c.reach, "cut");
    rows++;
  }
}
while (!fromcuts && rows < want) {
  const T = lazyTree(Number(a), Number(b), rounds++ % 2), hand = [deal(0), deal(1)];
  let n = T.root, ranges = H.map(hs => hs.map(() => 1));
  while (!n.leaf && rows < want) {
    if (lnet && heightOf(n) > atHeight) break;   // bids only rise: no later state of this round is at the height
    if (lnet ? heightOf(n) === atHeight && rng() < take : rng() < take && size(n) < cap) {
      const fl = (perturb ? ranges.map(r => r.map(x => x * Math.exp(perturb * gauss()))) : ranges).map(r => floored(r, eps));
      label(n, fl, perturb ? "perturb" : "");
      rows++;
    }
    const strategy = H[n.who].map((_, h) => blue(n, h)), act = rng() < explore ? Math.floor(rng() * n.acts.length) : pick(strategy[hand[n.who]]);
    ranges = ranges.map((r, s) => (s === n.who ? r.map((x, h) => x * strategy[h][act]) : r));
    if (!ranges[n.who].some(x => x > 0)) ranges[n.who] = H[n.who].map(() => 1);   // an explored move the blueprint never makes
    n = n.kids[act];
  }
}
console.log(`ld-late-labels ${a}v${b} shard ${shard}: ${rows} exact labels from ${rounds} rounds in ${((Date.now() - t0) / 60000).toFixed(1)} min`);

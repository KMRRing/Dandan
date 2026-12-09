// Liar's Dice's value net (Fable 29 Nov 2026 06:45Z), its data and its use. A public state is a node of the round's tree (the
// last bid and who is to move) with both seats' ranges; its value is each seat's expected payoff per hand when both play the
// equilibrium of the rest of the round from there. The net learns that function from exact solves (solveSubgame below the
// node, no depth limit) at the public states the engine reaches, its ranges jittered so the net also sees ranges near them;
// continual re-solving then cuts its subgame at a depth and asks the net at the cut.
//
// Modicum's leaves need one value per continuation (Fable 29 Nov 12:55Z): the net then also takes the continuation and the
// searching seat, and its data are the exact continuation values the engine asks for at its cuts (sampled).
//
// data:   node lab/liars/ld-value.mjs data <a> <b> <out.jsonl> [jitter=3] [passes=200] [seed=1]
// cdata:  node lab/liars/ld-value.mjs cdata <a> <b> <out.jsonl> <policy net.json> [passes=100] [depth=2] [every=200] [seed=1]
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { hands, tree, solveSubgame, continualStrategy, modicum, exactContinuations, BIASES } from "./ld-engine.mjs";
import { policyNet } from "./ld-policy.mjs";
import { bidsAfter } from "./codex/boast-rules.js";
import { OPTS } from "./ld-small.mjs";
import { seeded } from "../../seats.js";

/** The bids a round of these cups can see, in a fixed order: the net's one-hot of the last bid. */
export function bidIndex(trees) {
  const keys = new Set();
  const walk = n => { if (n.leaf) return; for (const a of n.acts) if (/^\d+[zw]\d$/.test(a)) keys.add(a); n.kids.forEach(walk); };
  trees.forEach(T => walk(T.root));
  return [...keys].sort();
}
/** bidIndex without a tree, for sizes whose tree can't be built (3v3 has 8e11 nodes): the same bids, found by walking the
 *  standing bids (a bid's successors depend on nothing else) with ld-cost.mjs's enumeration. */
export function bidIndexOf(a, b) {
  const seen = new Set(), key = x => `${x.n}${x.z ? "z" : "w"}${x.f}`, cap = a + b;
  const walk = prev => { for (const x of bidsAfter(prev, 2, OPTS, cap)) if (!seen.has(key(x))) { seen.add(key(x)); walk(x); } };
  walk(null);
  return [...seen].sort();
}
const lastBid = n => n.hist.trim().split(" ").filter(x => /^\d+[zw]\d$/.test(x)).pop() || "";

/** The net's input: the last bid (one-hot, none at the start), who moves, whether 劈 was called on the bid (the bidder
 *  answers), and each seat's range as chances (range × the hand's own chance, normalised). */
export function inputOf(n, ranges, H, bids) {
  const x = new Array(bids.length + 2 + H[0].length + H[1].length).fill(0), b = bids.indexOf(lastBid(n));
  if (b >= 0) x[b] = 1;
  x[bids.length] = n.who;
  x[bids.length + 1] = n.afterPi ? 1 : 0;
  let at = bids.length + 2;
  for (const s of [0, 1]) {
    const w = H[s].map((h, i) => h.p * ranges[s][i]), t = w.reduce((a, y) => a + y, 0) || 1;
    w.forEach(y => { x[at++] = y / t; });
  }
  return x;
}

/** The bids said so far, by whom, seen from the seat to move: the active indices of a 2×bids multi-hot (first block the
 *  mover's own bids, second the other seat's). Bids alternate, so the last was the other seat's, or the mover's own when it
 *  answers a 劈 (Fable 3 Dec 18:30Z: the blueprint gets the bidding back). */
export function historyOf(n, bids) {
  const said = n.hist.trim().split(" ").filter(k => k && k !== "pi"), lastMine = !!n.afterPi;
  return said.map((k, i) => {
    const mine = ((said.length - 1 - i) % 2 === 0) === lastMine;
    return (mine ? 0 : bids.length) + bids.indexOf(k);
  });
}

/** Counterfactual values as expected values per hand: divided by the chance mass of the other seat's range. */
export const mass = (H, s, r) => H[s].reduce((a, h, i) => a + h.p * r[i], 0);

/** The exact value of a public state: both seats' expected payoffs per hand at the equilibrium below it. */
export function exactValue(n, H, ranges, passes) {
  const { values } = solveSubgame(n, H, ranges, { iters: passes });
  return [0, 1].map(s => { const m = mass(H, 1 - s, ranges[1 - s]) || 1; return values[s].map(v => v / m); });
}

/** A net from its file ({ layers: [{n, k, w, b}] }, ReLU between, linear out): the frontier for solveSubgame. */
export function valueNet(j, H, bids) {
  const layers = j.layers.map(l => ({ ...l, w: Float64Array.from(l.w), b: Float64Array.from(l.b) }));
  const forward = x => layers.reduce((h, l, li) => {
    const y = new Float64Array(l.n);
    for (let o = 0; o < l.n; o++) { let s = l.b[o]; for (let i = 0; i < l.k; i++) s += l.w[o * l.k + i] * h[i]; y[o] = li < layers.length - 1 && s < 0 ? 0 : s; }
    return y;
  }, x);
  // twopart (ld_value.py --twopart): each seat's value, then per-hand deviations taken to mean zero over the seat's range,
  // which the input carries (each seat's range weights, summing to 1, at its end)
  const two = j.kind === "twopart";
  const withInput = (x, reach) => {
    const out = forward(x), n0 = H[0].length, NH = n0 + H[1].length, y = two ? out.subarray(2) : out, q0 = x.length - NH;
    return [0, 1].map(s => {
      const m = mass(H, 1 - s, reach[1 - s]), at = s ? n0 : 0, n = s ? H[1].length : n0, d = y.subarray(at, at + n);
      const shift = two ? out[s] - d.reduce((t, v, i) => t + v * x[q0 + at + i], 0) : 0;
      return Array.from(d, v => (v + shift) * m);
    });
  };
  /** Many inputs at once, each layer's weight row reused across the batch: rows of the net's raw output. */
  const forwardBatch = X => {
    let h = X, k = X[0]?.length ?? 0;
    layers.forEach((l, li) => {
      const y = X.map(() => new Float64Array(l.n)), last = li === layers.length - 1;
      for (let o = 0; o < l.n; o++) {
        const w = l.w.subarray(o * l.k, (o + 1) * l.k);
        for (let b = 0; b < h.length; b++) { const x = h[b]; let s = l.b[o]; for (let i = 0; i < k; i++) s += w[i] * x[i]; y[b][o] = !last && s < 0 ? 0 : s; }
      }
      h = y; k = l.n;
    });
    return h;
  };
  return Object.assign((n, reach) => withInput(inputOf(n, reach, H, bids), reach), { withInput, forwardBatch, two });
}

const CHOICES = Object.keys(BIASES);
/** A continuation's input: the public state's, then the continuation (one-hot) and the searching seat. */
export const continuationInput = (n, r, H, bids, c, me) => [...inputOf(n, r, H, bids), ...CHOICES.map((_, k) => (k === c ? 1 : 0)), me];

/** Modicum's continuation values from a net trained on exact ones: per searching seat, (node, continuation, ranges) → each
 *  seat's counterfactual values per hand. */
export function continuationNet(j, H, bids) {
  const one = valueNet(j, H, bids);
  return me => (n, c, r) => one.withInput(continuationInput(n, r, H, bids, c, me), r);
}

const programRun = !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href, arg = (k, d) => Number((process.argv.find(x => x.startsWith(`${k}=`)) || `=${d}`).split("=")[1]);
if (programRun && process.argv[2] === "cdata") {
  const [, , , a, b, out, policy] = process.argv, H = [hands(+a), hands(+b)], trees = [tree(+a, +b, 0), tree(+a, +b, 1)], bids = bidIndex(trees);
  const pj = JSON.parse(fs.readFileSync(policy, "utf8")), blue = policyNet(pj, H, pj.bids), rng = seeded(arg("seed", 1)), every = arg("every", 200);
  fs.writeFileSync(out, JSON.stringify({ bids, hands: H.map(h => h.map(x => x.key)), choices: CHOICES }) + "\n");
  let n = 0;
  for (const T of trees) {
    const memos = [0, 1].map(() => Object.fromEntries(CHOICES.map(k => [k, new Map()])));
    const exact = [0, 1].map(me => exactContinuations(H, blue, me, memos[me]));
    const sampled = me => (node, c, r) => {
      const v = exact[me](node, c, r);
      if (rng() * every < 1) {
        const m = [0, 1].map(s => mass(H, 1 - s, r[1 - s]) || 1);
        fs.appendFileSync(out, JSON.stringify({ x: continuationInput(node, r, H, bids, c, me), y: v.flatMap((vs, s) => vs.map(x => x / m[s])) }) + "\n");
        n++;
      }
      return v;
    };
    continualStrategy(T, H, arg("passes", 100), { depth: arg("depth", 2), frontierFor: me => modicum(H, blue, me, null, sampled(me)) });
  }
  console.log(`ld-value: ${n} continuation values written to ${out}`);
}

if (programRun && process.argv[2] === "data") {      // run as a program, not imported
  const [, , , a, b, out] = process.argv;
  const H = [hands(+a), hands(+b)], trees = [tree(+a, +b, 0), tree(+a, +b, 1)], bids = bidIndex(trees), rng = seeded(arg("seed", 1));
  const jitter = arg("jitter", 3), passes = arg("passes", 200);
  fs.writeFileSync(out, JSON.stringify({ bids, hands: H.map(h => h.map(x => x.key)) }) + "\n");
  let n = 0;
  for (const T of trees) {
    // the public states the engine reaches, with its own ranges (continual re-solving with true values, as it would play)
    const seen = [];
    continualStrategy(T, H, 100, { visit: (node, ranges) => seen.push([node, ranges]) });
    for (const [node, ranges] of seen) for (let k = 0; k <= jitter; k++) {
      const r = k ? ranges.map(rs => rs.map(x => x * Math.exp(rng() * 2 - 1) + (rng() < 0.15 ? rng() * 0.2 : 0))) : ranges;
      if (!mass(H, 0, r[0]) || !mass(H, 1, r[1])) continue;
      fs.appendFileSync(out, JSON.stringify({ x: inputOf(node, r, H, bids), y: exactValue(node, H, r, passes).flat() }) + "\n");
      n++;
    }
  }
  console.log(`ld-value: ${n} public states written to ${out}`);
}

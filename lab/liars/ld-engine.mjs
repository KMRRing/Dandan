// Liar's Dice's engine, the search core (Fable 28 Nov 2026 23:05Z): at each decision, CFR+ over the public subgame below
// the position, from every seat's range (the chance of each hand given the bids so far), to a depth; where the depth runs
// out, a value function gives each seat's value per hand (exact here, a value net in the engine). The move comes from the
// subgame's average strategy at its root. All of that depends only on what is public, so the ranges are too: after a move,
// each seat's range is reweighted by the chance the search gave that move with each hand (Bayes), and every player,
// whatever its own cup, computes the same ranges. The engine's own hand enters only at the last step, picking from its row.
//
// In Codex's rules the round's future depends only on the last bid and who is to move, so a public state is a node of the
// round's tree (ld-small.mjs tree()), and the subgame is that node's subtree cut at the depth.
import { hands, tree, OPTS } from "./ld-small.mjs";
import { bidsAfter, tableCount } from "./codex/boast-rules.js";

/** The dice showing a bid's face on the table, Codex's count. */
export const count = (cups, bid) => tableCount(cups, bid, OPTS);

const uniform = n => n.acts.map(() => 1 / n.acts.length);

/** Seat 0's payoff at a true leaf for each pair of hands, flat float32
 *  (hand of seat 0 × hands of seat 1 + hand of seat 1), shared by every leaf with the same bid, caller and stake: at 5×5 a leaf's table is 252×252, and a round expands about a thousand leaves over some 400 distinct
 *  ones (30 Nov: per-leaf nested arrays took a shard to 2.7 GB, over the fleet's 1.8–2 GB a slot; 9 Dec: leafCfv's own
 *  per-leaf cache did the same at 3v3, 0.9 GB for a 30k-node exact solve). Payoffs are ±1, 2, 4: exact in float32. */
const leafTables = new WeakMap();
export function leafMatrix(leaf, H) {
  let byH = leafTables.get(H);
  if (!byH) leafTables.set(H, (byH = new Map()));
  const b = leaf.bid, key = `${b.n}${b.z ? "z" : "w"}${b.f}|${b.s}|${leaf.challenger}|${leaf.stake}`;
  let M = byH.get(key);
  if (!M) {
    const n1 = H[1].length;
    M = new Float32Array(H[0].length * n1);
    H[0].forEach((h0, i) => H[1].forEach((h1, j) => {
      const held = count([h0.dice, h1.dice], b) >= b.n, loser = held ? leaf.challenger : b.s;
      M[i * n1 + j] = loser === 0 ? -leaf.stake : leaf.stake;
    }));
    byH.set(key, M);
  }
  return M;
}

/** Counterfactual values at a true leaf: each seat's per hand, weighted by the chance and reach of the other's hands. Plain
 *  loops: this is the walk's hot path. */
function leafCfv(leaf, H, reach) {
  // a pointer to the shared table, not a table: the key string costs more than the walk's multiply-adds at 2v1's sizes
  const M = (leaf.M ??= leafMatrix(leaf, H)), n0 = H[0].length, n1 = H[1].length, v0 = new Array(n0).fill(0), v1 = new Array(n1).fill(0);
  const w0 = new Float64Array(n0), w1 = new Float64Array(n1);
  for (let i = 0; i < n0; i++) w0[i] = H[0][i].p * reach[0][i];
  for (let j = 0; j < n1; j++) w1[j] = H[1][j].p * reach[1][j];
  for (let i = 0; i < n0; i++) {
    const at = i * n1;
    for (let j = 0; j < n1; j++) { const u = M[at + j]; v0[i] += w1[j] * u; v1[j] -= w0[i] * u; }
  }
  return [v0, v1];
}

/** CFR+ on the subgame at `root` from `ranges` (reach per hand, each seat), cut at `depth` plies; at a cut node `frontier(node,
 *  reach)` gives the two seats' counterfactual values. Returns the average strategy at the root, per hand of the seat to
 *  move, and the root's counterfactual values under it (for training a value net); `keep` (a Map) gets every node's.
 *  The average, not a random iteration's strategy (ReBeL's choice): drawn afresh at each decision, independent iterations
 *  are out of step with each other and a best response took 1.3 stakes a round off the result (29 Nov, 1v1). */
export function solveSubgame(root, H, ranges, { iters = 100, depth = Infinity, frontier = null, keep = null, protect = null, abstract = null, sample = null, cutOk = null }) {
  const R = new Map(), S = new Map();
  const tables = n => {
    if (!R.has(n)) { R.set(n, H[n.who].map(() => new Float64Array(n.acts.length))); S.set(n, H[n.who].map(() => new Float64Array(n.acts.length))); }
    return [R.get(n), S.get(n)];
  };
  // regret matching on the positive parts (CFR+ keeps regrets ≥ 0; linear CFR's can be negative)
  const now = (n, h) => { const r = tables(n)[0][h], t = r.reduce((s, x) => s + Math.max(0, x), 0); return t > 0 ? Array.from(r, x => Math.max(0, x) / t) : uniform(n); };
  // sampled play draws one pass's own strategy, so passes run linear CFR (regrets weighted by t, never floored; ReBeL's
  // choice): a CFR+ pass's floored regrets sit at zero once a hand's choice settles and then play uniform (4 Dec, 1.80 at 1v1)
  const linear = !!sample;
  const avg = (n, h) => { const s = tables(n)[1][h], t = s.reduce((a, x) => a + x, 0); return t > 0 ? Array.from(s, x => x / t) : uniform(n); };
  // below the root, `abstract` may keep only some actions (Fable 30 Nov 01:05Z, action abstraction for 5×5 on CPU); the
  // others get no probability here, and the next decision re-solves whatever was actually played in full
  const choice = (n, d, pick) => {
    const allowed = d >= 1 && abstract ? abstract(n) : null;
    return [allowed, H[n.who].map((_, h) => {
      const p = pick(n, h);
      if (!allowed) return p;
      const q = p.map((x, ai) => (allowed[ai] ? x : 0)), t = q.reduce((a, x) => a + x, 0), k = allowed.filter(Boolean).length;
      return t > 0 ? q.map(x => x / t) : allowed.map(x => (x ? 1 / k : 0));
    })];
  };
  // a frontier with .batch (7 Dec, Fable 05:31Z: LBR and xq need thousands of decisions, and 96% of a 2v1 decision was
  // the net, one cut at a time): each pass first walks the strategies alone to every cut, valuing them all in one batch.
  // A node's strategy is read on entry and its regrets change only at its own visit, so the walk meets the same reaches.
  // cutOk(node), when given (Fable 10 Dec 22:58Z): a node at the depth is cut only where it says yes, else the solve keeps
  // expanding below it (unbounded by depth: the caller's predicate must hold at some depth on every line, as a rising bid does)
  const cuts = (n, d) => d >= depth && (!cutOk || cutOk(n));
  const cache = frontier?.batch ? new Map() : null;
  const gather = (n, reach, d, list) => {
    if (n.leaf) return;
    if (cuts(n, d)) { list.push({ n, reach }); return; }
    const [allowed, sig] = choice(n, d, now), me = n.who;
    n.kids.forEach((k, ai) => {
      if (allowed && !allowed[ai]) return;
      const r = [reach[0], reach[1]];
      r[me] = reach[me].map((x, h) => x * sig[h][ai]);
      gather(k, r, d + 1, list);
    });
  };
  const prime = reach => {
    if (!cache) return;
    const list = [];
    gather(root, reach, 0, list);
    const v = frontier.batch(list);
    cache.clear(); list.forEach(({ n }, i) => cache.set(n, v[i]));
  };
  const walk = (n, reach, d, t, pick) => {
    if (n.leaf) return leafCfv(n, H, reach);
    if (cuts(n, d)) return (t && cache?.get(n)) || frontier(n, reach, t, pick === avg);
    const [allowed, sig] = choice(n, d, pick), me = n.who, other = 1 - me;
    const vMe = H[me].map(() => 0), vOther = H[other].map(() => 0), kids = [];
    n.kids.forEach((k, ai) => {
      if (allowed && !allowed[ai]) { kids.push(null); return; }
      const r = [null, null];
      r[me] = reach[me].map((x, h) => x * sig[h][ai]); r[other] = reach[other];
      const v = walk(k, r, d + 1, t, pick);
      kids.push(v[me]);
      v[me].forEach((x, h) => { vMe[h] += sig[h][ai] * x; });
      v[other].forEach((x, h) => { vOther[h] += x; });
    });
    if (t) {
      const [Rn, Sn] = tables(n);
      for (let h = 0; h < H[me].length; h++) for (let ai = 0; ai < n.acts.length; ai++) {
        if (!kids[ai]) continue;
        Rn[h][ai] = linear ? Rn[h][ai] + t * (kids[ai][h] - vMe[h]) : Math.max(0, Rn[h][ai] + kids[ai][h] - vMe[h]);
        Sn[h][ai] += t * reach[me][h] * sig[h][ai];
      }
    }
    const out = [null, null]; out[me] = vMe; out[other] = vOther;
    return out;
  };
  // the gadget (continual re-solving, DeepStack, Moravčík et al. 2017): with `protect`, the opponent's counterfactual values
  // here from the solve above, each of its hands first chooses to enter the re-solve or take that value. Its entering
  // chance then weights its range, so the re-solve can't make itself cheaper for any hand the solve above had planned
  // against, and the drift that keeps plain re-solving exploitable is bounded by how good those values were.
  const me = root.who, opp = 1 - me, G = protect && H[opp].map(() => [0, 0]);
  const enter = () => G.map(([e, q]) => (e + q > 0 ? e / (e + q) : 0.5));
  // sample (an rng): play one pass's strategy at the root, the pass drawn uniformly (ReBeL's safe play, Brown et al. 2020;
  // retried 4 Dec with value-net cuts, where the average proved unsafe)
  // drawn with probability ∝ t, the weight CFR+'s linear average gives pass t (ReBeL samples by the average's weights)
  const at = sample ? Math.max(1, Math.ceil(iters * Math.sqrt(sample()))) : 0;
  // the drawn pass's whole strategy is kept, so the values carried to the next decision (protect) come from the strategy
  // actually played, not the average (4 Dec: carried from the average, a mixture of eight draw sets read 1.73 at 1v1)
  let drawn = null, snap = null;
  const snapNow = (n, h) => { const r = snap.get(n)?.[h]; if (!r) return uniform(n); const t = r.reduce((s, x) => s + Math.max(0, x), 0); return t > 0 ? Array.from(r, x => Math.max(0, x) / t) : uniform(n); };
  for (let t = 1; t <= iters; t++) {
    if (t === at) { snap = new Map([...R].map(([n, rows]) => [n, rows.map(r => Float64Array.from(r))])); drawn = H[me].map((_, h) => snapNow(root, h)); }
    if (!G) { prime(ranges); walk(root, ranges, 0, t, now); continue; }
    const f = enter(), r = [null, null];
    r[me] = ranges[me]; r[opp] = ranges[opp].map((x, j) => x * f[j]);
    prime(r);
    const v = walk(root, r, 0, t, now)[opp];   // the opponent's values per hand if it enters
    for (let j = 0; j < f.length; j++) {
      const mean = f[j] * v[j] + (1 - f[j]) * protect[j];
      G[j][0] = Math.max(0, G[j][0] + v[j] - mean); G[j][1] = Math.max(0, G[j][1] + protect[j] - mean);
    }
  }
  if (keep) for (const n of R.keys()) keep.set(n, H[n.who].map((_, h) => avg(n, h)));
  // the mover's counterfactual values at each child under the average, against the opponent's true range (the gadget's
  // entering chance is a device of the re-solve, not a move of the opponent's): what the next re-solve protects
  const strategy = drawn ?? H[me].map((_, h) => avg(root, h));
  const next = root.kids.map(k => walk(k, ranges, 1, 0, drawn ? snapNow : avg)[me]);
  return { strategy, values: walk(root, ranges, 0, 0, avg), next };
}

/** The engine's strategy over a whole round, as ld-small's exploitability() takes it: at every public node the search's
 *  root strategy, from the Bayes ranges its own earlier choices imply; each re-solve after the first
 *  protects the opponent's values that the previous one (the opponent's own, a move earlier) left at this node. Ranges stay
 *  unnormalised (products of the engine's own chances), so they and the protected values keep one scale. A cut takes
 *  `frontier`, or `frontierFor(seat)` when the cut's values depend on who searches (modicum()). */
export function continualStrategy(T, H, iters, { depth = Infinity, frontier = null, frontierFor = null, visit = null, abstract = null, sample = null, gadget = true, floor = 0 } = {}) {
  const table = new Map();
  const walk = (n, ranges, protect) => {
    if (n.leaf) return;
    visit?.(n, ranges, protect);
    // floor: the solve sees every hand of both seats with at least that share of the top hand's weight, so a hand the drawn
    // play never brings here still gets regrets (4 Dec: with the opponent's range ~0, a drawn pass plays uniform there)
    const seen = floor ? ranges.map(r => { const mx = Math.max(...r, 1e-300); return r.map(x => (1 - floor) * x / mx + floor); }) : ranges;
    const { strategy: sig, next } = solveSubgame(n, H, seen, { iters, protect: gadget ? protect : null, depth, abstract, sample, frontier: frontierFor ? frontierFor(n.who) : frontier });
    table.set(n, sig);
    n.kids.forEach((k, a) => {
      const r = [ranges[0], ranges[1]];
      r[n.who] = ranges[n.who].map((x, h) => x * sig[h][a]);
      // a move the mover never makes (a sampled pass often gives exact zeros) still needs a strategy below it, since a
      // best response may steer there; it is solved as if reached with a sliver of every hand (4 Dec: left unsolved it
      // defaulted to uniform and the sampled read collapsed to 1.8 at 1v1)
      if (r[n.who].some(x => x > 1e-15)) walk(k, r, next[a]);
      else if (sample) { r[n.who] = H[n.who].map(() => 1e-9); walk(k, r, null); }
    });
  };
  walk(T.root, [H[0].map(() => 1), H[1].map(() => 1)], null);
  return (n, h) => table.get(n)?.[h] || uniform(n);
}

/** Modicum's leaves (Brown, Sandholm & Amos 2018, depth-limited solving; Fable 29 Nov 08:50Z): at a cut, the searcher's
 *  opponent chooses per hand among `k` continuation strategies for the rest of the round, the searcher playing `blueprint`
 *  there. A single value at a cut fails (29 Nov: 0.173 at depth 2 even with exact values), because the searcher's range
 *  moves the opponent's best continuation; with a choice the opponent can't be cheated. The continuations: the blueprint,
 *  and the blueprint leaning towards calling (开 and 劈), towards raising the count, and towards plain (斋) bids.
 *  Each continuation's payoff for every pair of hands below a node is computed once (payoffMatrix), so a pass costs a
 *  product of a matrix and a range per leaf and choice. Returns solveSubgame's `frontier` for a search by seat `me`. */
let LEAN = 4;
/** How strongly the biased continuations lean (×4 by default); ld-gate's lean= sets it, for testing whether a sharper
 *  blueprint needs more spread at the cut (29 Nov: 2v1's loop grew more exploitable as its blueprint improved). */
export const setLean = k => { LEAN = k; };
export const BIASES = {
  blueprint: () => 1,
  call: a => (a === "kai" || a === "pi" || a === "fanpi" ? LEAN : 1),
  raise: (a, prev) => { const b = parseBid(a); return b && (!prev || b.n > prev.n) ? LEAN : 1; },
  plain: a => (parseBid(a)?.z ? LEAN : 1),
};
const parseBid = a => { const m = /^(\d+)([zw])(\d)$/.exec(a); return m && { n: +m[1], z: m[2] === "z", f: +m[3] }; };
const lastOf = n => parseBid(n.hist.trim().split(" ").filter(x => parseBid(x)).pop() || "");
const CALL = new Set(["kai", "pi", "take", "fanpi"]);

/** Seat 0's payoff for each pair of hands below `n` when seat `s` plays `blueprint` and the other seat its `bias` of it,
 *  flat (hand of seat 0 × hands of seat 1 + hand of seat 1), float32: 2v1 has 195k decision nodes a starter, and nested
 *  arrays of doubles took 4 GB for one. */
export function payoffMatrix(n, H, blueprint, s, bias, memo, markov = false) {
  const nJ = H[1].length;
  if (n.leaf) return leafMatrix(n, H);
  // a blueprint that sees only the public state (the policy net) plays the same below every history reaching it, and the
  // round's future depends only on the last bid and who moves: one matrix per public state, not per history (29 Nov: 2v1's
  // 195k decision nodes a starter share 2 x its bids' states)
  const key = markov ? publicKey(n) : n, hit = memo.get(key);
  if (hit) return hit;
  const kids = n.kids.map(k => payoffMatrix(k, H, blueprint, s, bias, memo, markov)), prev = lastOf(n);
  const rows = H[n.who].map((_, h) => {
    const p = blueprint(n, h);
    if (n.who === s) return p;
    const w = p.map((x, a) => x * bias(n.acts[a], prev)), t = w.reduce((a, x) => a + x, 0);
    return w.map(x => x / t);
  });
  const M = new Float32Array(H[0].length * nJ);
  for (let i = 0; i < H[0].length; i++) for (let j = 0; j < nJ; j++) {
    const r = rows[n.who === 0 ? i : j];
    let v = 0;
    for (let a = 0; a < kids.length; a++) v += r[a] * kids[a][i * nJ + j];
    M[i * nJ + j] = v;
  }
  memo.set(key, M);
  return M;
}
/** A public state: the last bid, whether 劈 was called on it (the bidder then answers), who moves. The round's future
 *  depends on nothing else, so continuation matrices under a Markov blueprint are shared by it. */
export const publicKey = n => { const t = n.hist.trim().split(" ").filter(Boolean), pi = t[t.length - 1] === "pi"; return `${pi ? t[t.length - 2] : t[t.length - 1] || ""}${pi ? "/pi" : ""}|${n.who}`; };

/** The exact values of the continuations (payoffMatrix): for continuation `c` at `n`, searcher `me`, ranges `r`, each seat's
 *  counterfactual value per hand. A value net can stand in (ld-value.mjs continuationNet). */
export function exactContinuations(H, blueprint, me, memos = Object.fromEntries(Object.keys(BIASES).map(b => [b, new Map()])), markov = blueprint.markov === true) {
  const choices = Object.keys(BIASES), nJ = H[1].length;
  return (n, c, r) => {
    const M = payoffMatrix(n, H, blueprint, me, BIASES[choices[c]], memos[choices[c]], markov);
    return [H[0].map((_, i) => H[1].reduce((acc, hj, j) => acc + hj.p * r[1][j] * M[i * nJ + j], 0)),
            H[1].map((_, j) => -H[0].reduce((acc, hi, i) => acc + hi.p * r[0][i] * M[i * nJ + j], 0))];
  };
}

export function modicum(H, blueprint, me, memos, values = exactContinuations(H, blueprint, me, memos ?? undefined)) {
  const opp = 1 - me, choices = Object.keys(BIASES), R = new Map(), S = new Map();
  return (n, reach, t, average) => {
    if (!R.has(n)) { R.set(n, H[opp].map(() => new Float64Array(choices.length))); S.set(n, H[opp].map(() => new Float64Array(choices.length))); }
    const Rn = R.get(n), Sn = S.get(n);
    const q = H[opp].map((_, j) => { const r = average ? Sn[j] : Rn[j], tot = r.reduce((a, x) => a + x, 0); return tot > 0 ? Array.from(r, x => x / tot) : choices.map(() => 1 / choices.length); });
    // per continuation: the opponent's values per hand against the searcher's range, and the searcher's against the
    // opponent's range thinned to the hands that pick that continuation (values are linear in the other seat's range)
    const vOpp = H[opp].map(() => []), vMe = H[me].map(() => 0);
    choices.forEach((_, c) => {
      const r = [null, null];
      r[me] = reach[me]; r[opp] = reach[opp].map((x, j) => x * q[j][c]);
      const v = values(n, c, r);                       // the opponent's values don't depend on its own range
      v[opp].forEach((x, j) => { vOpp[j][c] = x; });
      v[me].forEach((x, h) => { vMe[h] += x; });
    });
    const outOpp = H[opp].map((_, j) => vOpp[j].reduce((a, v, c) => a + q[j][c] * v, 0));
    if (t && !average) for (let j = 0; j < H[opp].length; j++) for (let c = 0; c < choices.length; c++) {
      Rn[j][c] = Math.max(0, Rn[j][c] + vOpp[j][c] - outOpp[j]);
      Sn[j][c] += t * reach[opp][j] * q[j][c];
    }
    const out = [null, null]; out[me] = vMe; out[opp] = outOpp;
    return out;
  };
}

/** The round's tree grown only where it is visited (Codex's sizes: 2×5 has 1.4e19 public nodes, so tree() can't build it).
 *  Same nodes as ld-small's tree(): acts, kids (a getter), hist, who, and leaves with bid, challenger, stake. */
export function lazyTree(a, b, starter) {
  const cap = a + b, seats = 2;
  const make = (hist, prev, who) => {
    const node = { hist, who }, bids = bidsAfter(prev, seats, OPTS, cap);
    node.acts = [...bids.map(bidKey), ...(prev ? ["kai", "pi"] : [])];
    let kids = null;
    Object.defineProperty(node, "kids", { get: () => (kids ||= [
      ...bids.map(bid => make(hist + bidKey(bid) + " ", { ...bid, s: who }, 1 - who)),
      ...(prev ? [{ leaf: true, bid: prev, challenger: who, stake: 1 },
        { hist: hist + "pi ", who: prev.s, afterPi: true, acts: ["take", "fanpi"],
          kids: [{ leaf: true, bid: prev, challenger: who, stake: 2 }, { leaf: true, bid: prev, challenger: who, stake: 4 }] }] : []),
    ]) });
    return node;
  };
  return { root: make("", null, starter), cap };
}
const bidKey = b => `${b.n}${b.z ? "z" : "w"}${b.f}`;

/** Action abstraction that needs no blueprint: below the first ply, each face's cheapest legal bid, plain and wild apart
 *  (at most 12), and the calls. Top-k from a blueprint is only as safe as the blueprint's ranking (30 Nov, 1v1 with 反劈:
 *  top 4 over a one-iteration policy net 0.28 against 0.029 at full width), and iteration 1 starts from uniform. */
export function cheapestActions() {
  return n => n.acts.map((a, i) => {
    if (CALL.has(a)) return true;
    const b = parseBid(a);
    return !n.acts.some(x => { const c = parseBid(x); return c && c.f === b.f && c.z === b.z && c.n < b.n; });
  });
}

/** Action abstraction from a blueprint: at a node, its `top` most likely bids (mean over the mover's hands) and both calls. */
export function topActions(H, blueprint, top) {
  const cache = new Map();
  return n => {
    let m = cache.get(n);
    if (!m) {
      const mean = n.acts.map((_, a) => H[n.who].reduce((s, _h, h) => s + blueprint(n, h)[a], 0));
      const order = n.acts.map((a, i) => i).filter(i => !CALL.has(n.acts[i])).sort((x, y) => mean[y] - mean[x]).slice(0, top);
      m = n.acts.map((a, i) => CALL.has(a) || order.includes(i));
      cache.set(n, m);
    }
    return m;
  };
}

export { hands, tree };


// Liar's Dice's small games, solved exactly (Fable 28 Nov 2026 23:05Z, gate 1): Codex's own rules (wild ones, plain bids, the
// chop 劈 at double stake with no chop back), two seats with `a` and `b` dice, bids capped at the dice on the table (a bid
// above them can only lose). One round, scored in stakes: the loser pays 1 (开) or 2 (劈) to the other.
//
// The whole game is walked as one public tree (the bids and calls said) with each seat's hidden cup as a range over its
// possible hands, so a pass of counterfactual regret minimisation (CFR+, regret matching with regrets floored at zero and
// a linearly weighted average) costs one walk of the tree, and so does an exact best response. Exploitability is what a
// perfect opponent wins against a strategy, the mean of the two seats' best responses, in stakes a round, averaged over
// who bids first: 0 is unbeatable.
//
// usage: node lab/liars/ld-small.mjs <a> <b> [iterations=2000] [--bot hard|medium|easy] [--samples 64] [--out file.json]
import fs from "node:fs";
import { bidsAfter, tableCount, DEFAULTS } from "./codex/boast-rules.js";
import { seeded, mix } from "../../seats.js";

export const OPTS = { ...DEFAULTS, pi: true, bao: false, san: false };

/** Every hand of `n` dice as a sorted multiset, with its chance. */
export function hands(n) {
  const out = new Map();
  const walk = (k, h) => {
    if (k === n) { const key = [...h].sort((x, y) => x - y).join(""); out.set(key, (out.get(key) || 0) + 6 ** -n); return; }
    for (let f = 1; f <= 6; f++) walk(k + 1, [...h, f]);
  };
  walk(0, []);
  return [...out].map(([key, p]) => ({ key, dice: [...key].map(Number), p }));
}

const bidKey = b => `${b.n}${b.z ? "z" : "w"}${b.f}`;

/** The public tree of one round, `starter` bidding first: each node's seat to move, its actions and children; a leaf's
 *  last bid, who called it and the stake. */
export function tree(a, b, starter) {
  const cap = a + b, seats = 2;
  let count = 0;
  const grow = (hist, prev, who) => {
    count++;
    const node = { hist, who, acts: [], kids: [] };
    for (const bid of bidsAfter(prev, seats, OPTS, cap)) {
      node.acts.push(bidKey(bid));
      node.kids.push(grow(hist + bidKey(bid) + " ", { ...bid, s: who }, 1 - who));
    }
    if (prev) {
      node.acts.push("kai");
      node.kids.push({ leaf: true, bid: prev, challenger: who, stake: 1 });
      // 劈 (open at double): the bidder then takes it (stake 2) or answers 反劈 (stake 4), Codex boast-rules (Fable 30 Nov 09:10Z)
      node.acts.push("pi");
      node.kids.push({ hist: hist + "pi ", who: prev.s, afterPi: true, acts: ["take", "fanpi"],
        kids: [{ leaf: true, bid: prev, challenger: who, stake: 2 }, { leaf: true, bid: prev, challenger: who, stake: 4 }] });
      count += 4;
    }
    return node;
  };
  const root = grow("", null, starter);
  return { root, count, cap };
}

/** Seat 0's payoff at a leaf for each pair of hands: the loser pays the stake. Leaves that differ only in their history
 *  share one table (2v1's tree has ~10⁶ nodes: a table each ran out of memory, 30 Nov). */
const leafTables = new WeakMap();
function leafValues(leaf, H) {
  if (!leafTables.has(H)) leafTables.set(H, new Map());
  const memo = leafTables.get(H), key = `${bidKey(leaf.bid)}|${leaf.bid.s}|${leaf.challenger}|${leaf.stake}`;
  if (memo.has(key)) return memo.get(key);
  const U = H[0].map(h0 => H[1].map(h1 => {
    const held = tableCount([h0.dice, h1.dice], leaf.bid, OPTS) >= leaf.bid.n;
    const loser = held ? leaf.challenger : leaf.bid.s;
    return loser === 0 ? -leaf.stake : leaf.stake;
  }));
  memo.set(key, U);
  return U;
}

/** A strategy as a table: for each node, each hand of the seat to move, the chance of each action. */
const uniform = node => node.acts.map(() => 1 / node.acts.length);

/** CFR+ on one tree: `step(t)` runs pass t; `avg(node, hand)` is the average strategy so far. */
export function solver(T, H) {
  const R = new Map(), S = new Map();
  const nodes = [];
  const index = node => { if (node.leaf) return; nodes.push(node); node.kids.forEach(index); };
  index(T.root);
  for (const n of nodes) {                                 // one flat array a node, hand-major: a typed array per hand ran out of memory at 2v1
    R.set(n, new Float64Array(H[n.who].length * n.acts.length));
    S.set(n, new Float64Array(H[n.who].length * n.acts.length));
  }
  const share = (row, n, h) => {
    const A = n.acts.length, r = row.subarray(h * A, h * A + A), tot = r.reduce((s, x) => s + x, 0);
    return tot > 0 ? Array.from(r, x => x / tot) : uniform(n);
  };
  const now = (n, h) => share(R.get(n), n, h);
  // the walk: reach[seat][hand] in, counterfactual values out (seat 0's for its hands, seat 1's for its hands)
  const walk = (n, reach, t) => {
    if (n.leaf) {
      const U = leafValues(n, H), v0 = H[0].map((_, i) => H[1].reduce((s, h1, j) => s + h1.p * reach[1][j] * U[i][j], 0));
      const v1 = H[1].map((_, j) => H[0].reduce((s, h0, i) => s - h0.p * reach[0][i] * U[i][j], 0));
      return [v0, v1];
    }
    const me = n.who, other = 1 - me, sig = H[me].map((_, h) => now(n, h));
    const vMe = H[me].map(() => 0), vOther = H[other].map(() => 0), kidMe = [];
    n.kids.forEach((k, ai) => {
      const r = [null, null];
      r[me] = reach[me].map((x, h) => x * sig[h][ai]);
      r[other] = reach[other];
      const v = walk(k, r, t);
      kidMe.push(v[me]);
      v[me].forEach((x, h) => { vMe[h] += sig[h][ai] * x; });
      v[other].forEach((x, h) => { vOther[h] += x; });
    });
    const Rn = R.get(n), Sn = S.get(n);
    const A = n.acts.length;
    for (let h = 0; h < H[me].length; h++) for (let ai = 0; ai < A; ai++) {
      Rn[h * A + ai] = Math.max(0, Rn[h * A + ai] + kidMe[ai][h] - vMe[h]);
      Sn[h * A + ai] += t * reach[me][h] * sig[h][ai];
    }
    const out = [null, null];
    out[me] = vMe; out[other] = vOther;
    return out;
  };
  const avg = (n, h) => share(S.get(n), n, h);
  return { step: t => walk(T.root, [H[0].map(() => 1), H[1].map(() => 1)], t), avg };
}

/** Seat `i`'s best-response value (in stakes, chance over both hands) against strategy `sig` (node, hand → probabilities) of
 *  the other seat. */
export function bestResponse(T, H, i, sig) {
  const o = 1 - i;
  const walk = (n, rO) => {
    if (n.leaf) {
      const U = leafValues(n, H), sign = i === 0 ? 1 : -1;
      return H[i].map((_, a) => H[o].reduce((s, ho, b) => s + ho.p * rO[b] * sign * (i === 0 ? U[a][b] : U[b][a]), 0));
    }
    if (n.who === i) {
      const kids = n.kids.map(k => walk(k, rO));
      return H[i].map((_, h) => Math.max(...kids.map(v => v[h])));
    }
    const ps = H[o].map((_, h) => (rO[h] > 0 ? sig(n, h) : null)), v = H[i].map(() => 0);
    n.kids.forEach((k, ai) => {
      const r = rO.map((x, h) => (x > 0 ? x * ps[h][ai] : 0));
      if (r.some(x => x > 0)) walk(k, r).forEach((x, h) => { v[h] += x; });
    });
    return v;
  };
  return walk(T.root, H[o].map(() => 1)).reduce((s, x, h) => s + H[i][h].p * x, 0);
}

/** Seat `i`'s local best response value (Lisý and Bowling 2017; Fable 2 Dec 02:20Z, gate 3) against `sig` (node, hand →
 *  probabilities, used for both seats' continuation): at each of its decisions seat `i` takes, for each hand, the action
 *  whose value is best if both seats then play `sig` (a one-step deviation, `sig` as the rollout), and plays on the same
 *  way at its later decisions. Every action is considered (full width). Never above the best response. `roll` (default
 *  `sig`) is the strategy both seats follow in the look-ahead: the blueprint, say, while `sig` is the engine actually played
 *  against (Fable 2 Dec 08:00Z: p4 rollouts choose the moves at 5x5, the score is against the real engine). */
export function localBestResponse(T, H, i, sig, roll = sig) {
  const o = 1 - i, sign = i === 0 ? 1 : -1;
  const leaf = (n, rO) => {
    const U = leafValues(n, H);
    return H[i].map((_, a) => H[o].reduce((s, ho, b) => s + ho.p * rO[b] * sign * (i === 0 ? U[a][b] : U[b][a]), 0));
  };
  const theirs = (n, rO, f, by = sig) => {               // the other seat moves by `by`; f values each child
    const ps = H[o].map((_, h) => (rO[h] > 0 ? by(n, h) : null)), v = H[i].map(() => 0);
    n.kids.forEach((k, ai) => {
      const r = rO.map((x, h) => (x > 0 ? x * ps[h][ai] : 0));
      if (r.some(x => x > 0)) f(k, r).forEach((x, h) => { v[h] += x; });
    });
    return v;
  };
  // values when both seats play sig from here: the one-step look-ahead's rollout
  const onSig = (n, rO) => {
    if (n.leaf) return leaf(n, rO);
    if (n.who !== i) return theirs(n, rO, onSig, roll);
    const kids = n.kids.map(k => onSig(k, rO));
    return H[i].map((_, h) => roll(n, h).reduce((s, p, ai) => s + p * kids[ai][h], 0));
  };
  const walk = (n, rO) => {
    if (n.leaf) return leaf(n, rO);
    if (n.who !== i) return theirs(n, rO, walk);
    const q = n.kids.map(k => onSig(k, rO)), pick = H[i].map((_, h) => q.reduce((b, v, ai) => (v[h] > q[b][h] ? ai : b), 0));
    const kids = n.kids.map((k, ai) => (pick.includes(ai) ? walk(k, rO) : null));
    return H[i].map((_, h) => kids[pick[h]][h]);
  };
  return walk(T.root, H[o].map(() => 1)).reduce((s, x, h) => s + H[i][h].p * x, 0);
}

/** Exploitability of a pair of strategies (one function serves both seats), averaged over who bids first. */
export function exploitability(trees, H, sig) {
  let e = 0;
  for (const T of trees) e += (bestResponse(T, H, 0, (n, h) => sig(T, n, h)) + bestResponse(T, H, 1, (n, h) => sig(T, n, h))) / 2;
  return e / trees.length;
}

/** Codex's bot as a strategy: at each decision it is asked `samples` times (memoised), and the answers' shares are its
 *  probabilities; a bid outside the tree (it can't happen under the cap) or a refused move counts as a call. */
export async function botStrategy(level, samples, a, b) {
  const { botMove } = await import("./ld-bot.js");
  const memo = new Map();
  return (T, n, h) => {
    const k = `${T.root.who}|${n.hist}|${n.who}|${h}`;
    if (memo.has(k)) return memo.get(k);
    const H = [hands(a), hands(b)], mine = H[n.who][h].dice;
    const bids = n.hist.trim().split(" ").filter(x => /^\d+[zw]\d$/.test(x)).map((x, i) => { const [, c, z, f] = /^(\d+)([zw])(\d)$/.exec(x); return { n: Number(c), z: z === "z", f: Number(f), s: (T.root.who + i) % 2 }; });
    const dice = [[], []];
    dice[n.who] = mine;
    dice[1 - n.who] = Array(n.who === 0 ? b : a).fill(2);     // never read: the bot sees only its own cup
    const state = { seats: 2, opts: OPTS, dice, bids, cups: [0, 0], step: n.afterPi ? "pi" : "bid", turn: n.who, round: 1, log: [], cap: a + b, ...(n.afterPi ? { pi: { by: 1 - n.who } } : {}) };
    const p = n.acts.map(() => 0), rng = seeded(mix(77, memo.size));
    for (let s = 0; s < samples; s++) {
      const m = botMove(state, n.who, { level, rng });
      const key = m.t === "bid" ? bidKey({ n: m.n, f: m.f, z: m.f === 1 || !!m.z }) : m.t;
      const ai = n.acts.indexOf(key);
      p[ai >= 0 ? ai : Math.max(0, n.acts.indexOf(n.afterPi ? "take" : "kai"))] += 1 / samples;
    }
    memo.set(k, p);
    return p;
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2), flag = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const [a, b] = args.slice(0, 2).map(Number), iters = Number(args[2] && !args[2].startsWith("--") ? args[2] : 2000);
  const H = [hands(a), hands(b)], trees = [tree(a, b, 0), tree(a, b, 1)];
  console.log(`ld-small: ${a} die(s) against ${b}, bids capped at ${a + b}; public tree ${trees.map(T => T.count).join(" + ")} nodes, hands ${H[0].length} x ${H[1].length}`);
  const t0 = Date.now(), solvers = trees.map(T => solver(T, H)), avgs = solvers.map(x => x.avg);
  const sig = (T, n, h) => avgs[trees.indexOf(T)](n, h);
  const checks = new Set([1, 10, 30, 100, 300, 1000, 3000, 10000, iters]), curve = [];
  for (let t = 1; t <= iters; t++) {
    solvers.forEach(x => x.step(t));
    if (checks.has(t)) {
      const e = exploitability(trees, H, sig);
      curve.push([t, e]);
      console.log(`  iteration ${t}: exploitability ${e.toFixed(5)} stakes a round (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    }
  }
  const value = [0, 1].map(k => bestResponse(trees[k], H, 0, (n, h) => sig(trees[k], n, h)));
  console.log(`  solved: seat 0's value bidding first ${value[0].toFixed(4)}, second ${(-bestResponse(trees[1], H, 1, (n, h) => sig(trees[1], n, h))).toFixed(4)}`);
  const level = flag("--bot", null);
  if (level) {
    const bot = await botStrategy(level, Number(flag("--samples", 64)), a, b);
    console.log(`  Codex's bot (${level}): exploitability ${exploitability(trees, H, bot).toFixed(4)} stakes a round`);
  }
  const out = flag("--out", null);
  if (out) {
    const table = {};
    for (const [k, T] of trees.entries()) {
      const each = n => { if (n.leaf) return; table[`${k}|${n.hist}`] = H[n.who].map((_, h) => avgs[k](n, h).map(x => +x.toFixed(5))); n.kids.forEach(each); };
      each(T.root);
    }
    fs.writeFileSync(out, JSON.stringify({ a, b, iterations: iters, curve, hands: H.map(x => x.map(h => h.key)), strategy: table }));
    console.log(`  written ${out}`);
  }
}

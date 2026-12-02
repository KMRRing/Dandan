// Hold'em gate 1's game (Fable 1 Dec 17:40Z): heads-up on holdem-rules.js terms with betting pre-flop and on the flop
// only; the turn and river are then dealt face up with no betting and the hands go to a showdown. 12-card deck (queens,
// kings, aces), stacks of 5 big blinds, raises on a grid of `points` sizes log-spaced from the least raise to all in (any
// whole chip is legal, as act() takes it). Solved exactly with range-vectorised CFR+.
// Seat 0 is the button: it posts the small blind and acts first pre-flop; seat 1, the big blind, acts first on the flop.
// Pre-flop vectors run over all 66 hands; each of the 220 flops leaves 36, and the flop street's nodes keep one regret and
// strategy-sum row per flop (float32). A pair of hands meets 56 flops, so a flop's values weigh 1/56; a flop showdown is
// the pair's mean result over the turn and river cards their four hole cards and the flop leave (10 runouts).
import { score } from "./offcrate/holdem-eval.js";
import { BLINDS } from "./offcrate/holdem-rules.js";
import { grid } from "./hd-river.mjs";

export const DECK = Array.from({ length: 12 }, (_, i) => 40 + i);
export const HANDS = [];
for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) HANDS.push([i, j]);            // cards as 0..11
const N = HANDS.length;
const pairsOf = cards => { const out = []; for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) out.push([cards[i], cards[j]]); return out; };
const handIndex = new Map(HANDS.map((h, i) => [h.join(","), i]));

/** The 220 flops: their cards, the hands they leave (indices into HANDS, and their cards as positions among the 9 unseen),
 *  and the showdown table: for live hands a, b that don't share a card, a's mean result over the 10 turn-river runouts. */
export function flops() {
  const out = [];
  for (let a = 0; a < 12; a++) for (let b = a + 1; b < 12; b++) for (let c = b + 1; c < 12; c++) {
    const board = [a, b, c], unseen = [...Array(12).keys()].filter(x => !board.includes(x));
    const live = pairsOf(unseen).map(h => handIndex.get(h.join(","))), H = live.length;
    const card = live.map(i => HANDS[i].map(x => unseen.indexOf(x)));
    const E = new Float64Array(H * H);
    for (let i = 0; i < H; i++) for (let j = 0; j < H; j++) {
      const hi = HANDS[live[i]], hj = HANDS[live[j]];
      if (hi.some(x => hj.includes(x))) continue;
      const rest = unseen.filter(x => !hi.includes(x) && !hj.includes(x));
      let s = 0, k = 0;
      for (const [t, r] of pairsOf(rest)) {
        const full = [...board, t, r].map(x => DECK[x]);
        s += Math.sign(score([...hi.map(x => DECK[x]), ...full]) - score([...hj.map(x => DECK[x]), ...full])); k++;
      }
      E[i * H + j] = s / k;
    }
    out.push({ board, live, H, card, unseen: unseen.length, E });
  }
  return out;
}

/** Σ over the other's hands that can meet mine (no shared card), into `v`: linear in hands with card removal. */
function foldSum(r, card, ncards, v) {
  const H = r.length, cs = new Float64Array(ncards);
  let T = 0;
  for (let b = 0; b < H; b++) { T += r[b]; cs[card[b][0]] += r[b]; cs[card[b][1]] += r[b]; }
  for (let a = 0; a < H; a++) v[a] = T - cs[card[a][0]] - cs[card[a][1]] + r[a];
}

/**
 * The game's tree. Acting nodes { p, street (0 pre-flop, 1 flop), acts, kids, depth }; terminals { kind: "fold", loser,
 * put } and { kind: "show", put }; a chance node { kind: "flop", put, kid } deals the flop to the flop street (or, when a
 * player is all in, straight to a showdown).
 */
export function gameTree({ stack = 5 * BLINDS.big, points = 16, sizes = (lo, hi) => grid(lo, hi, points) } = {}) {
  let count = 0, acting = [0, 0], deepest = [0, 0], widest = 0;
  const street = (s, base, start, depth, close) => {
    const node = (bets, bet, raise, acted, p, d) => {
      count++; acting[s]++; deepest[s] = Math.max(deepest[s], d);
      const o = 1 - p, toCall = bet - bets[p], maxTo = stack - base, put = [base + bets[0], base + bets[1]];
      const n = { p, street: s, depth: d, acts: [], kids: [] };
      if (toCall > 0) { n.acts.push("fold"); n.kids.push({ kind: "fold", loser: p, put }); count++; }
      const nb = bets.slice(); nb[p] = Math.min(bet, maxTo);
      if (toCall > 0 || acted[o]) { n.acts.push(toCall ? "call" : "check"); n.kids.push(close(base + nb[0])); }
      else { const a = acted.slice(); a[p] = true; n.acts.push("check"); n.kids.push(node(nb, bet, raise, a, o, d + 1)); }
      if (maxTo > bet && bets[o] < maxTo) {
        for (const to of sizes(Math.min(maxTo, bet + raise), maxTo)) {
          const b = bets.slice(); b[p] = to; const a = [false, false]; a[p] = true;
          n.acts.push(to); n.kids.push(node(b, to, Math.max(raise, to - bet), a, o, d + 1));
        }
      }
      widest = Math.max(widest, n.acts.length);
      return n;
    };
    return node(start.bets, start.bet, start.raise, start.acted, start.p, depth);
  };
  const flopStreet = each => (each >= stack
    ? { kind: "show", put: [each, each] }
    : street(1, each, { bets: [0, 0], bet: 0, raise: BLINDS.big, acted: [false, false], p: 1 }, 0, end => { count++; return { kind: "show", put: [end, end] }; }));
  const root = street(0, 0, { bets: [BLINDS.small, BLINDS.big], bet: BLINDS.big, raise: BLINDS.big, acted: [false, false], p: 0 }, 0,
    each => { count++; return { kind: "flop", put: [each, each], kid: flopStreet(each) }; });
  return { root, count, acting, deepest, widest, stack };
}

/** CFR+ on the game, best responses and exploitability. `F` is flops(). */
export function makeSolver(tree, F) {
  const NF = F.length, HF = F[0].H, maxA = tree.widest;
  const scratchOf = (rows, deep) => Array.from({ length: deep + 1 }, () => ({
    s: new Float64Array(maxA * rows), reach: Array.from({ length: maxA }, () => new Float64Array(rows)), vals: Array.from({ length: maxA }, () => new Float64Array(rows)),
  }));
  const pre = scratchOf(N, tree.deepest[0]), post = scratchOf(HF, tree.deepest[1]);
  const preCard = HANDS, init = n => {
    if (n.kind === "flop") return n.kid.acts && init(n.kid);
    if (!n.acts) return;
    const rows = n.street ? NF * n.acts.length * HF : n.acts.length * N;
    n.reg = new Float32Array(rows); n.sum = new Float32Array(rows);
    n.kids.forEach(init);
  };
  init(tree.root);

  const strategy = (from, off, A, H, s) => {
    for (let h = 0; h < H; h++) {
      let t = 0;
      for (let a = 0; a < A; a++) t += from[off + a * H + h];
      for (let a = 0; a < A; a++) s[a * H + h] = t > 0 ? from[off + a * H + h] / t : 1 / A;
    }
    return s;
  };
  // terminals: values for `me` against the other's reach `r`; on the flop `f` is the flop's tables
  const terminal = (t, me, r, out, f) => {
    if (t.kind === "fold") {
      if (f) foldSum(r, f.card, f.unseen, out); else foldSum(r, preCard, 12, out);
      const amt = (t.loser === me ? -1 : 1) * t.put[t.loser];
      for (let a = 0; a < out.length; a++) out[a] *= amt;
      return;
    }
    // a showdown: on the flop the pair's mean over turn and river; an all-in before the flop is dealt via the chance node
    const H = f.H, E = f.E, amt = t.put[1 - me];
    for (let a = 0; a < H; a++) { let s = 0; for (let b = 0; b < H; b++) s += E[a * H + b] * r[b]; out[a] = s * amt; }
  };

  /** One CFR+ pass for traverser `me`: counterfactual values into `out`; on the flop street `fi` names the flop. */
  const cfr = (n, me, r0, r1, w, out, fi) => {
    if (n.kind === "flop") return deal(n, me, r0, r1, w, out, (k, a, b, c, o, f, i) => cfr(k, me, a, b, c, o, i));
    if (!n.acts) return terminal(n, me, me ? r0 : r1, out, fi === undefined ? null : F[fi]);
    const flop = n.street === 1, H = flop ? HF : N, A = n.acts.length, sc = (flop ? post : pre)[n.depth], off = flop ? fi * A * H : 0;
    const s = strategy(n.reg, off, A, H, sc.s), actor = n.p ? r1 : r0;
    for (let a = 0; a < A; a++) {
      const r = sc.reach[a];
      for (let h = 0; h < H; h++) r[h] = actor[h] * s[a * H + h];
      if (n.p === 0) cfr(n.kids[a], me, r, r1, w, sc.vals[a], fi); else cfr(n.kids[a], me, r0, r, w, sc.vals[a], fi);
    }
    out.fill(0);
    if (n.p !== me) { for (let a = 0; a < A; a++) for (let h = 0; h < H; h++) out[h] += sc.vals[a][h]; return; }
    for (let a = 0; a < A; a++) for (let h = 0; h < H; h++) out[h] += s[a * H + h] * sc.vals[a][h];
    const mine = me ? r1 : r0;
    for (let a = 0; a < A; a++) for (let h = 0; h < H; h++) {
      const i = off + a * H + h;
      n.reg[i] = Math.max(0, n.reg[i] + sc.vals[a][h] - out[h]);
      n.sum[i] += w * mine[h] * s[a * H + h];
    }
  };
  // the chance node: each flop gets the two reaches cut to its hands; values come back weighed 1/56 (a pair's flops)
  const deal = (n, me, r0, r1, w, out, go) => {
    out.fill(0);
    const a0 = new Float64Array(HF), a1 = new Float64Array(HF), v = new Float64Array(HF);
    for (let i = 0; i < NF; i++) {
      const f = F[i];
      for (let k = 0; k < HF; k++) { a0[k] = r0[f.live[k]]; a1[k] = r1[f.live[k]]; }
      if (n.kid.kind === "show") terminal(n.kid, me, me ? a0 : a1, v, f); else go(n.kid, a0, a1, w, v, f, i);
      for (let k = 0; k < HF; k++) out[f.live[k]] += v[k] / 56;
    }
  };

  /** Best-response values for `me` against the other's average strategy, into `out`. */
  const best = (n, me, r, out, fi) => {
    if (n.kind === "flop") {
      out.fill(0);
      const a = new Float64Array(HF), v = new Float64Array(HF);
      for (let i = 0; i < NF; i++) {
        const f = F[i];
        for (let k = 0; k < HF; k++) a[k] = r[f.live[k]];
        if (n.kid.kind === "show") terminal(n.kid, me, a, v, f); else best(n.kid, me, a, v, i);
        for (let k = 0; k < HF; k++) out[f.live[k]] += v[k] / 56;
      }
      return;
    }
    if (!n.acts) return terminal(n, me, r, out, fi === undefined ? null : F[fi]);
    const flop = n.street === 1, H = flop ? HF : N, A = n.acts.length, sc = (flop ? post : pre)[n.depth], off = flop ? fi * A * H : 0;
    if (n.p === me) {
      out.fill(-Infinity);
      for (let a = 0; a < A; a++) { best(n.kids[a], me, r, sc.vals[a], fi); for (let h = 0; h < H; h++) if (sc.vals[a][h] > out[h]) out[h] = sc.vals[a][h]; }
      return;
    }
    const s = strategy(n.sum, off, A, H, sc.s);
    for (let a = 0; a < A; a++) { const ra = sc.reach[a]; for (let h = 0; h < H; h++) ra[h] = r[h] * s[a * H + h]; }
    out.fill(0);
    for (let a = 0; a < A; a++) { best(n.kids[a], me, sc.reach[a], sc.vals[a], fi); for (let h = 0; h < H; h++) out[h] += sc.vals[a][h]; }
  };

  const ones = new Float64Array(N).fill(1), pairs = N * 45;              // 45 hands meet each hand
  return {
    run(from, to) { const out = new Float64Array(N); for (let t = from; t <= to; t++) for (const me of [0, 1]) cfr(tree.root, me, ones, ones, t, out); },
    /** Each seat's best-response gain in chips a hand, and their mean: the exploitability. */
    exploit() {
      const br = [0, 1].map(me => { const v = new Float64Array(N); best(tree.root, me, ones, v); return v.reduce((x, y) => x + y, 0) / pairs; });
      return { br, exploitability: (br[0] + br[1]) / 2 };
    },
    converge(bar, { step = 25, max = 5000, log = null } = {}) {
      let t = 0, e;
      do { const t0 = Date.now(); this.run(t + 1, t + step); t += step; e = this.exploit(); log?.(t, e, Date.now() - t0); } while (e.exploitability >= bar && t < max);
      return { iters: t, ...e };
    },
  };
}

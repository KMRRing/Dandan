// One heads-up river on holdem-rules.js terms, solved exactly with range-vectorised CFR+ (Fable 1 Dec 17:40Z: the grid test).
// The 12-card deck (queens, kings, aces); any whole-chip raise from the least raise to all in is legal, as act() takes it,
// so the solver's raises are a grid of `points` sizes log-spaced over that interval, all in always among them.
// Chips throughout; a player's value is chips won from the other over the whole hand (the pot's contributions included).
// Player 0 acts first: on the river heads-up that's the big blind.
// Only the 21 hands the board leaves are carried (7 cards unseen), and a node keeps only its regrets and strategy sums
// (float32); reach and value rows are scratch by depth, since a node needs its children's rows only while it's visited.
import { score } from "./offcrate/holdem-eval.js";
import { BLINDS } from "./offcrate/holdem-rules.js";

export const DECK = Array.from({ length: 12 }, (_, i) => 40 + i);
export const HANDS = [];
for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) HANDS.push([DECK[i], DECK[j]]);

/** Raise-to sizes for an interval: `points` log-spaced whole-chip sizes from minTo to maxTo, both ends kept. */
export function grid(minTo, maxTo, points) {
  if (minTo >= maxTo) return [maxTo];
  const out = new Set([minTo, maxTo]);
  for (let k = 1; k < points - 1; k++) out.add(Math.round(minTo * (maxTo / minTo) ** (k / (points - 1))));
  return [...out].sort((a, b) => a - b);
}

/**
 * The betting tree of one river: acting nodes { p, acts, kids, put, depth, state } and terminals { kind: "fold"|"show",
 * loser, put }. `sizes(minTo, maxTo, k)` gives the raise-tos offered at a node, k the raises already made this street; `put` is each player's chips in, the pot's
 * half included. `start` is the betting state to grow from (the river's opening by default): { bets, bet, raise, acted, p }.
 */
export const OPENING = { bets: [0, 0], bet: 0, raise: BLINDS.big, acted: [false, false], p: 0 };
export function riverTree({ pot, behind, sizes, start = OPENING, depth = 0 }) {
  const base = pot / 2;
  let count = 0, acting = 0, deepest = 0, widest = 0;
  const node = (bets, bet, raise, acted, p, depth, k = 0) => {
    count++; acting++; deepest = Math.max(deepest, depth);
    const o = 1 - p, toCall = bet - bets[p];
    const n = { p, depth, acts: [], kids: [], put: [base + bets[0], base + bets[1]], state: { bets, bet, raise, acted, p } };
    if (toCall > 0) { n.acts.push("fold"); n.kids.push({ kind: "fold", loser: p, put: n.put }); count++; }
    const nb = bets.slice(); nb[p] = Math.min(bet, behind);
    if (toCall > 0 || acted[o]) {
      n.acts.push(toCall ? "call" : "check");
      n.kids.push({ kind: "show", put: [base + nb[0], base + nb[1]] }); count++;
    } else {
      const a = acted.slice(); a[p] = true;
      n.acts.push("check"); n.kids.push(node(nb, bet, raise, a, o, depth + 1, k));
    }
    if (behind > bet && bets[o] < behind) {
      for (const to of sizes(Math.min(behind, bet + raise), behind, k)) {
        const b = bets.slice(); b[p] = to; const a = [false, false]; a[p] = true;
        n.acts.push(to); n.kids.push(node(b, to, Math.max(raise, to - bet), a, o, depth + 1, k + 1));
      }
    }
    widest = Math.max(widest, n.acts.length);
    return n;
  };
  const root = node(start.bets, start.bet, start.raise, start.acted, start.p, depth);
  return { root, count, acting, deepest, widest };
}

/**
 * Everything one board fixes: the hands it leaves (indices into HANDS, and their cards as 0..6 among the unseen), their
 * showdown groups weakest first, and the pairs that can meet. All vectors in a solve run over these hands only.
 */
export function boardTables(board, deck = DECK) {
  const hands = deck === DECK ? HANDS : deck.flatMap((c, i) => deck.slice(i + 1).map(d => [c, d]));
  const on = new Set(board), unseen = deck.filter(c => !on.has(c));
  const live = hands.map((h, i) => i).filter(i => !on.has(hands[i][0]) && !on.has(hands[i][1]));
  const H = live.length, card = live.map(i => hands[i].map(c => unseen.indexOf(c)));
  const sc = live.map(i => score([...hands[i], ...board]));
  const order = [...Array(H).keys()].sort((a, b) => sc[a] - sc[b]), groups = [];
  for (const i of order) (groups.length && sc[groups[groups.length - 1][0]] === sc[i] ? groups[groups.length - 1].push(i) : groups.push([i]));
  const meets = (a, b) => !card[a].some(c => card[b].includes(c));
  return { board, hands, live, H, card, unseen: unseen.length, groups, meets };
}

/**
 * Σ over the other's hands that can meet mine, into `v` over my hands: everything (fold) or wins minus losses (showdown).
 * Linear in hands: totals less the two cards each hand blocks, a hand added back once since both its cards took it out.
 */
export function meet(kind, r, tab, v) {
  const { H, card, groups } = tab, cs = new Float64Array(tab.unseen);
  if (kind === "fold") {
    let T = 0;
    for (let b = 0; b < H; b++) { T += r[b]; cs[card[b][0]] += r[b]; cs[card[b][1]] += r[b]; }
    for (let a = 0; a < H; a++) v[a] = T - cs[card[a][0]] - cs[card[a][1]] + r[a];
    return v;
  }
  // wins: hands strictly weaker; losses: strictly stronger (a group is added only after it's read)
  let below = 0;
  for (const g of groups) {
    for (const a of g) v[a] = below - cs[card[a][0]] - cs[card[a][1]];
    for (const b of g) { below += r[b]; cs[card[b][0]] += r[b]; cs[card[b][1]] += r[b]; }
  }
  cs.fill(0);
  let above = 0;
  for (let k = groups.length - 1; k >= 0; k--) {
    for (const a of groups[k]) v[a] -= above - cs[card[a][0]] - cs[card[a][1]];
    for (const b of groups[k]) { above += r[b]; cs[card[b][0]] += r[b]; cs[card[b][1]] += r[b]; }
  }
  return v;
}

/** The state a raise to `to` leaves from a node's state. */
export function raised(state, to) {
  const { bets, bet, raise, p } = state, b = bets.slice(); b[p] = to;
  const acted = [false, false]; acted[p] = true;
  return { bets: b, bet: to, raise: Math.max(raise, to - bet), acted, p: 1 - p };
}

/** A solver over one tree and board (`floor`: see strategy): CFR+ passes (or DCFR, Brown and Sandholm 2019: positive regrets discounted by
 *  t^1.5/(t^1.5+1), negative halved, the average by (t/(t+1))^2; Fable 2 Dec 16:05Z, to cut passes), the average strategy,
 *  best responses. Scratch rows are kept by depth. */
export function makeSolver(tree, tab, { scheme = "cfr+", floor = 0 } = {}) {
  const { H } = tab, maxA = tree.widest, dcfr = scheme === "dcfr";
  const scratch = Array.from({ length: tree.deepest + 1 }, () => ({
    s: new Float64Array(maxA * H),
    reach: Array.from({ length: maxA }, () => new Float64Array(H)),
    vals: Array.from({ length: maxA }, () => new Float64Array(H)),
  }));
  const init = n => {
    if (!n.acts) return;
    n.reg = new Float32Array(n.acts.length * H); n.sum = new Float32Array(n.acts.length * H);
    n.kids.forEach(init);
  };
  init(tree.root);

  const terminal = (t, me, r, out) => {
    // a re-solving gadget's way out: its player takes the values it had (already counterfactual); the other side gets 0
    if (t.kind === "value") { if (me === t.who) out.set(t.v); else out.fill(0); return; }
    // a depth-limited street's cut (hd-turn-solve.mjs): a value net's per-hand values for the other's range normalised,
    // a fraction of the pot, kept in t.v; counterfactual values are linear in the other's range, so scale by its mass
    if (t.kind === "net") { let m = 0; for (let h = 0; h < H; h++) m += r[h]; const k = 2 * t.put[0] * m, v = t.v[me]; for (let h = 0; h < H; h++) out[h] = v[h] * k; return; }
    meet(t.kind, r, tab, out);
    // whoever folds loses what they put in; at a showdown the pot is level, so the stake is either side's share
    const amt = t.kind === "fold" ? (t.loser === me ? -1 : 1) * t.put[t.loser] : t.put[1 - me];
    for (let a = 0; a < H; a++) out[a] *= amt;
  };
  /** Regret matching on `from` (n.reg) or the average (n.sum), into `s`. */
  const strategy = (n, from, s) => {
    const A = n.acts.length;
    for (let h = 0; h < H; h++) {
      let t = 0;
      // DCFR's regrets can be negative. `floor` (chips; 0 by default, as all data so far was made) counts a regret at or under
      // it as none: an action whose regret is rounding noise (~1e-19 where two values cancel) then can't take a hand's whole
      // strategy on the noise's sign, which is what makes two correct solvers part ways (Exec, 7 Dec 2026, the GPU port)
      for (let a = 0; a < A; a++) t += from[a * H + h] > floor ? from[a * H + h] : 0;
      for (let a = 0; a < A; a++) s[a * H + h] = t > 0 ? (from[a * H + h] > floor ? from[a * H + h] : 0) / t : 1 / A;
    }
    return s;
  };

  /** One CFR+ pass for traverser `me`: its counterfactual values into `out`; r0, r1 are the reaches. */
  const cfr = (n, me, r0, r1, w, out) => {
    if (!n.acts) return terminal(n, me, me ? r0 : r1, out);
    const A = n.acts.length, sc = scratch[n.depth], s = strategy(n, n.reg, sc.s), actor = n.p ? r1 : r0;
    for (let a = 0; a < A; a++) {
      const r = sc.reach[a];
      for (let h = 0; h < H; h++) r[h] = actor[h] * s[a * H + h];
      if (n.p === 0) cfr(n.kids[a], me, r, r1, w, sc.vals[a]); else cfr(n.kids[a], me, r0, r, w, sc.vals[a]);
    }
    out.fill(0);
    if (n.p !== me) { for (let a = 0; a < A; a++) for (let h = 0; h < H; h++) out[h] += sc.vals[a][h]; return; }
    for (let a = 0; a < A; a++) for (let h = 0; h < H; h++) out[h] += s[a * H + h] * sc.vals[a][h];
    const mine = me ? r1 : r0;
    if (dcfr) {
      const up = w ** 1.5 / (w ** 1.5 + 1), avg = (w / (w + 1)) ** 2;
      for (let a = 0; a < A; a++) for (let h = 0; h < H; h++) {
        const i = a * H + h, r = n.reg[i];
        n.reg[i] = r * (r > 0 ? up : 0.5) + sc.vals[a][h] - out[h];
        n.sum[i] = n.sum[i] * avg + mine[h] * s[i];
      }
      return;
    }
    for (let a = 0; a < A; a++) for (let h = 0; h < H; h++) {
      const i = a * H + h;
      n.reg[i] = Math.max(0, n.reg[i] + sc.vals[a][h] - out[h]);
      n.sum[i] += w * mine[h] * s[i];
    }
  };

  /** Best-response values for `me` against the other's average strategy, into `out` over my hands. */
  const bestResponse = (n, me, r, out) => {
    if (!n.acts) return terminal(n, me, r, out);
    const A = n.acts.length, sc = scratch[n.depth];
    if (n.p === me) {
      out.fill(-Infinity);
      for (let a = 0; a < A; a++) {
        bestResponse(n.kids[a], me, r, sc.vals[a]);
        for (let h = 0; h < H; h++) if (sc.vals[a][h] > out[h]) out[h] = sc.vals[a][h];
      }
      return;
    }
    const s = strategy(n, n.sum, sc.s);
    out.fill(0);
    for (let a = 0; a < A; a++) {
      const ra = sc.reach[a];
      for (let h = 0; h < H; h++) ra[h] = r[h] * s[a * H + h];
    }
    for (let a = 0; a < A; a++) {
      bestResponse(n.kids[a], me, sc.reach[a], sc.vals[a]);
      for (let h = 0; h < H; h++) out[h] += sc.vals[a][h];
    }
  };

  /** Values for `me` at `n` with both sides on their average strategies, against the other's reach `r`, into `out`. */
  const values = (n, me, r, out) => {
    if (!n.acts) return terminal(n, me, r, out);
    const A = n.acts.length, sc = scratch[n.depth], s = strategy(n, n.sum, sc.s);
    out.fill(0);
    for (let a = 0; a < A; a++) {
      const ra = sc.reach[a];
      if (n.p === me) ra.set(r); else for (let h = 0; h < H; h++) ra[h] = r[h] * s[a * H + h];
    }
    for (let a = 0; a < A; a++) {
      values(n.kids[a], me, sc.reach[a], sc.vals[a]);
      for (let h = 0; h < H; h++) out[h] += (n.p === me ? s[a * H + h] : 1) * sc.vals[a][h];
    }
  };

  /** Expected value of a vector of hand values under a reach, per pair of hands that can meet. */
  const weigh = (v, mine, theirs) => {
    let num = 0, den = 0;
    for (let a = 0; a < H; a++) {
      num += mine[a] * v[a];
      for (let b = 0; b < H; b++) if (tab.meets(a, b)) den += mine[a] * theirs[b];
    }
    return num / den;
  };

  return {
    /** Run CFR+ passes t = from..to (linear averaging, as CFR+ does). */
    run(rs, from, to) {
      const out = new Float64Array(H);
      for (let t = from; t <= to; t++) for (const me of [0, 1]) cfr(tree.root, me, rs[0], rs[1], t, out);   // t is DCFR's clock too
    },
    /** Each player's best-response gain (chips a hand) and their mean, the exploitability. */
    exploit(rs) {
      const br = [0, 1].map(me => { const v = new Float64Array(H); bestResponse(tree.root, me, rs[1 - me], v); return weigh(v, rs[me], rs[1 - me]); });
      return { br, exploitability: (br[0] + br[1]) / 2 };
    },
    average: n => strategy(n, n.sum, new Float64Array(n.acts.length * H)),
    /** Both seats' reaches at every leaf of `kind`, on the current strategies (regrets) or the average: visit(t, r0, r1). */
    reaches(rs, { average = false, kind = "net" } = {}, visit) {
      const walk = (n, r0, r1) => {
        if (!n.acts) { if (n.kind === kind) visit(n, r0, r1); return; }
        const A = n.acts.length, st = strategy(n, average ? n.sum : n.reg, new Float64Array(A * H));
        for (let a = 0; a < A; a++) {
          const r = Float64Array.from(n.p ? r1 : r0, (x, h) => x * st[a * H + h]);
          n.p ? walk(n.kids[a], r0, r) : walk(n.kids[a], r, r1);
        }
      };
      walk(tree.root, rs[0], rs[1]);
    },
    /** A terminal's values for `me` against reach `r`, into `out` (for walks outside the solver, e.g. hd-river-br.mjs). */
    leaf: (t, me, r, out) => terminal(t, me, r, out),
    /** Best-response values for `me` at the tree's root against the other's reach `r`, into `out`. */
    bestResponseInto: (me, r, out, from = tree.root) => bestResponse(from, me, r, out),
    /** Values for `me` at node `n` under both average strategies, against reach `r`, into `out`. */
    valuesAt: (n, me, r, out) => values(n, me, r, out),
    weigh,
    /** Run until exploitability is under `bar` chips (Fable 1 Dec 19:45Z: 0.005 bb), checking every `step`; returns the count. */
    converge(rs, bar, { step = 50, max = 20000 } = {}) {
      let t = 0, e;
      do { this.run(rs, t + 1, t + step); t += step; e = this.exploit(rs); } while (e.exploitability >= bar && t < max);
      return { iters: t, ...e };
    },
  };
}

/**
 * Solve a river: { board, pot, behind, ranges: [r0, r1] over HANDS, points, iters }. Returns the tree, its size, the
 * solver, the live-hand ranges and the exploitability (chips a hand).
 */
export function solveRiver({ board, pot, behind, ranges, points, iters = 1000, sizes }) {
  const tab = boardTables(board);
  const rs = ranges.map(r => Float64Array.from(tab.live, i => r[i]));
  const tree = riverTree({ pot, behind, sizes: sizes ?? ((lo, hi) => grid(lo, hi, points)) });
  const solver = makeSolver(tree, tab);
  solver.run(rs, 1, iters);
  return { tree, tab, solver, ranges: rs, nodes: tree.count, ...solver.exploit(rs) };
}

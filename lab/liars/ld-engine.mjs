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
import { tableCount } from "./codex/boast-rules.js";

/** The dice showing a bid's face on the table, Codex's count. */
export const count = (cups, bid) => tableCount(cups, bid, OPTS);

const uniform = n => n.acts.map(() => 1 / n.acts.length);

/** Seat 0's payoff at a true leaf for each pair of hands (cached on the leaf). */
export function leafU(leaf, H) {
  if (!leaf.U) leaf.U = H[0].map(h0 => H[1].map(h1 => {
    const held = count([h0.dice, h1.dice], leaf.bid) >= leaf.bid.n, loser = held ? leaf.challenger : leaf.bid.s;
    return loser === 0 ? -leaf.stake : leaf.stake;
  }));
  return leaf.U;
}

/** Counterfactual values at a true leaf: each seat's per hand, weighted by the chance and reach of the other's hands. */
function leafCfv(leaf, H, reach) {
  const U = leafU(leaf, H);
  return [H[0].map((_, i) => H[1].reduce((s, h1, j) => s + h1.p * reach[1][j] * U[i][j], 0)),
          H[1].map((_, j) => H[0].reduce((s, h0, i) => s - h0.p * reach[0][i] * U[i][j], 0))];
}

/** CFR+ on the subgame at `root` from `ranges` (reach per hand, each seat), cut at `depth` plies; at a cut node `frontier(node,
 *  reach)` gives the two seats' counterfactual values. Returns the average strategy at the root, per hand of the seat to
 *  move, and the root's counterfactual values under it (for training a value net); `keep` (a Map) gets every node's.
 *  The average, not a random iteration's strategy (ReBeL's choice): drawn afresh at each decision, independent iterations
 *  are out of step with each other and a best response took 1.3 stakes a round off the result (29 Nov, 1v1). */
export function solveSubgame(root, H, ranges, { iters = 100, depth = Infinity, frontier = null, keep = null, protect = null }) {
  const R = new Map(), S = new Map();
  const tables = n => {
    if (!R.has(n)) { R.set(n, H[n.who].map(() => new Float64Array(n.acts.length))); S.set(n, H[n.who].map(() => new Float64Array(n.acts.length))); }
    return [R.get(n), S.get(n)];
  };
  const now = (n, h) => { const r = tables(n)[0][h], t = r.reduce((s, x) => s + x, 0); return t > 0 ? Array.from(r, x => x / t) : uniform(n); };
  const avg = (n, h) => { const s = tables(n)[1][h], t = s.reduce((a, x) => a + x, 0); return t > 0 ? Array.from(s, x => x / t) : uniform(n); };
  const walk = (n, reach, d, t, pick) => {
    if (n.leaf) return leafCfv(n, H, reach);
    if (d >= depth) return frontier(n, reach);
    const me = n.who, other = 1 - me, sig = H[me].map((_, h) => pick(n, h));
    const vMe = H[me].map(() => 0), vOther = H[other].map(() => 0), kids = [];
    n.kids.forEach((k, ai) => {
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
        Rn[h][ai] = Math.max(0, Rn[h][ai] + kids[ai][h] - vMe[h]);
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
  for (let t = 1; t <= iters; t++) {
    if (!G) { walk(root, ranges, 0, t, now); continue; }
    const f = enter(), r = [null, null];
    r[me] = ranges[me]; r[opp] = ranges[opp].map((x, j) => x * f[j]);
    const v = walk(root, r, 0, t, now)[opp];   // the opponent's values per hand if it enters
    for (let j = 0; j < f.length; j++) {
      const mean = f[j] * v[j] + (1 - f[j]) * protect[j];
      G[j][0] = Math.max(0, G[j][0] + v[j] - mean); G[j][1] = Math.max(0, G[j][1] + protect[j] - mean);
    }
  }
  if (keep) for (const n of R.keys()) keep.set(n, H[n.who].map((_, h) => avg(n, h)));
  // the mover's counterfactual values at each child under the average, against the opponent's true range (the gadget's
  // entering chance is a device of the re-solve, not a move of the opponent's): what the next re-solve protects
  const strategy = H[me].map((_, h) => avg(root, h));
  const next = root.kids.map(k => walk(k, ranges, 1, 0, avg)[me]);
  return { strategy, values: walk(root, ranges, 0, 0, avg), next };
}

/** The engine's strategy over a whole round, as ld-small's exploitability() takes it: at every public node the search's
 *  root strategy, from the Bayes ranges its own earlier choices imply; each re-solve after the first
 *  protects the opponent's values that the previous one (the opponent's own, a move earlier) left at this node. Ranges stay
 *  unnormalised (products of the engine's own chances), so they and the protected values keep one scale. */
export function continualStrategy(T, H, iters, { depth = Infinity, frontier = null, visit = null } = {}) {
  const table = new Map();
  const walk = (n, ranges, protect) => {
    if (n.leaf) return;
    visit?.(n, ranges);
    const { strategy: sig, next } = solveSubgame(n, H, ranges, { iters, protect, depth, frontier });
    table.set(n, sig);
    n.kids.forEach((k, a) => {
      const r = [ranges[0], ranges[1]];
      r[n.who] = ranges[n.who].map((x, h) => x * sig[h][a]);
      if (r[n.who].some(x => x > 1e-15)) walk(k, r, next[a]);
    });
  };
  walk(T.root, [H[0].map(() => 1), H[1].map(() => 1)], null);
  return (n, h) => table.get(n)?.[h] || uniform(n);
}

export { hands, tree };


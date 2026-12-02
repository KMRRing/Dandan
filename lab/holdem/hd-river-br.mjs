// What a raise grid costs on a river (Fable 1 Dec 17:40Z, 19:45Z): a best response that may also raise to sizes off the
// grid, each answered as the engine will answer it, by re-solving the rest of the river at its true size, safely: the
// re-solve is DeepStack's gadget, where each of the bettor's hands may instead take the value it had at the node under
// the solved strategies, so an off-grid size can't buy what the grid didn't give. (Exec 2 Dec: a re-solve that took the
// bettor's whole range as it reached the node read grid 16 at 0.60 bb, above grid 4's 0.46; a best responder bets
// off-grid with its strong hands only and is paid as if it held everything. That measured the re-solve, not the grid.)
// Off-grid sizes go at the best responder's first `deviate` raises on a line (1 by default: 990 re-solves at grid 16,
// 3,832 at 32; at 2 it is 12,392 and 108,856), `perGap` log-spaced sizes inside each gap
// between neighbouring grid sizes, where translation error peaks; deeper raises and the re-solved rest stay on the grid.
// So the any-size number is a lower bound on what any whole-chip size could take, and the gap to the on-grid number is
// the grid's cost.
import { riverTree, makeSolver, raised } from "./hd-river.mjs";

/** Off-grid raise-tos inside each gap of `onGrid` (sorted), `perGap` of them, log-spaced, whole chips, none on the grid. */
export function offGrid(onGrid, perGap) {
  const out = [];
  for (let k = 0; k + 1 < onGrid.length; k++) {
    const lo = onGrid[k], hi = onGrid[k + 1];
    for (let j = 1; j <= perGap; j++) {
      const to = Math.round(lo * (hi / lo) ** (j / (perGap + 1)));
      if (to > lo && to < hi && !out.includes(to)) out.push(to);
    }
  }
  return out;
}

/**
 * Exploitability of a solved river with off-grid raises allowed: { br: [chips, chips], exploitability, resolves }.
 * `solved` is solveRiver's result; `spec` its { pot, behind, sizes }; the bar is the re-solves' convergence target (chips).
 */
export function anySize(solved, spec, { deviate = 1, perGap = 3, iters = 300 } = {}) {
  const { tab, solver, ranges } = solved, H = tab.H, ones = new Float64Array(H).fill(1);
  let resolves = 0;
  // `belief` is the responder's range as the solver sees it (its own strategy's reach), kept for the re-solves
  const walk = (n, me, opp, belief, raisesLeft) => {
    const out = new Float64Array(H);
    if (!n.acts) { solver.leaf(n, me, opp, out); return out; }
    const A = n.acts.length, s = solver.average(n);
    if (n.p !== me) {
      for (let a = 0; a < A; a++) {
        const ra = opp.map((x, h) => x * s[a * H + h]);
        const v = walk(n.kids[a], me, ra, belief, raisesLeft);
        for (let h = 0; h < H; h++) out[h] += v[h];
      }
      return out;
    }
    out.fill(-Infinity);
    const grid = [];
    for (let a = 0; a < A; a++) {
      const isRaise = typeof n.acts[a] === "number";
      if (isRaise) grid.push(n.acts[a]);
      const b = belief.map((x, h) => x * s[a * H + h]);
      const v = walk(n.kids[a], me, opp, b, raisesLeft - (isRaise ? 1 : 0));
      for (let h = 0; h < H; h++) if (v[h] > out[h]) out[h] = v[h];
    }
    if (raisesLeft > 0 && grid.length > 1) {
      const target = new Float64Array(H);
      solver.valuesAt(n, me, opp, target);                         // what each of my hands has here under the solution
      for (const to of offGrid(grid, perGap)) {
        const sub = riverTree({ pot: spec.pot, behind: spec.behind, sizes: spec.sizes, start: raised(n.state, to), depth: 1 });
        const gadget = { p: me, depth: 0, acts: ["out", "in"], kids: [{ kind: "value", who: me, v: target }, sub.root] };
        const subSolver = makeSolver({ root: gadget, deepest: sub.deepest, widest: Math.max(2, sub.widest) }, tab);
        subSolver.run(me === 0 ? [ones, opp] : [opp, ones], 1, iters);
        resolves++;
        const v = new Float64Array(H);
        subSolver.bestResponseInto(me, opp, v, sub.root);
        for (let h = 0; h < H; h++) if (v[h] > out[h]) out[h] = v[h];
      }
    }
    return out;
  };
  const br = [0, 1].map(me => solver.weigh(walk(spec.root ?? solved.tree.root, me, ranges[1 - me], ranges[me], deviate), ranges[me], ranges[1 - me]));
  return { br, exploitability: (br[0] + br[1]) / 2, resolves };
}

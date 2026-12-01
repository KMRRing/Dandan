// What a raise grid costs on a river (Fable 1 Dec 17:40Z, 19:45Z): a best response that may also raise to sizes off the
// grid, each answered as the engine will answer it, by re-solving the rest of the river at its true size. The re-solve
// takes the bettor's range as it reached the node (it infers nothing from the size: the conservative reading, Fable).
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
export function anySize(solved, spec, { deviate = 1, perGap = 3, bar = 0.5 } = {}) {
  const { tab, solver, ranges } = solved, H = tab.H;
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
      for (const to of offGrid(grid, perGap)) {
        // the engine re-solves the rest of the river after this size, the bettor's range as it reached the node
        const sub = riverTree({ pot: spec.pot, behind: spec.behind, sizes: spec.sizes, start: raised(n.state, to) });
        const subSolver = makeSolver(sub, tab), rs = me === 0 ? [belief, opp] : [opp, belief];
        subSolver.converge(rs, bar, { step: 25 });
        resolves++;
        const v = new Float64Array(H);
        subSolver.bestResponseInto(me, opp, v);
        for (let h = 0; h < H; h++) if (v[h] > out[h]) out[h] = v[h];
      }
    }
    return out;
  };
  const br = [0, 1].map(me => solver.weigh(walk(spec.root ?? solved.tree.root, me, ranges[1 - me], ranges[me], deviate), ranges[me], ranges[1 - me]));
  return { br, exploitability: (br[0] + br[1]) / 2, resolves };
}

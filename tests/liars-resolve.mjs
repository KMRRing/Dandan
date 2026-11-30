// Liar's Dice's batched depth-2 re-solve in JS (lab/liars/ld-resolve.mjs) is the engine's solveSubgame, full width and with
// the top-4 action abstraction below the first ply, at 1v1 positions along a continual walk (29-30 Nov: 1.8e-15 at 2v1).
import assert from "node:assert/strict";
import { hands, tree, solveSubgame, continualStrategy, modicum, BIASES, topActions } from "../lab/liars/ld-engine.mjs";
import { solver } from "../lab/liars/ld-small.mjs";
import { buildSubgame, resolve } from "../lab/liars/ld-resolve.mjs";

const H = [hands(1), hands(1)], T = tree(1, 1, 0), s = solver(T, H);
for (let t = 1; t <= 6; t++) s.step(t);
const blue = (n, h) => s.avg(n, h), memo = [0, 1].map(() => Object.fromEntries(Object.keys(BIASES).map(k => [k, new Map()])));
const seen = [];
continualStrategy(T, H, 3, { depth: 2, frontierFor: me => modicum(H, blue, me, memo[me]), visit: (n, r, p) => { if (seen.length < 300) seen.push([n, r, p]); } });
let worst = 0, checked = 0;
for (const top of [0, 4]) for (const [n, r, p] of seen.filter(([x]) => x.kids.length >= 4).slice(0, 12)) {
  const ref = solveSubgame(n, H, r, { iters: 10, depth: 2, protect: p, frontier: modicum(H, blue, n.who, memo[n.who]), abstract: top ? topActions(H, blue, top) : null });
  const got = resolve(buildSubgame(n, H, blue, memo[n.who], { top }), H, r, p, 10);
  for (let h = 0; h < got.strategy.length; h++) for (let a = 0; a < n.acts.length; a++) worst = Math.max(worst, Math.abs(got.strategy[h][a] - ref.strategy[h][a]));
  for (let i = 0; i < got.next.length; i++) for (let h = 0; h < got.next[i].length; h++) worst = Math.max(worst, Math.abs(got.next[i][h] - ref.next[i][h]));
  checked++;
}
assert.ok(checked >= 12 && worst < 1e-9, `the batched re-solve differs from solveSubgame by ${worst} over ${checked} positions`);
console.log(`liars-resolve: ok (${checked} re-solves, largest difference ${worst.toExponential(1)})`);

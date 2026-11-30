// Liar's Dice's engine core (lab/liars/ld-engine.mjs): a subgame solved from the root with full ranges is ld-small's own
// CFR+ (the same exploitability curve), and the engine re-solving at every decision with the gadget (continual re-solving)
// is as hard to exploit as the one global solve at the same passes (29 Nov: 0.0079 against 0.0097 at 100; plain
// re-solving levels off near 0.046). Modicum's cut is tests/liars-modicum.mjs.
import assert from "node:assert/strict";
import { hands, tree, solveSubgame, continualStrategy } from "../lab/liars/ld-engine.mjs";
import { exploitability, solver } from "../lab/liars/ld-small.mjs";

const H = [hands(1), hands(1)], trees = [tree(1, 1, 0), tree(1, 1, 1)], full = () => [H[0].map(() => 1), H[1].map(() => 1)];
const tabs = trees.map(T => { const keep = new Map(); solveSubgame(T.root, H, full(), { iters: 8, keep }); return keep; });
const ours = exploitability(trees, H, (T, n, h) => tabs[trees.indexOf(T)].get(n)[h]);
const ref = trees.map(T => { const s = solver(T, H); for (let t = 1; t <= 8; t++) s.step(t); return s; });
const theirs = exploitability(trees, H, (T, n, h) => ref[trees.indexOf(T)].avg(n, h));
assert.ok(Math.abs(ours - theirs) < 1e-9, `root solve ${ours} against ld-small ${theirs}`);
const sigs = trees.map(T => continualStrategy(T, H, 8));
const e = exploitability(trees, H, (T, n, h) => sigs[trees.indexOf(T)](n, h));
assert.ok(e < ours * 1.2, `continual re-solving at 8 passes: exploitability ${e} against the global solve's ${ours}`);
console.log(`liars-engine: ok (root solve ${ours.toFixed(4)} = ld-small; continual re-solving ${e.toFixed(4)})`);

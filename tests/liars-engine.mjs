// Liar's Dice's engine core (lab/liars/ld-engine.mjs): a subgame solved from the root with full ranges is ld-small's own
// CFR+ (the same exploitability curve), and the engine re-solving at every decision from its Bayes ranges plays a whole
// round that a best response beats by little.
import assert from "node:assert/strict";
import { hands, tree, solveSubgame, engineStrategy } from "../lab/liars/ld-engine.mjs";
import { exploitability, solver } from "../lab/liars/ld-small.mjs";

const H = [hands(1), hands(1)], trees = [tree(1, 1, 0), tree(1, 1, 1)], full = () => [H[0].map(() => 1), H[1].map(() => 1)];
const tabs = trees.map(T => { const keep = new Map(); solveSubgame(T.root, H, full(), { iters: 40, keep }); return keep; });
const ours = exploitability(trees, H, (T, n, h) => tabs[trees.indexOf(T)].get(n)[h]);
const ref = trees.map(T => { const s = solver(T, H); for (let t = 1; t <= 40; t++) s.step(t); return s; });
const theirs = exploitability(trees, H, (T, n, h) => ref[trees.indexOf(T)].avg(n, h));
assert.ok(Math.abs(ours - theirs) < 1e-9, `root solve ${ours} against ld-small ${theirs}`);
const sigs = trees.map(T => engineStrategy(T, H, (n, r) => solveSubgame(n, H, r, { iters: 8 }).strategy));
const e = exploitability(trees, H, (T, n, h) => sigs[trees.indexOf(T)](n, h));
assert.ok(e < 0.12, `re-solving at every decision: exploitability ${e}`);
console.log(`liars-engine: ok (root solve ${ours.toFixed(4)} = ld-small; re-solving at 8 passes ${e.toFixed(4)})`);

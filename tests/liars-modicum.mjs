// Liar's Dice's engine cut at depth 2 with Modicum's leaves (lab/liars/ld-engine.mjs modicum): over an 8-pass CFR+
// blueprint it is clearly harder to exploit than the blueprint (29 Nov: a single value at that cut, even exact, was 0.173).
import assert from "node:assert/strict";
import { hands, tree, continualStrategy, modicum, BIASES } from "../lab/liars/ld-engine.mjs";
import { exploitability, solver } from "../lab/liars/ld-small.mjs";

const H = [hands(1), hands(1)], trees = [tree(1, 1, 0), tree(1, 1, 1)];
const ref = trees.map(T => { const s = solver(T, H); for (let t = 1; t <= 8; t++) s.step(t); return s; });
const theirs = exploitability(trees, H, (T, n, h) => ref[trees.indexOf(T)].avg(n, h));
const memo = trees.map(() => [0, 1].map(() => Object.fromEntries(Object.keys(BIASES).map(b => [b, new Map()]))));
const cut = trees.map((T, i) => continualStrategy(T, H, 8, { depth: 2, frontierFor: me => modicum(H, (n, h) => ref[i].avg(n, h), me, memo[i][me]) }));
const ec = exploitability(trees, H, (T, n, h) => cut[trees.indexOf(T)](n, h));
assert.ok(ec < theirs * 0.8, `Modicum at depth 2: ${ec} against its blueprint's ${theirs}`);
console.log(`liars-modicum: ok (blueprint ${theirs.toFixed(4)}; Modicum at depth 2 ${ec.toFixed(4)})`);

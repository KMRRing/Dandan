// Liar's Dice's exact solve (lab/liars/ld-small.mjs, Fable 28 Nov 2026 gate 1) on 1 die against 1: CFR+ drives
// exploitability (what a perfect opponent wins, in stakes a round) down, the uniform strategy is exploitable, and the two
// seats' values bidding first and second are equal and opposite.
import { hands, tree, solver, exploitability, bestResponse } from "../lab/liars/ld-small.mjs";

const H = [hands(1), hands(1)], trees = [tree(1, 1, 0), tree(1, 1, 1)];
const fail = m => { console.error("liars-small:", m); process.exit(1); };
const uniform = (T, n) => n.acts.map(() => 1 / n.acts.length);
const e0 = exploitability(trees, H, uniform);
const S = trees.map(T => solver(T, H));
for (let t = 1; t <= 40; t++) S.forEach(x => x.step(t));
const sig = (T, n, h) => S[trees.indexOf(T)].avg(n, h), e = exploitability(trees, H, sig);
if (!(e0 > 0.5)) fail(`uniform play should be exploitable, read ${e0}`);
if (!(e < 0.03 && e >= -1e-9)) fail(`40 passes should reach under 0.03, read ${e}`);
const first = bestResponse(trees[0], H, 0, (n, h) => sig(trees[0], n, h)), second = -bestResponse(trees[1], H, 1, (n, h) => sig(trees[1], n, h));
if (Math.abs(first + second) > 0.1) fail(`the values bidding first (${first}) and second (${second}) should be opposite`);
console.log(`liars-small: exploitability uniform ${e0.toFixed(3)}, after 40 passes ${e.toFixed(4)}; the opener's value ${first.toFixed(3)}`);

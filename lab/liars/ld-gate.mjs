// Liar's Dice's gate 1, read exactly (Fable 28 Nov 2026 23:05Z, 29 Nov 08:50Z): the engine (continual re-solving, cut at a
// depth with Modicum's leaves over a blueprint) is re-solved at every public node of a small game's round, and a perfect
// opponent's gain against it measured, beside the blueprint's own and Codex Hard's (1v1 0.181, 2v1 0.310). The blueprint
// stands in for the policy net: a CFR+ solve of the whole round stopped early.
// usage: node lab/liars/ld-gate.mjs <a> <b> [blueprint passes=30] [passes=100] [depth=2]
import { hands, tree, continualStrategy, modicum, BIASES } from "./ld-engine.mjs";
import { bestResponse, solver } from "./ld-small.mjs";

const [a, b, bp = 30, passes = 100, depth = 2] = process.argv.slice(2).map(Number), H = [hands(a), hands(b)];
const half = (T, sig) => (bestResponse(T, H, 0, sig) + bestResponse(T, H, 1, sig)) / 2;
let eBlue = 0, eEngine = 0;
const t0 = Date.now();
for (const starter of [0, 1]) {                       // one starter at a time: the payoff matrices of one tree are what fits
  const T = tree(a, b, starter), s = solver(T, H);
  for (let t = 1; t <= bp; t++) s.step(t);
  const blue = (n, h) => s.avg(n, h), memo = [0, 1].map(() => Object.fromEntries(Object.keys(BIASES).map(k => [k, new Map()])));
  let done = 0;
  const sig = continualStrategy(T, H, passes, { depth, frontierFor: me => modicum(H, blue, me, memo[me]), visit: () => { if (++done % 20000 === 0) console.log(`  starter ${starter}: ${done} re-solves (${((Date.now() - t0) / 60000).toFixed(1)} min)`); } });
  const eb = half(T, blue), ee = half(T, sig);
  console.log(`starter ${starter}: blueprint ${eb.toFixed(4)}, engine ${ee.toFixed(4)} (${done} re-solves)`);
  eBlue += eb / 2; eEngine += ee / 2;
}
console.log(`ld-gate ${a}v${b}: blueprint (${bp} CFR+ passes) exploitability ${eBlue.toFixed(4)}; engine (continual re-solving, depth ${depth}, Modicum k=${Object.keys(BIASES).length}, ${passes} passes) ${eEngine.toFixed(4)} stakes a round (${((Date.now() - t0) / 60000).toFixed(0)} min)`);

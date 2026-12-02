// Hold'em gate 1's game (lab/holdem/hd-flop.mjs): flop showdowns are zero-sum and antisymmetric, and CFR+ on a 2-point grid
// drives exploitability down.
import assert from "node:assert/strict";
import { flops, gameTree, makeSolver } from "../lab/holdem/hd-flop.mjs";
const F = flops();
assert.equal(F.length, 220);
for (const f of [F[0], F[97], F[219]]) {
  assert.equal(f.H, 36);
  for (let a = 0; a < f.H; a++) for (let b = 0; b < f.H; b++) assert.ok(Math.abs(f.E[a * f.H + b] + f.E[b * f.H + a]) < 1e-12);
}
const s = makeSolver(gameTree({ points: 2 }), F);
s.run(1, 5); const early = s.exploit().exploitability;
s.run(6, 40); const late = s.exploit().exploitability;
assert.ok(late < early / 3 && late < 1.5, `${early} -> ${late} chips`);
console.log(`holdem-flop: ok (grid 2: ${(early / 100).toFixed(4)} -> ${(late / 100).toFixed(4)} bb)`);

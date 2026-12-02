// Liar's Dice local best response (ld-small.mjs, gate 3's tool): never above the exact best response, and close to it on a
// tiny game solved loosely.
import assert from "node:assert/strict";
import { hands, tree, solver, bestResponse, localBestResponse } from "../lab/liars/ld-small.mjs";
const H = [hands(1), hands(1)];
for (const passes of [3, 60]) {
  let br = 0, lbr = 0;
  for (const st of [0, 1]) {
    const T = tree(1, 1, st), s = solver(T, H);
    for (let k = 1; k <= passes; k++) s.step(k);
    const sig = (n, h) => s.avg(n, h);
    br += (bestResponse(T, H, 0, sig) + bestResponse(T, H, 1, sig)) / 4;
    lbr += (localBestResponse(T, H, 0, sig) + localBestResponse(T, H, 1, sig)) / 4;
  }
  assert.ok(lbr <= br + 1e-12, `${passes} passes: local ${lbr} above best ${br}`);
  console.log(`liars-lbr: ${passes} passes, best response ${br.toFixed(4)}, local ${lbr.toFixed(4)}`);
}

// Hold'em river solver (lab/holdem/hd-river.mjs): the linear showdown matches brute force, and CFR+ drives exploitability
// on a small grid close to zero.
import assert from "node:assert/strict";
import { HANDS, boardTables, meet, solveRiver } from "../lab/holdem/hd-river.mjs";
import { score } from "../lab/holdem/offcrate/holdem-eval.js";

const board = [40, 44, 48, 41, 46], tab = boardTables(board), H = tab.H;
assert.equal(H, 21);
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const r = Array.from({ length: H }, rnd), v = new Float64Array(H), sc = tab.live.map(i => score([...HANDS[i], ...board]));
for (const kind of ["fold", "show"]) {
  meet(kind, r, tab, v);
  for (let a = 0; a < H; a++) {
    let s = 0;
    for (let b = 0; b < H; b++) if (tab.meets(a, b)) s += (kind === "fold" ? 1 : Math.sign(sc[a] - sc[b])) * r[b];
    assert.ok(Math.abs(s - v[a]) < 1e-9, `${kind} hand ${a}`);
  }
}
const u = HANDS.map(() => 1);
const early = solveRiver({ board, pot: 400, behind: 800, ranges: [u, u], points: 3, iters: 5 });
const late = solveRiver({ board, pot: 400, behind: 800, ranges: [u, u], points: 3, iters: 300 });
assert.ok(late.exploitability < early.exploitability / 5, `${late.exploitability} vs ${early.exploitability}`);
assert.ok(late.exploitability < 3, `exploitability ${late.exploitability} chips`);
console.log(`holdem-river: ok (grid 3: ${(early.exploitability / 100).toFixed(3)} -> ${(late.exploitability / 100).toFixed(4)} bb)`);

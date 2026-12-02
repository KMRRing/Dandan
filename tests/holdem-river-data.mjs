// Hold'em river data (lab/holdem/hd-river-data.mjs): a short-stacked spot solves, ranges are distributions over the board's
// live hands with real spread, and values are zero exactly where the board blocks a hand.
import assert from "node:assert/strict";
import { spot } from "../lab/holdem/hd-river-data.mjs";
import { seeded } from "../seats.js";
const row = spot(seeded(3), { pot: 19000, bar: 0.05, max: 400, step: 25 });        // 500 behind: a small tree
assert.equal(row.board.length, 5);
for (const s of [0, 1]) {
  const r = row.ranges[s], live = r.filter(x => x > 0);
  assert.equal(r.length, 1326); assert.equal(live.length, 1081);
  assert.ok(Math.abs(live.reduce((a, x) => a + x, 0) - 1) < 1e-6);
  assert.ok(Math.max(...live) > 3 * Math.min(...live), "a broad range, not uniform");
  r.forEach((x, i) => { if (!x) assert.equal(row.values[s][i], 0); });
}
assert.ok(row.exploitability < 0.05, `${row.exploitability} bb after ${row.passes} passes`);
console.log(`holdem-river-data: ok (${row.passes} passes, ${row.exploitability} bb)`);

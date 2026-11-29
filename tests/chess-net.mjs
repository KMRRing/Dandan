// Chess from zero: the net's inputs and move indices are in range and one to one over random games' positions, an untrained
// net gives uniform priors, and a short search and self-play game run to a legal end (lab/chess/ch-net.js, ch-search.mjs).
import assert from "node:assert/strict";
import { Board, uci } from "../lab/chess/ch-board.js";
import { features, moveIndex, evaluate, N_IN, N_POLICY } from "../lab/chess/ch-net.js";
import { search, selfPlay, DEFAULTS } from "../lab/chess/ch-search.mjs";
import { seeded } from "../seats.js";

const rng = seeded(4);
for (let g = 0; g < 20; g++) {
  const b = new Board();
  for (let ply = 0; ply < 120; ply++) {
    const ms = b.moves();
    if (!ms.length) break;
    const f = features(b, false);
    assert.equal(new Set(f.on).size, f.on.length);
    for (const i of f.on) assert.ok(i >= 0 && i < N_IN && i !== 780 && i !== 781, `input ${i}`);
    const idx = ms.map(m => moveIndex(m, b.side));
    for (const i of idx) assert.ok(i >= 0 && i < N_POLICY, `move index ${i}`);
    assert.equal(new Set(idx).size, idx.length, "two legal moves share an index");
    const { priors, value } = evaluate(null, b, ms, false);
    assert.equal(value, 0);
    assert.ok(priors.every(p => Math.abs(p - 1 / ms.length) < 1e-9));
    b.make(ms[Math.floor(rng() * ms.length)]);
  }
}
// mate in one is found: 1.e4 f5 2.d3 g5, white to play Qh5#
const b = new Board(); b.load("rnbqkbnr/ppppp2p/8/5pp1/4P3/3P4/PPP2PPP/RNBQKBNR w KQkq g6 0 3");
const r = search(b, null, [], { ...DEFAULTS, sims: 400 }, seeded(1), false);
const top = r.moves[r.visits.indexOf(Math.max(...r.visits))];
assert.equal(uci(top), "d1h5", "Qh5 mate not found");
assert.equal(b.fen().split(" ")[0], "rnbqkbnr/ppppp2p/8/5pp1/4P3/3P4/PPP2PPP/RNBQKBNR", "the search left the board changed");
const g = selfPlay(null, 3, { ...DEFAULTS, sims: 24, cap: 120 });
assert.ok(["mate", "draw", "cap", "resign"].includes(g.how));
assert.equal(g.positions.length, g.how === "resign" ? g.plies + 1 : g.plies);
console.log(`chess-net: ok (self-play ${g.how} after ${g.plies} plies)`);

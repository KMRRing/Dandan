// The Elo a slip costs Monte Zero's chess (Korbi 7 Dec 2026: Monte Zero in Codex's Chess, with an Elo slider): the net's
// search against the same search that, at each move with chance `slip`, plays a move drawn from the net's own move prior
// instead (no search: the move it sees at a glance, not a random one). Pairs from a seeded 6-ply opening, colours swapped.
// usage: node lab/chess/ch-slip-calib.mjs <net file> <slip,slip,...> [pairs 100] [sims 160] [seed 20261450]
import fs from "node:fs";
import { Board, uci } from "./ch-board.js";
import { loadNet, evaluate } from "./ch-net.js";
import { search, endKind, keyOf, DEFAULTS } from "./ch-search.mjs";
import { seeded, mix } from "../../seats.js";
const [file, list, pairs = 100, sims = 160, seed0 = 20261450] = process.argv.slice(2);
const net = loadNet(JSON.parse(fs.readFileSync(file, "utf8"))), opts = { ...DEFAULTS, sims: Number(sims) };
const searched = (b, hist) => { const r = search(b, net, hist, opts, Math.random, false); return r.moves[r.visits.indexOf(Math.max(...r.visits))]; };
function glance(b, hist, rng) {
  const moves = b.moves(), { priors } = evaluate(net, b, moves, hist.includes(keyOf(b)));
  let x = rng();
  for (let i = 0; i < moves.length; i++) { x -= priors[i]; if (x <= 0) return moves[i]; }
  return moves[moves.length - 1];
}
const elo = p => 400 * Math.log10(Math.min(0.999, Math.max(0.001, p)) / (1 - Math.min(0.999, Math.max(0.001, p))));
for (const slip of list.split(",").map(Number)) {
  let sum = 0, sq = 0;
  for (let p = 0; p < Number(pairs); p++) {
    let pair = 0;
    for (const slipColour of [0, 1]) {
      const rng = seeded(mix(Number(seed0), p)), roll = seeded(mix(Number(seed0) + 1, p * 2 + slipColour)), b = new Board(), hist = [];
      let score = 0.5;
      for (let ply = 0; ply < 400; ply++) {
        const moves = b.moves(), kind = endKind(b, moves, hist);
        if (kind !== null) { score = kind === "mate" ? (b.side === slipColour ? 0 : 1) : 0.5; break; }
        const m = ply < 6 ? moves[Math.floor(rng() * moves.length)] : b.side === slipColour && roll() < slip ? glance(b, hist, roll) : searched(b, hist);
        hist.push(keyOf(b)); b.make(m);
      }
      pair += score / 2;
    }
    sum += pair; sq += pair * pair;
  }
  const m = sum / pairs, se = Math.sqrt(Math.max(0, sq / pairs - m * m) / pairs);
  console.log(`slip ${slip}: ${(100 * m).toFixed(1)}% ± ${(100 * se).toFixed(1)} over ${pairs} pairs, Elo ${Math.round(elo(m))} (${Math.round(elo(m - se))} to ${Math.round(elo(m + se))})`);
}

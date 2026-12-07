// The Elo a slip costs (Korbi 7 Dec 2026: an Elo slider for the live game's opponent): tempo Medium as it is against tempo Medium
// that, at each decision with chance `slip`, plays a legal move at random instead. Every deal twice, seats swapped. Prints the
// slipping side's score and its Elo against the full one; dandan-elo.js's SLIP table is read from this.
// usage: node lab/slip-calib.mjs <slip,slip,...> [pairs 300] [first seed 71000]
import { rules } from "../dandan-rules.js";
import { newRecord, applyMove, seeded, mix } from "../seats.js";
import { policyMove } from "../dandan-policy.js";
import { zeroOptions } from "../dandan-zero.js";
import { J } from "./lib.mjs";
const slips = process.argv[2].split(",").map(Number), pairs = Number(process.argv[3] ?? 300), first = Number(process.argv[4] ?? 71000);
const realRandom = Math.random;
function game(seed, slipSeat, slip) {
  let G = newRecord(rules, { seats: 2, seed, now: 0 });
  for (let i = 0; i < 4000 && !rules.over(G.state); i++) {
    const who = rules.toMove(G.state), s = rules.restore(J(G.state));
    Math.random = seeded(mix(seed, i + 1));
    let m;
    if (who === slipSeat && Math.random() < slip) { const all = zeroOptions(s, who); m = all[Math.floor(Math.random() * all.length)]; }
    else m = policyMove(s, who, { style: "tempo", rng: Math.random });
    Math.random = realRandom;
    const r = applyMove(rules, G, who, m, 0);
    if (r.error) throw new Error(r.error);
    G = r.G;
  }
  const w = G.state.winner;
  return w === slipSeat ? 1 : w == null || w < 0 ? 0.5 : 0;
}
for (const slip of slips) {
  let sum = 0, sq = 0;
  for (let p = 0; p < pairs; p++) { const a = (game(first + p, 0, slip) + game(first + p, 1, slip)) / 2; sum += a; sq += a * a; }
  const m = sum / pairs, se = Math.sqrt(Math.max(0, sq / pairs - m * m) / pairs), elo = x => 400 * Math.log10(Math.min(0.999, Math.max(0.001, x)) / (1 - Math.min(0.999, Math.max(0.001, x))));
  console.log(`slip ${slip}: ${(100 * m).toFixed(1)}% ± ${(100 * se).toFixed(1)} over ${pairs} pairs, Elo ${Math.round(elo(m))} (${Math.round(elo(m - se))} to ${Math.round(elo(m + se))})`);
}

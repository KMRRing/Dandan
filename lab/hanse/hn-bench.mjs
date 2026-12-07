// Hanse bench (Korbi 7 Dec 2026: "let's get cracking on hanse"; phase 0 as Mahjong's, Fable 7 Dec 09:36Z): Codex's rules and
// bots (copied unchanged, README) at a table of four, scored by duplicate deals. Each deal is played once with the baseline in
// all four seats, then four times with the candidate in one seat and the baseline in the other three. A deal fixes the board,
// the card deck and the dice of every turn (turn n's roll is the same in every seating), so only the decisions differ. The
// candidate's edge at a seat is its win (1 or 0) there minus the baseline's in the same seat on the same deal; its points
// likewise. The candidate's bot draws its own randomness (salted), so A=hard against B=hard reads the bench's noise.
// usage: node lab/hanse/hn-bench.mjs <shard> <shards> <out> <deals> <first seed> A=<easy|medium|hard> [B=hard]
import fs from "node:fs";
import { rules, pointsOf } from "./factor-rules.js";
import { botMove } from "./factor-bot.js";
import { seeded, mix } from "./seats.js";

const [shard, , out, deals, seed0] = process.argv.slice(2), args = process.argv.slice(7);
const opt = (k, d) => args.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const A = { level: opt("A", "hard"), salt: 0x9e3779b9 }, B = { level: opt("B", "hard"), salt: 0 };

/** One game on deal `seed` with `players[seat]`: the winner (-1 none), each seat's points, its turns and moves. */
function game(seed, players) {
  let s = rules.deal({ seats: 4, options: {}, rng: seeded(seed) }), n = 0;
  while (!rules.over(s)) {
    if (++n > 6000) throw new Error(`deal ${seed} did not end`);
    const who = rules.toMove(s), p = players[who];
    const m = botMove(JSON.parse(JSON.stringify(s)), who, { level: p.level, rng: seeded(mix(mix(seed ^ p.salt, who), n)) });
    const r = rules.act(s, who, m, { rng: seeded(m?.t === "roll" ? mix(seed, 1e6 + s.turnNo) : mix(seed, 2e6 + n)), now: 0 });
    if (typeof r === "string" || !r) throw new Error(`deal ${seed}, move ${n}: ${r || "refused"}`);
    s = r;
  }
  return { winner: s.winner, pts: [0, 1, 2, 3].map(i => pointsOf(s, i)), turns: s.turnNo, moves: n };
}

fs.writeFileSync(out, "");
const t0 = Date.now();
let games = 0, moves = 0;
for (let i = 0; i < Number(deals); i++) {
  const seed = (Number(seed0) * 7919 + Number(shard) * 100003 + i) >>> 0;
  const base = game(seed, [B, B, B, B]), win = [], pts = [];
  games++; moves += base.moves;
  for (let seat = 0; seat < 4; seat++) {
    const g = game(seed, [0, 1, 2, 3].map(x => (x === seat ? A : B)));
    games++; moves += g.moves;
    win.push((g.winner === seat ? 1 : 0) - (base.winner === seat ? 1 : 0));
    pts.push(g.pts[seat] - base.pts[seat]);
  }
  fs.appendFileSync(out, JSON.stringify({ seed, base: base.winner, turns: base.turns, win, pts, mean: win.reduce((a, b) => a + b, 0) / 4 }) + "\n");
}
const secs = (Date.now() - t0) / 1000;
console.log(`hn-bench shard ${shard}: ${deals} deals (${games} games, ${Math.round(moves / games)} moves a game) in ${secs.toFixed(0)} s, ${(secs / games).toFixed(2)} s a game on one core, ${A.level} against ${B.level}`);

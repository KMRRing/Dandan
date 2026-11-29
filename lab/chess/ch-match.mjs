// Chess from zero, a measure (Fable 28 Nov 2026 23:05Z): engine A (a net and its search) against B, another net's search
// (generation against generation; the gate is 2 SE) or an Arasan level from Codex's ladder (gambit-levels.js, the rating).
// Games come in pairs: a seeded opening of `open` random plies, then played twice with the colours swapped, so the
// opening's luck cancels. No noise, the most visited move. Each line a game: the pair, A's colour, A's score (1, ½, 0).
// usage: node lab/chess/ch-match.mjs <shard> <shards> <out> <pairs> <first seed> a=<net file|untrained> b=<net file|untrained|arasan:<level>>
//        [sims=160] [bsims=<B's sims>] [open=6] [cap=300]
import fs from "node:fs";
import { Board, uci } from "./ch-board.js";
import { loadNet } from "./ch-net.js";
import { search, ended, keyOf, DEFAULTS } from "./ch-search.mjs";
import { seeded, mix } from "../../seats.js";

const [shard, , out, pairs, seed0] = process.argv.slice(2), arg = (k, d = "") => (process.argv.find(a => a.startsWith(`${k}=`)) || `${k}=${d}`).slice(k.length + 1);
const netOf = f => (f && f !== "untrained" ? loadNet(JSON.parse(fs.readFileSync(new URL(`../../${f}`, import.meta.url), "utf8"))) : null);
const sims = Number(arg("sims", 160)), open = Number(arg("open", 6)), cap = Number(arg("cap", 300));
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

async function player(spec, n) {
  if (spec.startsWith("arasan:")) {
    const { Engine, levelMove } = await import("./codex/uci.js"), { arasanWorker } = await import("./codex/tests/gambit-uci-node.js");
    const { levelById } = await import("./codex/gambit-levels.js"), level = levelById(spec.slice(7)), engine = new Engine(arasanWorker);
    await engine.start();
    return { name: `arasan ${level.id} (${level.rating})`, move: async (b, hist, played, rng) => (await levelMove(engine, level, { fen: START, moves: played, rand: rng })).move };
  }
  const net = netOf(spec), opts = { ...DEFAULTS, sims: n };
  return { name: net?.name || "untrained", move: async (b, hist) => { const r = search(b, net, hist, opts, Math.random, false); return uci(r.moves[r.visits.indexOf(Math.max(...r.visits))]); } };
}

const A = await player(arg("a", "untrained"), sims), B = await player(arg("b", "untrained"), Number(arg("bsims", sims)));
fs.writeFileSync(out, "");
for (let p = 0; p < Number(pairs); p++) {
  const seed = mix(mix(Number(seed0), Number(shard)), p);
  for (const aColour of [0, 1]) {
    const rng = seeded(seed), b = new Board(), hist = [], played = [];
    let score = null, how = "cap";
    for (let ply = 0; ply < cap; ply++) {
      const moves = b.moves(), end = ended(b, moves, hist);
      if (end !== null) { how = end ? "mate" : "draw"; score = end ? (b.side === aColour ? 0 : 1) : 0.5; break; }
      const u = ply < open ? uci(moves[Math.floor(rng() * moves.length)]) : await (b.side === aColour ? A : B).move(b, hist, played, rng);
      const m = moves.find(x => uci(x) === u);
      if (m === undefined) throw new Error(`illegal ${u} after ${played.join(" ")}`);
      hist.push(keyOf(b)); played.push(u); b.make(m);
    }
    fs.appendFileSync(out, JSON.stringify({ seed, pair: `${shard}.${p}`, a: A.name, b: B.name, aColour, score: score ?? 0.5, how, plies: played.length }) + "\n");
  }
}
process.exit(0);

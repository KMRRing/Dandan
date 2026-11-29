// Chess, the search's root value for games already played (Fable 29 Nov 17:00Z, g4q: the value target half the result, half
// the search's value). Self-play before 29 Nov 17:10Z didn't record it, so each kept position of a job's shard is rebuilt
// from the game's moves and searched again by the net that played it, at its simulations, without the root noise (the noise
// changes which moves are tried, not what a position is worth). One line a game: its seed and a q per kept position, the
// side to move's.
// usage: node lab/chess/ch-reanalyse.mjs <shard> <shards> <out> <job> net=<file> [sims=400] [dir=<local folder, for a test>]
import fs from "node:fs";
import { Board, uci } from "./ch-board.js";
import { loadNet } from "./ch-net.js";
import { search, keyOf, DEFAULTS } from "./ch-search.mjs";

const [shard, , out, job] = process.argv.slice(2), arg = k => (process.argv.find(a => a.startsWith(`${k}=`)) || "").slice(k.length + 1);
const net = loadNet(JSON.parse(fs.readFileSync(new URL(`../../${arg("net")}`, import.meta.url), "utf8"))), opts = { ...DEFAULTS, sims: Number(arg("sims") || 400) };
let text;
if (arg("dir")) text = fs.readFileSync(`${arg("dir")}/part-${shard}.jsonl`, "utf8");
else {
  // the games' shard may still be playing: wait for its done mark (up to 3 h)
  const { labStore } = await import("../lib.mjs"), store = await labStore();
  for (let i = 0; i < 180 && !(await store.list(`results/${job}/`)).includes(`results/${job}/done-${shard}`); i++) await new Promise(r => setTimeout(r, 60000));
  text = await store.get(`results/${job}/part-${shard}.jsonl`);
}
fs.writeFileSync(out, "");
for (const line of (text || "").split("\n")) {
  if (!line.startsWith("{")) continue;
  const g = JSON.parse(line), plies = new Set(g.positions.map(p => p.ply)), q = new Map(), b = new Board(), hist = [];
  g.moves.split(" ").forEach((u, ply) => {
    if (plies.has(ply)) q.set(ply, +search(b, net, hist, opts, Math.random, false).value.toFixed(4));
    const m = b.moves().find(x => uci(x) === u);
    hist.push(keyOf(b)); b.make(m);
  });
  for (const p of g.positions) if (!q.has(p.ply)) q.set(p.ply, +search(b, net, hist, opts, Math.random, false).value.toFixed(4));   // a resignation's last position
  fs.appendFileSync(out, JSON.stringify({ seed: g.seed, q: g.positions.map(p => q.get(p.ply)) }) + "\n");
}

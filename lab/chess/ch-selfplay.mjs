// Chess from zero, one fleet shard of self-play (Fable 28 Nov 2026 23:05Z): `games` games of the net against itself (the
// untrained net when none is given: uniform priors, value 0), each line a game with its positions' inputs, legal moves,
// visit counts and the result (lab/chess/ch-search.mjs).
// usage: node lab/chess/ch-selfplay.mjs <shard> <shards> <out> <games> <first seed> [net=<file from the repo root>] [sims=160] [cap=300] [keep=<positions recorded a game; 0 all>] [noise=<Dirichlet share at the root, 0.25>] [gamma=<per-ply discount, 1>]
import fs from "node:fs";
import { selfPlay, DEFAULTS } from "./ch-search.mjs";
import { loadNet } from "./ch-net.js";
import { mix } from "../../seats.js";

const [shard, , out, games, seed0] = process.argv.slice(2), arg = k => (process.argv.find(a => a.startsWith(`${k}=`)) || "").slice(k.length + 1);
const file = arg("net"), net = file ? loadNet(JSON.parse(fs.readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"))) : null;
const opts = { ...DEFAULTS, ...(arg("sims") ? { sims: Number(arg("sims")) } : {}), ...(arg("cap") ? { cap: Number(arg("cap")) } : {}), ...(arg("keep") ? { keep: Number(arg("keep")) } : {}), ...(arg("noise") ? { noise: Number(arg("noise")) } : {}), ...(arg("gamma") ? { gamma: Number(arg("gamma")) } : {}) };
fs.writeFileSync(out, "");
for (let g = 0; g < Number(games); g++) {
  const t = Date.now(), r = selfPlay(net, mix(mix(Number(seed0), Number(shard)), g), opts);
  fs.appendFileSync(out, JSON.stringify({ net: net?.name || "untrained", sims: opts.sims, ms: Date.now() - t, ...r }) + "\n");
}

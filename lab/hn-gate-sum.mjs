// A Hanse gate's summary (lab/hanse/hn-rollout.mjs game lines): the main's win share against the 1/seats chance share,
// with its SE, by seat, plus capped games, mean plies and turns. Read-only.
// usage: node lab/hn-gate-sum.mjs <job> [<job> ...]
import fs from "node:fs";
import { labStore } from "./lib.mjs";

// a job given as dir:<path> is read from that folder's part files (lab-shards.yml leaves runner jobs as artifacts, 9 Dec)
const args = process.argv.slice(2), store = args.every(j => j.startsWith("dir:")) ? null : await labStore();
async function parts(job) {
  if (job.startsWith("dir:")) { const d = job.slice(4); return fs.readdirSync(d).filter(n => /^part-\d+\.jsonl$/.test(n)).map(n => fs.readFileSync(`${d}/${n}`, "utf8")); }
  return Promise.all((await store.list(`results/${job}/`)).filter(n => /part-\d+\.jsonl$/.test(n)).map(n => store.get(n)));
}
const mean = xs => xs.reduce((s, x) => s + x, 0) / (xs.length || 1);
for (const job of args) {
  const games = [];
  for (const t of await parts(job))
    for (const l of (t || "").split("\n")) if (l.startsWith('{"t":"game"')) games.push(JSON.parse(l));
  if (!games.length) { console.log(`${job}: no games yet`); continue; }
  const seats = games[0].who.length, mainSeat = g => g.who.findIndex(w => g.who.filter(x => x === w).length === 1);  // a gate seats one main against three copies of one opponent
  const wins = games.map(g => (g.winner === mainSeat(g) ? 1 : 0)), p = mean(wins), se = Math.sqrt(p * (1 - p) / games.length);
  const capped = games.filter(g => g.winner < 0).length;
  console.log(`${job}: ${games.length} games, main wins ${(100 * p).toFixed(1)}% ± ${(100 * se).toFixed(1)} (chance ${(100 / seats).toFixed(0)}%), capped ${capped}, mean ${mean(games.map(g => g.plies)).toFixed(0)} plies / ${mean(games.map(g => g.turns)).toFixed(0)} turns`);
  const bySeat = [...Array(seats).keys()].map(s => games.filter(g => mainSeat(g) === s));
  console.log(`  by seat: ${bySeat.map((gs, s) => `${s}: ${gs.length ? (100 * mean(gs.map(g => (g.winner === s ? 1 : 0)))).toFixed(0) : "-"}% of ${gs.length}`).join(", ")}`);
  console.log(`  who: ${JSON.stringify(games[0].who)}`);
}

// Chess match read (lab/chess/ch-match.mjs jobs): A's score a pair (both colours averaged) with its SE over pairs, the Elo
// difference that score means, and against an Arasan level the rating it puts A at (the level's nominal rating plus the
// difference, gambit-levels.js). Read-only.
// usage: node lab/ch-sum.mjs <job>[,<job>...] [--dir <local folder of *.jsonl, for a test>]
import fs from "node:fs";

const args = process.argv.slice(2), at = args.indexOf("--dir"), dir = at >= 0 ? args.splice(at, 2)[1] : null;
async function linesOf(id) {
  const out = [], read = t => { for (const l of t.split("\n")) if (l.startsWith("{")) out.push(JSON.parse(l)); };
  if (dir) { for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".jsonl"))) read(fs.readFileSync(`${dir}/${f}`, "utf8")); return out; }
  const { labStore } = await import("./lib.mjs"), store = await labStore();
  for (const n of (await store.list(`results/${id}/`)).filter(n => /part-\d+\.jsonl$/.test(n))) { try { read((await store.get(n)) || ""); } catch { /* a part being written */ } }
  return out;
}
const elo = s => 400 * Math.log10(Math.min(0.999, Math.max(0.001, s)) / (1 - Math.min(0.999, Math.max(0.001, s))));
for (const id of args[0].split(",")) {
  const games = await linesOf(id), by = new Map();
  for (const g of games) (by.get(g.pair) || by.set(g.pair, []).get(g.pair)).push(g);
  const xs = [...by.values()].filter(p => p.length === 2).map(p => (p[0].score + p[1].score) / 2);
  const n = xs.length, m = xs.reduce((a, b) => a + b, 0) / Math.max(1, n), se = Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, n - 1) / Math.max(1, n));
  const how = {}; for (const g of games) how[g.how] = (how[g.how] || 0) + 1;
  const g0 = games[0] || {}, rating = /\((\d+)\)/.exec(g0.b || "")?.[1];
  console.log(`${id}: ${g0.a} vs ${g0.b}: ${n} pairs, A scores ${m.toFixed(3)} ± ${se.toFixed(3)} (${((m - 0.5) / Math.max(se, 1e-9)).toFixed(1)} SE from even), Elo ${elo(m).toFixed(0)} [${elo(m - 2 * se).toFixed(0)}, ${elo(m + 2 * se).toFixed(0)}]` +
    (rating ? `; A's rating ≈ ${(Number(rating) + elo(m)).toFixed(0)}` : "") + `; ended ${JSON.stringify(how)}, mean ${(games.reduce((a, g) => a + g.plies, 0) / Math.max(1, games.length)).toFixed(0)} plies`);
}

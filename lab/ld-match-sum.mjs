// Liar's Dice gate 2's read (lab/liars/ld-match.mjs jobs): the engine's mean stakes a round against the bot with its SE over
// pairs, the spread of a pair's mean, and the pairs that spread needs for 2 SE at an effect of 0.1 stakes a round (Fable 30
// Nov 09:10Z). Read-only. usage: node lab/ld-match-sum.mjs <job>[,<job>...] [--dir <local folder>]
import fs from "node:fs";
const args = process.argv.slice(2), at = args.indexOf("--dir"), dir = at >= 0 ? args.splice(at, 2)[1] : null;
async function linesOf(id) {
  const out = [], read = t => { for (const l of t.split("\n")) if (l.startsWith("{")) out.push(JSON.parse(l)); };
  if (dir) { for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".jsonl"))) read(fs.readFileSync(`${dir}/${f}`, "utf8")); return out; }
  const { labStore } = await import("./lib.mjs"), store = await labStore();
  for (const n of (await store.list(`results/${id}/`)).filter(n => /part-\d+\.jsonl$/.test(n))) { try { read((await store.get(n)) || ""); } catch { /* being written */ } }
  return out;
}
for (const id of args[0].split(",")) {
  // a shard that threw leaves one error line and no pairs (ld-match.mjs, 3 Dec): counted and shown, never scored
  const all = await linesOf(id), failed = all.filter(p => p.error), ps = all.filter(p => !p.error), xs = ps.map(p => p.mean), n = xs.length, m = xs.reduce((a, b) => a + b, 0) / Math.max(1, n);
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, n - 1)), se = sd / Math.sqrt(Math.max(1, n));
  const stakes = {}; for (const p of ps) for (const r of p.rounds) stakes[Math.abs(r.score)] = (stakes[Math.abs(r.score)] || 0) + 1;
  const secs = ps.flatMap(p => p.rounds.map(r => r.s)), mean = secs.reduce((a, b) => a + b, 0) / Math.max(1, secs.length);
  // gate 3's exploiter (level=lbr) records its own first-decision estimate from its side; shown from the engine's, labelled
  const ests = ps.flatMap(p => p.rounds.map(r => r.est)).filter(x => typeof x === "number");
  const est = ests.length ? `; the exploiter's own p4 estimate (a loose bound) ${(-ests.reduce((a, b) => a + b, 0) / ests.length).toFixed(3)} for the engine` : "";
  console.log(`${id}: ${n} pairs, engine ${m >= 0 ? "+" : ""}${m.toFixed(3)} ± ${se.toFixed(3)} stakes a round (${(m / Math.max(se, 1e-9)).toFixed(1)} SE); a pair's spread ${sd.toFixed(3)}, so 2 SE at 0.1 needs ${Math.ceil((2 * sd / 0.1) ** 2)} pairs; rounds by stake ${JSON.stringify(stakes)}; ${mean.toFixed(0)} s a round${est}`);
  // a shard cut off without a throw (killed, timed out) leaves fewer pairs than it was asked for
  const byShard = {}; for (const q of ps) if (q.of) (byShard[q.pair.split(".")[0]] ||= { n: 0, of: q.of }).n++;
  for (const [sh, c] of Object.entries(byShard)) if (c.n < c.of) console.log(`  shard ${sh} SHORT: ${c.n} of ${c.of} pairs (kept)`);
  for (const f of failed) console.log(`  shard ${f.shard} FAILED after ${f.pairsDone} of ${f.pairsAsked} pairs, kept none: ${f.error.split("\n")[0]}`);
}

// Liar's Dice gate 2, where the stakes go (Fable 1 Dec 15:40Z): the engine's rounds against the bot split by how the round
// ended and who started it. Ends: a call (开, kai), a 劈 the bidder takes (stake 2), a 反劈 (stake 4); each by who
// challenged (the engine or the bot). Read-only. usage: node lab/ld-gate-split.mjs <job>[,<job>...] [--dir <local folder>]
import fs from "node:fs";
const args = process.argv.slice(2), at = args.indexOf("--dir"), dir = at >= 0 ? args.splice(at, 2)[1] : null;
async function linesOf(id) {
  const out = [], read = t => { for (const l of t.split("\n")) if (l.startsWith("{")) out.push(JSON.parse(l)); };
  if (dir) { for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".jsonl"))) read(fs.readFileSync(`${dir}/${f}`, "utf8")); return out; }
  const { labStore } = await import("./lib.mjs"), store = await labStore();
  for (const n of (await store.list(`results/${id}/`)).filter(n => /part-\d+\.jsonl$/.test(n))) { try { read((await store.get(n)) || ""); } catch { /* being written */ } }
  return out;
}
/** How a round ended, from its moves: the first challenge (kai or pi, and whose) and, after a pi, the bidder's answer. */
function ending(moves) {
  const ms = moves.trim().split(" "), i = ms.findIndex(m => /(^|:)(kai|pi)$/.test(m));
  if (i < 0) return "unfinished";
  const by = ms[i].startsWith("bot:") ? "bot" : "engine", what = ms[i].replace("bot:", "");
  if (what === "kai") return `${by} calls`;
  const answer = (ms[i + 1] || "").replace("bot:", "");
  return `${by} 劈s, ${answer === "fanpi" ? "反劈" : "taken"}`;
}
const pairs = (await Promise.all(args[0].split(",").map(linesOf))).flat(), rows = new Map();
const add = (k, score) => { const r = rows.get(k) || { n: 0, sum: 0, sq: 0 }; r.n++; r.sum += score; r.sq += score * score; rows.set(k, r); };
let total = 0, rounds = 0;
for (const p of pairs) for (const r of p.rounds) {
  const first = p.starter === r.engineSeat ? "engine starts" : "bot starts";
  add(`${ending(r.moves)} | ${first}`, r.score); add(ending(r.moves), r.score); add(first, r.score);
  total += r.score; rounds++;
}
console.log(`${pairs.length} pairs, ${rounds} rounds, engine ${(total / rounds).toFixed(3)} stakes a round`);
console.log("rows: rounds, share, engine's mean stakes a round (± SE), and what the row adds to the overall mean");
for (const [k, r] of [...rows].sort((a, b) => a[0].localeCompare(b[0]))) {
  const m = r.sum / r.n, se = Math.sqrt(Math.max(0, r.sq / r.n - m * m) / Math.max(1, r.n - 1));
  console.log(`  ${k.padEnd(40)} ${String(r.n).padStart(5)}  ${(100 * r.n / rounds).toFixed(1).padStart(5)}%  ${m >= 0 ? "+" : ""}${m.toFixed(3)} ± ${se.toFixed(3)}  ${(r.sum / rounds >= 0 ? "+" : "")}${(r.sum / rounds).toFixed(3)}`);
}

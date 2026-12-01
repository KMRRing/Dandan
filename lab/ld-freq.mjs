// Liar's Dice: how often each side challenges, how often its challenges win, and how often its own bids are false when
// challenged (Fable 1 Dec 21:50Z: the engine's frequencies in the gate against Hard and against itself). Reads ld-match.mjs
// records: the gate's (the bot's moves marked "bot:") and level=self's (every move the engine's). Read-only.
// usage: node lab/ld-freq.mjs <job>[,<job>...] [--dir <local folder>]
import fs from "node:fs";
import { tableCount } from "./liars/codex/boast-rules.js";
import { OPTS } from "./liars/ld-small.mjs";
const args = process.argv.slice(2), at = args.indexOf("--dir"), dir = at >= 0 ? args.splice(at, 2)[1] : null;
async function linesOf(id) {
  const out = [], read = t => { for (const l of t.split("\n")) if (l.startsWith("{")) out.push(JSON.parse(l)); };
  if (dir) { for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".jsonl"))) read(fs.readFileSync(`${dir}/${f}`, "utf8")); return out; }
  const { labStore } = await import("./lib.mjs"), store = await labStore();
  for (const n of (await store.list(`results/${id}/`)).filter(n => /part-\d+\.jsonl$/.test(n))) { try { read((await store.get(n)) || ""); } catch { /* being written */ } }
  return out;
}
const BID = /^(\d+)([zw])(\d)$/;
for (const id of args[0].split(",")) {
  const t = {}, side = k => (t[k] ??= { moves: 0, bids: 0, calls: 0, callsWon: 0, pis: 0, pisWon: 0, challenged: 0, challengedFalse: 0 });
  for (const p of await linesOf(id)) {
    const cups = p.deal.map(d => [...d].map(Number));
    for (const r of p.rounds) {
      let last = null, lastBy = null;
      for (const raw of r.moves.trim().split(" ")) {
        const by = raw.startsWith("bot:") ? "bot" : "engine", m = raw.replace("bot:", ""), s = side(by);
        s.moves++;
        const b = BID.exec(m);
        if (b) { last = { n: Number(b[1]), z: b[2] === "z", f: Number(b[3]) }; lastBy = by; s.bids++; continue; }
        if ((m === "kai" || m === "pi") && last) {
          const falseBid = tableCount(cups, last, OPTS) < last.n;
          if (m === "kai") { s.calls++; s.callsWon += falseBid; } else { s.pis++; s.pisWon += falseBid; }
          side(lastBy).challenged++; side(lastBy).challengedFalse += falseBid;
        }
      }
    }
  }
  console.log(`${id}:`);
  for (const [k, s] of Object.entries(t)) {
    const pc = (a, b) => (b ? `${(100 * a / b).toFixed(1)}%` : "-");
    console.log(`  ${k.padEnd(6)} ${s.moves} moves: calls ${pc(s.calls, s.moves)} of moves (won ${pc(s.callsWon, s.calls)}), 劈 ${pc(s.pis, s.moves)} (won ${pc(s.pisWon, s.pis)}); its bids challenged ${s.challenged}, false ${pc(s.challengedFalse, s.challenged)}`);
  }
}

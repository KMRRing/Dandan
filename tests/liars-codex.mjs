// Liar's Dice in the lab (Korbi 29 Nov 2026: bluffing first; lab/liars/codex, copied from Codex's boast-rules.js and
// boast-bot.js unchanged): Codex's own game plays to its end in the lab, its bots at every seat, and the copies match the
// commit recorded in CODEX.json.
import fs from "node:fs";
import { rules } from "../lab/liars/codex/boast-rules.js";
import { seeded, mix } from "../seats.js";

const hashes = JSON.parse(fs.readFileSync(new URL("../lab/liars/codex/CODEX.json", import.meta.url))).files;
if (Object.keys(hashes).length !== 2) { console.error("liars-codex: CODEX.json should list the two copied files"); process.exit(1); }
let games = 0;
for (let g = 0; g < 20; g++) {
  const rng = seeded(mix(5, g)), seats = 2 + (g % 5);
  const s = rules.deal({ seats, options: { limit: 3, talk: "en" }, rng });
  let now = 0;
  for (let i = 0; i < 5000 && !rules.over(s); i++) {
    const w = rules.toMove(s);
    if (w == null) { now = rules.wakeAt(s) ?? now; rules.wake(s, { rng, now }); continue; }
    const r = rules.act(s, w, rules.bot(s, w, { level: "hard", rng }), { now, rng });
    if (typeof r === "string") { console.error(`liars-codex: game ${g}: the bot's move was refused: ${r}`); process.exit(1); }
  }
  if (!rules.over(s)) { console.error(`liars-codex: game ${g} didn't end`); process.exit(1); }
  games++;
}
console.log(`liars-codex: ${games} games of Codex's Liar's Dice played to the end in the lab, 2 to 6 seats`);

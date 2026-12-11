// Mahjong per-seat skill split (Fable 11 Dec 08:48Z): before more training changes, find what the learner does worse than
// the bots it sits with. From a gate's result lines: per player (learner vs each opponent kind, every seat pooled) the win
// rate, self-draw share, deal-in rate (discarding the winning tile, so paying alone), average win and deal-in amounts,
// the draw rate, and mean pay. The rules' own fields only: riichi and calls aren't in the result lines.
// usage: node lab/mj-seat-stats.mjs dir:<results dir> [dir:<another gate> ...]
import fs from "node:fs";
import path from "node:path";

for (const arg of process.argv.slice(2)) {
  const dir = arg.replace(/^dir:/, ""), by = new Map();
  let hands = 0, draws = 0;
  const stat = k => by.get(k) ?? by.set(k, { seats: 0, wins: 0, self: 0, winPay: 0, dealIns: 0, dealInPay: 0, pay: 0 }).get(k);
  for (const f of fs.readdirSync(dir, { recursive: true }).filter(f => f.endsWith(".jsonl")))
    for (const l of fs.readFileSync(path.join(dir, f), "utf8").split("\n")) {
      if (!l.includes('"t":"game"')) continue;
      const g = JSON.parse(l);
      hands++;
      if (g.kind === "draw") draws++;
      const self = g.how === "self" || g.how === "flowers";
      g.who.forEach((name, i) => {
        const s = stat(g.learner?.[i] ? "learner" : name);
        s.seats++; s.pay += g.pay[i];
        if (g.kind === "win" && g.winner === i) { s.wins++; s.winPay += g.pay[i]; if (self) s.self++; }
        if (g.kind === "win" && !self && g.pay[i] < 0) { s.dealIns++; s.dealInPay += g.pay[i]; }   // a discard win: the discarder pays alone
      });
    }
  const pct = (a, b) => b ? `${(100 * a / b).toFixed(1)}%` : "-", avg = (a, b) => b ? (a / b).toFixed(1) : "-";
  console.log(`${dir}: ${hands} hands, ${pct(draws, hands)} drawn`);
  for (const [k, s] of by)
    console.log(`  ${k.padEnd(28)} seats ${s.seats}: win ${pct(s.wins, s.seats)} (self-drawn ${pct(s.self, s.wins)}, avg +${avg(s.winPay, s.wins)}), ` +
      `deal-in ${pct(s.dealIns, s.seats)} (avg ${avg(s.dealInPay, s.dealIns)}), mean pay ${avg(s.pay, s.seats)} a hand`);
}

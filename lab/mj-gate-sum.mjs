// A Mahjong gate's summary (lab/mahjong/mj-rollout.mjs game lines): the main's mean pay a hand, in units of the smallest
// legal win (32), with its SE, by seat, and the win and draw shares. Zero-sum, so an even main is 0. Read-only.
// usage: node lab/mj-gate-sum.mjs <job> [<job> ...]
import { labStore } from "./lib.mjs";

const store = await labStore();
const mean = xs => xs.reduce((s, x) => s + x, 0) / (xs.length || 1);
const se = xs => { const m = mean(xs); return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, xs.length - 1) / (xs.length || 1)); };
for (const job of process.argv.slice(2)) {
  const hands = [];
  for (const n of (await store.list(`results/${job}/`)).filter(n => /part-\d+\.jsonl$/.test(n)))
    for (const l of ((await store.get(n)) || "").split("\n")) if (l.startsWith('{"t":"game"')) hands.push(JSON.parse(l));
  if (!hands.length) { console.log(`${job}: no hands yet`); continue; }
  // a gate seats one main against three copies of one opponent: the main is the entry that appears once
  const mainSeat = h => h.who.findIndex(w => h.who.filter(x => x === w).length === 1);
  const pay = hands.map(h => h.pay[mainSeat(h)] / 32), seats = hands[0].who.length;
  console.log(`${job}: ${hands.length} hands, main's pay ${mean(pay).toFixed(3)} ± ${se(pay).toFixed(3)} a hand (x32), wins ${(100 * mean(pay.map(p => (p > 0 ? 1 : 0)))).toFixed(1)}%, drawn hands ${(100 * mean(hands.map(h => (h.pay.every(p => p === 0) ? 1 : 0)))).toFixed(1)}%`);
  console.log(`  by seat: ${[...Array(seats).keys()].map(s => { const p = hands.filter(h => mainSeat(h) === s).map(h => h.pay[s] / 32); return `${s}: ${p.length ? mean(p).toFixed(2) : "-"} (${p.length})`; }).join(", ")}`);
  console.log(`  who: ${JSON.stringify(hands[0].who)}`);
}

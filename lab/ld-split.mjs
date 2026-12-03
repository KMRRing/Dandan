// Where Liar's Dice match rounds are won and lost (Fable 3 Dec 20:35Z: locate Hard's 0.25 from games already played):
// every round of the named ld-match jobs is put down to the challenge that ended it, with who called, how (开 or 劈, and
// the bidder's answer to 劈) and how far the challenged bid sat above the dice the table should hold (bid count minus
// expected count, expected = dice in play × 1/3, or × 1/6 for a bid of ones or one made 斋, without ones wild). Per bucket:
// rounds, the engine's stakes per round over all rounds (so buckets add up to the match's mean), how often the challenged
// bid was true. Also by the engine's opening bid and by round length. Read-only.
// usage: node lab/ld-split.mjs <job>[,<job>...] [--dir <local folder>]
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
const BID = /^(\d+)([zw])(\d)$/, bidOf = k => { const [, n, z, f] = BID.exec(k); return { n: +n, f: +f, z: z === "z" || f === "1" }; };
const bin = x => (x <= -2 ? "≤-2" : x >= 3 ? "≥+3" : (x > 0 ? "+" : "") + x);
const ORDER = ["≤-2", "-1", "0", "+1", "+2", "≥+3"];

const belief = {};
const pairs = (await Promise.all(args[0].split(",").map(linesOf))).flat().filter(p => !p.error && p.rounds);
const total = pairs.reduce((s, p) => s + p.rounds.length, 0), table = {};
const add = (group, key, score, held) => {
  const t = (table[group] ||= {}), c = (t[key] ||= { n: 0, sum: 0, held: 0, called: 0 });
  c.n++; c.sum += score;
  if (held !== null) { c.called++; c.held += held ? 1 : 0; }
};
for (const p of pairs) for (const r of p.rounds) {
  const cups = p.deal.map(c => c.split("").map(Number)), dice = cups[0].length + cups[1].length;
  const toks = r.moves.split(" ").map(t => ({ bot: t.startsWith("bot:"), m: t.replace(/^bot:/, "") }));
  const ci = toks.findIndex(t => t.m === "kai" || t.m === "pi"), bids = toks.slice(0, ci).filter(t => BID.test(t.m));
  const call = toks[ci], last = bids[bids.length - 1], bid = bidOf(last.m), answer = toks[ci + 1]?.m;
  const held = tableCount(cups, { ...bid, z: bid.z }, OPTS) >= bid.n;
  const excess = Math.round(bid.n - dice * (bid.z ? 1 / 6 : 1 / 3));
  const how = call.m === "kai" ? "开" : `劈→${answer === "fanpi" ? "反劈" : "take"}`;
  add(`${call.bot ? "Hard calls the engine's bid" : "the engine calls Hard's bid"}, by excess`, `${bin(excess)} ${how}`, r.score, held);
  add("who called, how", `${call.bot ? "Hard" : "engine"} ${how}`, r.score, held);
  if (!bids[0].bot) add("the engine's opening bid, by excess", bin(Math.round(bidOf(bids[0].m).n - dice * (bidOf(bids[0].m).z ? 1 / 6 : 1 / 3))), r.score, null);
  add("round length (bids)", bids.length >= 7 ? "≥7" : String(bids.length), r.score, null);
  // the engine's belief at its call (ld-match's bel, one entry a decision of the engine's, 3 Dec on)
  if (r.bel && !call.bot) {
    const mine = toks.slice(0, ci + 1).filter(t => !t.bot).length - 1, b = r.bel[mine];
    if (typeof b === "number") { const c = (belief[`${bin(excess)} ${how.slice(0, 1)}`] ||= { n: 0, b: 0, held: 0 }); c.n++; c.b += b; c.held += held ? 1 : 0; }
  }
}
console.log(`ld-split ${args[0]}: ${pairs.length} pairs, ${total} rounds; engine ${(pairs.reduce((s, p) => s + p.rounds.reduce((a, r) => a + r.score, 0), 0) / total).toFixed(3)} stakes a round`);
for (const [group, t] of Object.entries(table)) {
  console.log(`  ${group}:`);
  const keys = Object.keys(t).sort((x, y) => (ORDER.indexOf(x.split(" ")[0]) - ORDER.indexOf(y.split(" ")[0])) || x.localeCompare(y));
  for (const k of keys) {
    const c = t[k], heldPart = c.called ? `, bid true ${(100 * c.held / c.called).toFixed(0)}%` : "";
    console.log(`    ${k.padEnd(16)} ${String(c.n).padStart(5)} rounds (${(100 * c.n / total).toFixed(1).padStart(4)}%)  engine ${(c.sum / total >= 0 ? "+" : "") + (c.sum / total).toFixed(3)} a round overall, ${(c.sum / c.n >= 0 ? "+" : "") + (c.sum / c.n).toFixed(2)} each${heldPart}`);
  }
}
if (Object.keys(belief).length) {
  console.log("  the engine's calls: its belief that the bid was true, against how often it was");
  for (const k of Object.keys(belief).sort((x, y) => ORDER.indexOf(x.split(" ")[0]) - ORDER.indexOf(y.split(" ")[0]) || x.localeCompare(y))) {
    const c = belief[k];
    console.log(`    ${k.padEnd(8)} ${String(c.n).padStart(5)} calls  believed true ${(100 * c.b / c.n).toFixed(0).padStart(3)}%  was true ${(100 * c.held / c.n).toFixed(0).padStart(3)}%`);
  }
}

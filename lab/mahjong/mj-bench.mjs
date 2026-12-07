// Mahjong bench (Korbi 7 Dec 10:27 local: Mahjong is the lab's fourth project). Codex's Hong Kong mahjong (hong-engine.js,
// hong-bot.js, copied unchanged from Crates; see README) at a table of four, scored by duplicate deals: each wall is
// played once with the baseline in all four seats, then four times with the candidate in one seat and the baseline in the
// other three. The candidate's edge at a seat is its payment there minus the baseline's in the same seat on the same wall,
// so the deal's luck cancels and only the decisions differ. A bot is "hard", "medium" or "easy", optionally with knobs of
// hong-bot's TUNE after a colon: "hard:defence=0.5,claimBonus=0.6"; "random", a legal action at random (the floor, Fable 7 Dec
// 09:36Z); or a value net, "net:<file>" (mj-net.mjs). The candidate's bot draws its own randomness (its seed salted), so
// A=hard against B=hard measures the bench's noise: what 1,000 deals can tell apart.
// usage: node lab/mahjong/mj-bench.mjs <shard> <shards> <out> <deals> <first seed> A=<candidate> [B=hard] [minFan=3]
import fs from "node:fs";
import { deal, act, waitingOn, legal, DEFAULTS } from "./hong-engine.js";
import { decide } from "./hong-bot.js";
import { netPolicy } from "./mj-net.mjs";
import { features } from "./mj-data.mjs";

const [shard, , out, deals, seed0] = process.argv.slice(2), args = process.argv.slice(7);
const opt = (k, d) => args.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const opts = { ...DEFAULTS, minFan: Number(opt("minFan", DEFAULTS.minFan)) };

/** "hard:defence=0.5,near=1" → decide()'s options. */
function bot(spec, salt) {
  if (spec === "random") return { random: true };
  if (spec.startsWith("net:")) return { net: netPolicy(JSON.parse(fs.readFileSync(spec.slice(4), "utf8")), features) };
  const [skill, knobs = ""] = spec.split(":");
  const tune = Object.fromEntries(knobs.split(",").filter(Boolean).map(kv => { const [k, v] = kv.split("="); return [k, Number(v)]; }));
  return { skill, tune, salt };
}
const A = bot(opt("A", "hard"), 0x9e3779b9), B = bot(opt("B", "hard"), 0);

/** One hand on the wall `seed` with `players[seat]`; each seat's payment (a hand that runs dry pays nothing). */
function hand(seed, players) {
  const s = deal({ seed, dealer: 0, opts });
  let r = (seed ^ 0x2545f491) >>> 0;
  const rand = () => ((r = (r * 1103515245 + 12345) >>> 0) / 4294967296);
  let steps = 0;
  while (s.phase !== "over") {
    if (++steps > 2000) throw new Error(`hand ${seed} did not end`);
    const seat = waitingOn(s)[0], p = players[seat];
    const d = p.random ? { action: (o => o[Math.floor(rand() * o.length)])(legal(s, seat)) }
      : p.net ? p.net(s, seat) : decide(s, seat, { skill: p.skill, tune: p.tune, seed: (seed ^ p.salt) >>> 0 });
    act(s, seat, d.action);
  }
  return s.result.pay;
}

fs.writeFileSync(out, "");
const t0 = Date.now();
for (let i = 0; i < Number(deals); i++) {
  const seed = (Number(seed0) * 7919 + Number(shard) * 100003 + i) >>> 0;
  const base = hand(seed, [B, B, B, B]), edge = [];
  for (let seat = 0; seat < 4; seat++) edge.push(hand(seed, [0, 1, 2, 3].map(s => (s === seat ? A : B)))[seat] - base[seat]);
  fs.appendFileSync(out, JSON.stringify({ seed, base, edge, mean: edge.reduce((a, b) => a + b, 0) / 4 }) + "\n");
}
const secs = (Date.now() - t0) / 1000;
console.log(`mj-bench shard ${shard}: ${deals} deals (${5 * deals} hands) in ${secs.toFixed(0)} s, ${((5 * deals) / secs).toFixed(1)} hands/s on one core, ${opt("A", "hard")} against ${opt("B", "hard")}`);

// Mahjong value-net data (Korbi 7 Dec: Mahjong is the lab's fourth project). The learned bot starts as an afterstate
// value net: from what a seat sees just after its own discard, the payment it will get when the hand ends; the bot then
// discards to the afterstate it values most, and each generation's play makes the next generation's data (approximate
// policy iteration by self-play; no human game logs). This plays hands with a policy (Codex's hard bot, or a value net
// with net=), each discard random with chance `explore`, and keeps `per` of each seat's discards a hand at random: the
// seat's view after the discard (features below) and, once the hand ends, that seat's payment.
// Features, all from what the seat sees (hong-bot.js view): ten blocks of 34 tile counts as digits 0-4 (own concealed,
// own melds, own river, each other seat's melds and river in turn order, the unseen copies), then numbers: wall left,
// own wind, round wind, flowers per seat in turn order, the others' concealed tile counts, own shanten (tiles from ready,
// derived from the hand), and the hand's own calls count.
// usage: node lab/mahjong/mj-data.mjs <shard> <shards> <out> <hands> <first seed> [net=<value net>] [explore=0.1] [per=2]
import fs from "node:fs";
import { deal, act, waitingOn, legal, DEFAULTS, windOf, wallLeft } from "./hong-engine.js";
import { decide, view, shanten } from "./hong-bot.js";
import { netPolicy } from "./mj-net.mjs";

const meldTiles = m => (m.t === "chow" ? [m.k, m.k + 1, m.k + 2] : m.t === "kong" ? [m.k, m.k, m.k, m.k] : [m.k, m.k, m.k]);
const count = tiles => { const c = new Array(34).fill(0); for (const k of tiles) if (k < 34) c[k]++; return c; };

/** The seat's view as features: { d: 340 count digits, n: numbers }. */
export function features(state, seat) {
  const v = view(state, seat), order = [1, 2, 3].map(i => (seat + i) % 4), S = state.seats;
  const river = s => count(S[s].river.filter(d => d.by === undefined).map(d => d.k)), melds = s => count(S[s].melds.flatMap(meldTiles));
  const blocks = [count(S[seat].hand), melds(seat), river(seat), ...order.flatMap(o => [melds(o), river(o)]), v.unseen];
  return {
    d: blocks.map(b => b.map(n => Math.min(4, n)).join("")).join(""),
    n: [wallLeft(state), windOf(state, seat), state.round, ...[seat, ...order].map(s => S[s].flowers.length), ...order.map(o => S[o].hand.length), shanten(count(S[seat].hand), S[seat].melds.length), S[seat].melds.length],
  };
}

const programRun = /mj-data\.mjs$/.test(process.argv[1] ?? "");
if (programRun) {
  const [shard, , out, hands, seed0] = process.argv.slice(2), args = process.argv.slice(7);
  const opt = (k, d) => args.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
  const explore = Number(opt("explore", 0.1)), per = Number(opt("per", 2)), net = opt("net", "") && netPolicy(JSON.parse(fs.readFileSync(opt("net"), "utf8")), features);
  let r = (Number(seed0) * 7919 + Number(shard) * 104729) >>> 0;
  const rand = () => ((r = (r * 1103515245 + 12345) >>> 0) / 4294967296);
  fs.writeFileSync(out, "");
  const t0 = Date.now();
  let rows = 0;
  for (let i = 0; i < Number(hands); i++) {
    const seed = (Number(seed0) * 7919 + Number(shard) * 100003 + i) >>> 0, s = deal({ seed, dealer: i % 4, opts: DEFAULTS }), kept = [[], [], [], []];
    let steps = 0;
    while (s.phase !== "over" && ++steps < 2000) {
      const seat = waitingOn(s)[0];
      let a = (net ? net(s, seat) : decide(s, seat, { seed }))?.action ?? decide(s, seat, { seed }).action;
      if (a.t === "discard" && rand() < explore) { const ds = legal(s, seat).filter(x => x.t === "discard"); a = ds[Math.floor(rand() * ds.length)]; }
      act(s, seat, a);
      if (a.t === "discard") kept[seat].push(features(s, seat));
    }
    if (s.phase !== "over") continue;
    for (let seat = 0; seat < 4; seat++) {
      const k = kept[seat];
      for (let j = 0; j < Math.min(per, k.length); j++) { const x = k.splice(Math.floor(rand() * k.length), 1)[0]; fs.appendFileSync(out, JSON.stringify({ ...x, y: s.result.pay[seat] }) + "\n"); rows++; }
    }
  }
  console.log(`mj-data shard ${shard}: ${hands} hands, ${rows} rows in ${((Date.now() - t0) / 1000).toFixed(0)} s (${net ? "value net" : "hard bot"}, explore ${explore})`);
}

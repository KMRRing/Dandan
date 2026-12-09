// Liar's Dice's gate 2 (Fable 28 Nov 2026 23:05Z, 30 Nov 09:10Z): the engine against Codex's boast-bot at a level, on
// Codex's rules (boast-rules DEFAULTS: 劈 on, 包 and 散 off, the lab's OPTS), in paired rounds: one deal of dice played twice
// from the same opening seat, the engine and the bot swapping cups, so the deal's luck cancels. Scored in stakes a round
// from the engine's side (the loser of a round loses its stake in lives). Each line a pair: both rounds and their mean.
// Codex's bot assumes five dice a cup (it bids up to 10 at two seats), so the match is for Codex's size, 5×5.
// level=self plays the engine against itself on the same deals (Fable 1 Dec 21:50Z: its frequencies against the gate's).
// level=lbr is gate 3's exploiter (Fable 2 Dec 08:00Z): at its decisions it weighs every legal move (full width) by its
// value if both seats then play the blueprint, over the engine's public range at that point, and plays the best; it is
// scored against the real engine. Each round also records its own estimate at its first decision (est), a loose bound.
// level=lbr2 (Fable 2 Dec 14:05Z, if lbr can't beat Hard): the same full-width p4 look-ahead, then its best `rerank` moves
// (8) re-valued with the engine's real re-solve of its next move (at `lpasses`, 10) and p4 after that.
// usage: node lab/liars/ld-match.mjs <shard> <shards> <out> <pairs> <first seed> [a=5] [b=5] [level=hard|self|lbr|lbr2|xq net=<exploiter>] [blueprint=uniform] [passes=30] [top=0] [bare=1: the blueprint alone, no re-solve]
//        [vnet=<value net> depth=2: the engine re-solves with that net at its cuts] [exact=50000 exactiters=200: and solves to the end once the subtree is under that many nodes; absent: 0, but 3v3's 5000, its cost's limit (Fable 9 Dec, ld-cost.mjs)] [plain=1: that exact solve without the gadget (Fable 8 Dec 18:03Z)] [level=engine r…: against a second engine; with rblueprint=<policy net> and no rvnet that is Modicum, e.g. 3v3's pass-bar opponent rblueprint=lab/liars/nets/3v3-p3.json rtop=8]
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

if (!process.execArgv.some(x => x.startsWith("--max-old-space-size"))) {      // 5×5 needs more heap than Node's default
  const r = spawnSync(process.execPath, ["--max-old-space-size=6000", fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
const { makePlayer } = await import("./ld-round.mjs");
const { roll, tableCount } = await import("./codex/boast-rules.js");
const { OPTS } = await import("./ld-small.mjs");
const { seeded, mix } = await import("../../seats.js");

const [shard, , out, pairs, seed0] = process.argv.slice(2), opt = (k, d) => { const x = process.argv.find(y => y.startsWith(`${k}=`)); return x ? x.slice(k.length + 1) : d; };
const a = Number(opt("a", 5)), b = Number(opt("b", 5)), level = opt("level", "hard");
// Codex's own bot plays 5×5 only (it rolls five dice a cup and bids up to 10); smaller games take the lab's sized copy, the
// one ld-small.mjs's exact reads use (3 Dec: below 5×5 the five-dice bot bid past the table's dice and the rounds threw)
// 3v3's exact solves stop at 5k nodes (Fable 9 Dec, ld-cost.mjs: the subtrees past that are most of the tree). Elsewhere none unless
// asked, as before: the early queue's vnet-only runs must stay what they were.
const EXACT_DEFAULT = { "3v3": 5000 };
const { botMove } = await import(a === 5 && b === 5 ? "./codex/boast-bot.js" : "./ld-bot.js");
const player = makePlayer({ a, b, blueprint: opt("blueprint", "uniform"), passes: Number(opt("passes", 30)), top: Number(opt("top", 0)), bare: opt("bare", "") === "1", net: opt("vnet", ""), depth: Number(opt("depth", 2)), exact: Number(opt("exact", EXACT_DEFAULT[`${a}v${b}`] ?? 0)), exactIters: Number(opt("exactiters", 200)), exactPlain: opt("plain", "") === "1" });
// level=engine (Fable 7 Dec 01:28Z): head-to-head against a second engine (r-prefixed options: rblueprint, rpasses, rtop,
// rvnet, rdepth), stepped in lockstep: it re-solves every decision with its own ranges and protected values, as it would at
// the table, and plays its own seat's moves from its own strategy
const rival = level === "engine" ? makePlayer({ a, b, blueprint: opt("rblueprint", opt("blueprint", "uniform")), passes: Number(opt("rpasses", opt("passes", 30))), top: Number(opt("rtop", opt("top", 0))), net: opt("rvnet", ""), depth: Number(opt("rdepth", 2)) }) : null;
function rivalTurn() {
  let ranges = null, protect = null, prev = null;
  return (n, h, rng) => {
    ranges ??= rival.H.map(hs => hs.map(() => 1));
    if (prev) {
      const act = prev.n.kids.indexOf(n), r = ranges[prev.n.who].map((x, i) => x * prev.s[i][act]);
      ranges[prev.n.who] = r.some(x => x > 0) ? r : r.map(() => 1);
      protect = prev.next[act] ?? null;
    }
    const { strategy: s, next } = rival.resolveAt(n, ranges, protect);
    prev = { n, s, next };
    if (h === null) return null;
    let x = rng(), i = 0; for (; i < s[h].length - 1 && (x -= s[h][i]) > 0; i++);
    return i;
  };
}
const bidKey = x => `${x.n}${x.z ? "z" : "w"}${x.f}`, BID = /^(\d+)([zw])(\d)$/;

/** Codex's bot's move at a node of the lab's tree: its state rebuilt from the node's history, its move as the node's action. */
function botAt(n, cups, botSeat, starter, rng) {
  const bids = n.hist.trim().split(" ").filter(x => BID.test(x)).map((x, i) => { const [, c, z, f] = BID.exec(x); return { n: Number(c), z: z === "z", f: Number(f), s: (starter + i) % 2 }; });
  const state = { seats: 2, opts: OPTS, dice: cups, bids, cups: [0, 0], step: n.afterPi ? "pi" : "bid", turn: n.who, round: 1, log: [], cap: a + b, ...(n.afterPi ? { pi: { by: 1 - n.who } } : {}) };
  const m = botMove(state, botSeat, { level, rng });
  const key = m.t === "bid" ? bidKey({ n: m.n, f: m.f, z: m.f === 1 || !!m.z }) : m.t, i = n.acts.indexOf(key);
  if (i < 0) throw new Error(`the bot's ${key} isn't legal at '${n.hist}' (${n.acts.join(" ")})`);
  return i;
}
/** Gate 3's exploiter at its node `n`, holding hand index `h`: every legal move valued as if both seats then play the
 *  blueprint, over the engine's public range here; the best move's index. Its value at the round's first such decision is
 *  kept as the exploiter's own estimate (stakes a round, its side). */
let est = null;
function exploit(n, h, ranges) {
  const x = n.who, e = 1 - x, nJ = player.H[1].length, post = ranges[e].map((r, j) => r * player.H[e][j].p);
  const tot = post.reduce((s, v) => s + v, 0);
  let best = 0, bestQ = -Infinity;
  n.kids.forEach((k, a) => {
    const M = player.continuation(k);
    let q = 0;
    for (let j = 0; j < post.length; j++) q += post[j] * (x === 0 ? M[h * nJ + j] : -M[j * nJ + h]);
    if (q > bestQ) { bestQ = q; best = a; }
  });
  if (est === null) est = bestQ / tot;
  return best;
}
/** lbr2: p4's look-ahead over every move, then the best `rerank` re-valued through the engine's own next re-solve. */
const rerank = Number(opt("rerank", 8)), lpasses = Number(opt("lpasses", 10));
function exploit2(n, h, ranges, strategy, next) {
  const x = n.who, e = 1 - x, H = player.H, nJ = H[1].length, post = ranges[e].map((r, j) => r * H[e][j].p);
  const tot = post.reduce((s, v) => s + v, 0), mine = (M, i, j) => (x === 0 ? M[i * nJ + j] : -M[j * nJ + i]);
  const q0 = n.kids.map(k => { const M = player.continuation(k); let q = 0; for (let j = 0; j < post.length; j++) q += post[j] * mine(M, h, j); return q; });
  const order = q0.map((q, a) => a).sort((a, b) => q0[b] - q0[a]).slice(0, rerank);
  let best = order[0], bestQ = q0[order[0]];
  for (const a of order) {
    const k = n.kids[a];
    if (k.leaf) { if (q0[a] > bestQ) { bestQ = q0[a]; best = a; } continue; }
    // the engine's view after my move: my range reweighted by its re-solve at n (as a round does), its protected values
    const rs = ranges.map((r, s) => { if (s !== x) return r; const w = r.map((v, i) => v * strategy[i][a]); return w.some(v => v > 0) ? w : r.map(() => 1); });
    const { strategy: se } = player.resolveAt(k, rs, next[a], lpasses);
    let q = 0;
    for (let j = 0; j < post.length; j++) {
      if (!post[j]) continue;
      let v = 0;
      k.kids.forEach((kk, b) => { if (se[j][b]) v += se[j][b] * mine(player.continuation(kk), h, j); });
      q += post[j] * v;
    }
    if (q > bestQ) { bestQ = q; best = a; }
  }
  if (est === null) est = bestQ / tot;
  return best;
}
// level=xq (Fable 3 Dec 10:25Z): a trained exploiter (ld-xq.mjs, net=<file>) against the real engine, reading the engine's
// range from its public moves as gate 3's exploiters do
const xq = level === "xq" ? (await import("./ld-xq.mjs")).exploiterFrom(JSON.parse(fs.readFileSync(opt("net"), "utf8")), player.H) : null;
// what the engine believes at each of its decisions (Fable 3 Dec 22:35Z): the chance the bid on the table is true, from its
// own cup and the other seat's range as the re-solve holds it; null before any bid. Compared with how often it is true.
const beliefOf = (n, cups, ranges) => {
  const last = n.hist.trim().split(" ").filter(k => /^\d+[zw]\d$/.test(k)).pop();
  if (!last) return null;
  const [, c, z, f] = /^(\d+)([zw])(\d)$/.exec(last), bid = { n: +c, f: +f, z: z === "z" || f === "1" }, me = n.who, Hs = player.H[1 - me];
  let all = 0, held = 0;
  Hs.forEach((h, i) => {
    const w = ranges[1 - me][i] * h.p;
    if (!w) return;
    const table = me === 0 ? [cups[0], h.dice] : [h.dice, cups[1]];
    all += w; if (tableCount(table, bid, OPTS) >= bid.n) held += w;
  });
  return all > 0 ? +(held / all).toFixed(3) : null;
};
const engineScore = (leaf, cups, engineSeat) => {
  const held = tableCount(cups, leaf.bid, OPTS) >= leaf.bid.n, loser = held ? leaf.challenger : leaf.bid.s;
  return loser === engineSeat ? -leaf.stake : leaf.stake;
};

fs.writeFileSync(out, "");
// deals from their own stream (3 Dec): drawn from the play's stream, every pair after a shard's first depended on how the
// earlier rounds were played, so two levels on one seed shared only each shard's first deal
const dealRng = seeded(mix(Number(seed0), Number(shard))), rng = seeded(mix(Number(seed0) + 7, Number(shard)));
// a shard that throws keeps no pairs, only the error (Fable 3 Dec 13:35Z): the worker records any exit as done, and a
// part file with fewer pairs than asked was read as a whole shard
let p = 0;
try {
  for (; p < Number(pairs); p++) {
    const deal = [roll(dealRng, OPTS).slice(0, a), roll(dealRng, OPTS).slice(0, b)], starter = p % 2, rounds = [];
    for (const engineSeat of [0, 1]) {
      est = null;
      const t0 = Date.now(), botRng = seeded(mix(Number(seed0) + 1, Number(shard) * 1000 + p));   // the bot's dice-free randomness, the same in both rounds
      const bel = [];
      const turn = rival && rivalTurn();
      const { steps, leaf } = player.round(rng, starter, null, { cups: deal, choose: (n, _s, h, cups, ranges, next) => rival ? (n.who === engineSeat ? (bel.push(beliefOf(n, cups, ranges)), turn(n, null, rng)) : turn(n, h, rng)) : (n.who === engineSeat || level === "self" ? (n.who === engineSeat && bel.push(beliefOf(n, cups, ranges)), null) : level === "lbr" ? exploit(n, h, ranges) : level === "lbr2" ? exploit2(n, h, ranges, _s, next) : xq ? xq(n, h, ranges[1 - n.who], starter) : botAt(n, cups, n.who, starter, botRng)) });
      rounds.push({ engineSeat, score: engineScore(leaf, deal, engineSeat), moves: steps.map(s => (s.outside ? `bot:${s.act}` : s.act)).join(" "), who: steps.map(s => s.who).join(""), bel, s: Math.round((Date.now() - t0) / 1000), ...(level.startsWith("lbr") ? { est: est === null ? null : +est.toFixed(4) } : {}) });
    }
    fs.appendFileSync(out, JSON.stringify({ pair: `${shard}.${p}`, of: Number(pairs), deal: deal.map(d => d.join("")), starter, rounds, mean: (rounds[0].score + rounds[1].score) / 2 }) + "\n");
  }
} catch (e) {
  fs.writeFileSync(out, JSON.stringify({ error: String(e && e.stack || e).slice(0, 2000), shard: Number(shard), pairsAsked: Number(pairs), pairsDone: p }) + "\n");
  console.error(e);
  process.exit(1);
}

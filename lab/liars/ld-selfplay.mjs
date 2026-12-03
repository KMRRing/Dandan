// Liar's Dice self-play at Codex's sizes, one fleet shard (Fable 30 Nov 11:15Z: 5×5 iteration 1, full width, uniform
// blueprint): `rounds` rounds of the engine against itself (ld-round.mjs), each decision written as the policy net's data
// (ld-policy.mjs's format: the public state's input, the legal actions, the mover's range as chances, its strategy per
// hand). At 5×5 a decision's rows are 252 hands × up to about 100 actions, so hands the mover can't hold here (chance
// under 1e-5) are left out and probabilities are kept to 3 places, zeros dropped ("p" is then {hand: {action: prob}}).
// xq=<exploiter net> (Fable 3 Dec 18:30Z, the exploiter in the loop, NFSP-style): one seat a round (alternating) plays the
// trained exploiter (ld-xq.mjs) instead of the engine's own move, so the data covers the states the exploiter steers to; the
// engine still re-solves every turn and its strategy is what's written. Each row also carries the bidding so far (hx).
// usage: node lab/liars/ld-selfplay.mjs <shard> <shards> <out> <rounds> <first seed> [a=5] [b=5] [blueprint=uniform] [passes=30] [top=0] [xq=<net>]
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// 5×5's matrices need more heap than Node's default: run again with room (the worker starts scripts plainly)
if (!process.execArgv.some(x => x.startsWith("--max-old-space-size"))) {
  const r = spawnSync(process.execPath, ["--max-old-space-size=6000", fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
const { makePlayer } = await import("./ld-round.mjs");
const { bidIndex, inputOf, historyOf } = await import("./ld-value.mjs");
const { actionList } = await import("./ld-policy.mjs");
const { lazyTree } = await import("./ld-engine.mjs");
const { seeded, mix } = await import("../../seats.js");

const [shard, , out, rounds, seed0] = process.argv.slice(2), opt = (k, d) => { const x = process.argv.find(y => y.startsWith(`${k}=`)); return x ? x.slice(k.length + 1) : d; };
const a = Number(opt("a", 5)), b = Number(opt("b", 5));
const player = makePlayer({ a, b, blueprint: opt("blueprint", "uniform"), passes: Number(opt("passes", 30)), top: Number(opt("top", 0)) }), H = player.H;
// the bids of the round, in the net's fixed order: every bid the cap allows (from the lazy tree's opening)
const bids = bidIndex([{ root: { acts: lazyTree(a, b, 0).root.acts, kids: [] } }]), acts = actionList(bids);
fs.writeFileSync(out, JSON.stringify({ bids, actions: acts, hands: H.map(h => h.map(x => x.key)) }) + "\n");
const rng = seeded(mix(Number(seed0), Number(shard)));
const xqFile = opt("xq", ""), xq = xqFile ? (await import("./ld-xq.mjs")).exploiterFrom(JSON.parse(fs.readFileSync(xqFile, "utf8")), H) : null;
for (let r = 0; r < Number(rounds); r++) {
  const starter = r % 2, xqSeat = (r >> 1) % 2;
  const choose = xq ? (n, _s, h, _c, ranges) => (n.who === xqSeat ? xq(n, h, ranges[1 - n.who], starter) : null) : null;
  const t0 = Date.now(), lines = [];
  const { steps, leaf } = player.round(rng, starter, (n, ranges, strategy) => {
    const me = n.who, tot = ranges[me].reduce((s, x, i) => s + x * H[me][i].p, 0), p = {}, w = {};
    ranges[me].forEach((x, h) => {
      const c = x * H[me][h].p / tot;
      if (c < 1e-5) return;
      w[h] = +c.toFixed(6);
      const row = {};
      strategy[h].forEach((q, i) => { if (q >= 0.0005) row[i] = +q.toFixed(3); });
      p[h] = row;
    });
    lines.push(JSON.stringify({ x: inputOf(n, H.map(hs => hs.map(() => 1)), H, bids).map(v => +v.toFixed(5)), hx: historyOf(n, bids), who: me, legal: n.acts.map(x => acts.indexOf(x)), w, p }));
  }, { choose });
  fs.appendFileSync(out, lines.join("\n") + "\n");
  console.log(`round ${r + 1}: ${steps.length} decisions, stake ${leaf.stake}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

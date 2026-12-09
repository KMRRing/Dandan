// Mahjong league rollouts, one fleet shard (planner Fable's recipe, as Hanse's hn-rollout.mjs): whole hands of the learner net
// against a table of opponents, the learner seats' decisions recorded for PPO (mj_ppo.py) and one result line a hand.
// usage: node lab/mj-rollout.mjs <shard> <shards> <out> <hands> <seed> main=<net.json|random> opp=<a,b,c> [cap=2000]
//        [record=1] [greedy=0] [minFan=3] [keep=<p>]
//  main/opp entries: a net's JSON file (from the repo root), `random` (uniform over legal actions), `bot:<easy|medium|hard>`
//  (hong-bot.js, Codex's heuristic) or, in opp only, `main` (the learner again: self-play, and that seat is recorded too).
//  Seat assignment as hn-rollout: hand g puts main at seat g mod 4 and fills the other seats from opp in turn; the dealer is
//  (g >> 2) mod 4, so main meets every seat/dealer pair in 16 hands. A hand is one game here (rounds = 1).
//  record=0 writes the result lines only (gates); greedy=1 plays the nets' best logit instead of sampling (gates).
//  keep=<p> (as hn-rollout.mjs, 9 Dec 2026: ~20,000 hands x ~106 rows would not fit a runner): advantages and returns are computed
//  here on the whole hand, then each row is kept with probability p (seeded by the hand and seat) and the trajectory carries ADV
//  and RET, f32 columns of the kept rows, which mj_ppo.py uses instead of its own GAE. Without keep the lines are what they were.
// Reward: the seat's own payment for the hand over VALUE_SCALE (mj-pnet.mjs): zero-sum, 0 for a drawn hand, so the value is the
//  seat's expected points and a bigger hand is worth more than a small one.
// Output, JSONL. {t:"game"}: seed, dealer, who[], learner[], kind ("win"|"draw"), winner (-1: none), how, fan, pay[], plies,
//  decisions, ms. {t:"traj"}: one learner seat's hand, columns not rows: n multi-choice decisions (forced moves aren't
//  recorded), r (own payment / VALUE_SCALE), then base64 little-endian arrays exactly as hn-rollout.mjs writes them: A actions
//  (u16), LP log-probs and V values (f32), LK/L legal counts and concatenation (u16), the features sparse (SI/SV common to every
//  row, FK/FI/FV the per-row count, indices, values of the rest).
import fs from "node:fs";
import { deal, act, DEFAULTS } from "./hong-engine.js";
import { decide as botDecide } from "./hong-bot.js";
import { legalMask, legalList, moveOf, toMove } from "./mj-actions.mjs";
import { D, features } from "./mj-features.mjs";
import { loadNet, decide, VALUE_SCALE } from "./mj-pnet.mjs";

const [shard, , out, hands, seed0] = process.argv.slice(2), args = process.argv.slice(7);
const opt = (k, d) => args.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const CAP = Number(opt("cap", 2000)), RECORD = opt("record", "1") !== "0", GREEDY = opt("greedy", "0") === "1";
const KEEP = opt("keep", null) === null ? null : Number(opt("keep", null));
if (KEEP !== null && !(KEEP > 0 && KEEP <= 1)) throw new Error(`keep=${opt("keep", null)}: a probability in (0, 1]`);
const GAMMA = 1, LAMBDA = 0.95;   // mj_ppo.py's --gamma/--lam defaults; its flags don't reach rows that carry ADV
const MAIN = opt("main", "random"), OPPS = opt("opp", "bot:hard").split(","), OPTS = { ...DEFAULTS, minFan: Number(opt("minFan", DEFAULTS.minFan)) };

/** A small seeded generator, one per hand and seat so a decision's randomness doesn't depend on who else is a net. */
const stream = seed => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const mix = (a, b) => (Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35)) >>> 0;

const nets = new Map();
/** An entry's player: {name, net?, level?}. A net file is read once a shard. */
function player(spec) {
  if (spec === "random") return { name: spec };
  if (spec.startsWith("bot:")) return { name: spec, level: spec.slice(4) };
  if (!nets.has(spec)) nets.set(spec, loadNet(JSON.parse(fs.readFileSync(spec, "utf8"))));
  return { name: spec, net: nets.get(spec) };
}
const learnerOf = spec => !spec.startsWith("bot:");   // a bot has no log-probs; `random` as main is recorded (uniform) to warm-start from
const b64 = ta => Buffer.from(ta.buffer, ta.byteOffset, ta.byteLength).toString("base64");

function seating(g) {
  const main = g % 4, who = [], from = [];
  let k = 0;
  for (let seat = 0; seat < 4; seat++) {
    if (seat === main) { who.push(MAIN); from.push(true); continue; }
    const e = OPPS[(g + k++) % OPPS.length];
    who.push(e === "main" ? MAIN : e); from.push(e === "main");
  }
  return { who, learner: who.map((w, i) => from[i] && learnerOf(w)) };
}

/** One hand; returns its result and the learner seats' recorded decisions. */
function play(seed, dealer, who, learner) {
  const players = who.map(player), x = new Float32Array(D), rec = who.map((_, i) => (RECORD && learner[i] ? { feats: [], legal: [], act: [], lp: [], v: [] } : null));
  const s = deal({ seed, dealer, opts: OPTS }), rngs = [0, 1, 2, 3].map(i => stream(mix(seed ^ 0x5bd1e995, i)));
  let n = 0, decisions = 0;
  while (s.phase !== "over" && n < CAP) {
    const seat = toMove(s), p = players[seat];
    if (p.level) {
      act(s, seat, botDecide(s, seat, { skill: p.level, seed: mix(seed, seat * 4099 + n) }).action);
    } else {
      const legal = legalList(legalMask(s, seat));
      let a = legal[0];
      if (legal.length > 1) {
        decisions++;
        if (p.net) {
          features(s, seat, x);
          const d = decide(p.net, x, legal, rngs[seat], GREEDY);
          a = d.action;
          rec[seat]?.lp.push(d.logp), rec[seat]?.v.push(d.value);
        } else {
          a = legal[Math.floor(rngs[seat]() * legal.length)];
          rec[seat]?.lp.push(-Math.log(legal.length)), rec[seat]?.v.push(0);
        }
        if (rec[seat]) {
          if (!p.net) features(s, seat, x);
          rec[seat].feats.push(x.slice()); rec[seat].legal.push(legal); rec[seat].act.push(a);
        }
      }
      act(s, seat, moveOf(s, seat, a));
    }
    n++;
  }
  const r = s.phase === "over" ? s.result : { kind: "capped", pay: [0, 0, 0, 0] };
  return { kind: r.kind, winner: r.kind === "win" ? r.seat : -1, how: r.how ?? null, fan: r.fan ?? 0, pay: r.pay, plies: n, decisions, rec };
}

/**
 * GAE over one seat's own decisions (the other seats' moves in between are the environment), exactly mj_ppo.py's: the only
 * reward, the seat's payment over VALUE_SCALE, arrives after the last decision where the value is 0. The values go through
 * float32 first because that is what mj_ppo.py reads back from the file, so the two agree to the bit.
 */
function gae(values, reward, gamma = GAMMA, lambda = LAMBDA) {
  const v = Float64Array.from(Float32Array.from(values)), n = v.length, adv = new Float64Array(n);
  let run = 0;
  for (let t = n - 1; t >= 0; t--) {
    const d = (t === n - 1 ? reward : gamma * v[t + 1]) - v[t];
    run = d + gamma * lambda * run; adv[t] = run;
  }
  return { adv: Float32Array.from(adv), ret: Float32Array.from(adv, (a, t) => a + v[t]) };
}

/** The rows of a recording at `at`, in order. */
const pick = (rec, at) => ({ feats: at.map(i => rec.feats[i]), legal: at.map(i => rec.legal[i]), act: at.map(i => rec.act[i]), lp: at.map(i => rec.lp[i]), v: at.map(i => rec.v[i]) });

/** One learner seat's decisions as the columns the header describes; null when keep= thinned every row away. */
function trajectory(seed, seat, reward, full) {
  let rec = full, extra = {};
  if (KEEP !== null) {
    const { adv, ret } = gae(full.v, reward), rng = stream(mix(mix(seed ^ 0x2545f491, seat), 7));
    const at = full.act.map((_, i) => i).filter(() => rng() < KEEP);
    if (!at.length) return null;
    rec = pick(full, at);
    extra = { ADV: b64(Float32Array.from(at, i => adv[i])), RET: b64(Float32Array.from(at, i => ret[i])) };
  }
  const n = rec.act.length, f = rec.feats;
  const common = [];                                                // inputs on, with the same value, in every row
  for (let i = 0; i < D; i++) if (f[0][i] !== 0 && f.every(row => row[i] === f[0][i])) common.push(i);
  const isCommon = new Uint8Array(D); common.forEach(i => { isCommon[i] = 1; });
  const fk = new Uint16Array(n), fi = [], fv = [];
  f.forEach((row, r) => { for (let i = 0; i < D; i++) if (row[i] !== 0 && !isCommon[i]) { fi.push(i); fv.push(row[i]); fk[r]++; } });
  const lk = Uint16Array.from(rec.legal, l => l.length);
  return {
    t: "traj", seed, seat, n, r: reward,
    SI: b64(Uint16Array.from(common)), SV: b64(Float32Array.from(common, i => f[0][i])),
    FK: b64(fk), FI: b64(Uint16Array.from(fi)), FV: b64(Float32Array.from(fv)),
    LK: b64(lk), L: b64(Uint16Array.from(rec.legal.flat())), A: b64(Uint16Array.from(rec.act)),
    LP: b64(Float32Array.from(rec.lp)), V: b64(Float32Array.from(rec.v)), ...extra,
  };
}

fs.writeFileSync(out, "");
const t0 = Date.now();
let plies = 0, decisions = 0, rows = 0;
for (let g = 0; g < Number(hands); g++) {
  const seed = (Number(seed0) * 7919 + Number(shard) * 100003 + g) >>> 0, { who, learner } = seating(g), dealer = (g >> 2) % 4, t = Date.now();
  const r = play(seed, dealer, who, learner);
  plies += r.plies; decisions += r.decisions;
  let lines = "";
  r.rec.forEach((rec, seat) => {
    const traj = rec?.act.length ? trajectory(seed, seat, r.pay[seat] / VALUE_SCALE, rec) : null;
    if (traj) { rows += traj.n; lines += JSON.stringify(traj) + "\n"; }
  });
  lines += JSON.stringify({ t: "game", seed, dealer, who, learner, kind: r.kind, winner: r.winner, how: r.how, fan: r.fan, pay: r.pay, plies: r.plies, decisions: r.decisions, ms: Date.now() - t }) + "\n";
  fs.appendFileSync(out, lines);
}
const secs = (Date.now() - t0) / 1000;
console.log(`mj-rollout shard ${shard}: ${hands} hands, ${plies} plies, ${decisions} net/random decisions, ${rows} recorded rows in ${secs.toFixed(1)} s (${(decisions / secs).toFixed(0)} decisions/s, ${fs.statSync(out).size} bytes)`);

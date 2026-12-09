// Hanse league rollouts, one fleet shard (Fable 7 Dec 2026 13:40Z recipe): whole games of the learner net against a table of
// opponents, the learner seats' decisions recorded for PPO (hn_ppo.py) and one result line a game.
// usage: node lab/hn-rollout.mjs <shard> <shards> <out> <games> <seed> main=<net.json|random> opp=<a,b,c> [seats=4] [cap=6000]
//        [record=1] [greedy=0] [keep=<p>]
//  main/opp entries: a net's JSON file (from the repo root), `random` (uniform over legal actions), `bot:<easy|medium|hard>`
//  (factor-bot.js, Codex's heuristic) or, in opp only, `main` (the learner again: self-play, and that seat is recorded too).
//  Seat assignment: game g puts main at seat g mod seats and fills the other seats from opp in turn (starting at entry g), so
//  every seat sees every opponent and one opponent entry never meets the same seat; a one-entry opp is the whole table.
//  record=0 writes the result lines only (gates); greedy=1 plays the nets' best logit instead of sampling (gates).
//  keep=<p> (Fable 9 Dec 2026, fleet rollouts of ~2,000 games: ~3.8M rows would not fit a runner): the advantages and returns
//  are computed here, on the whole game, then each row is kept with probability p (seeded by the game and seat) and the
//  trajectory carries ADV and RET, f32 columns of the kept rows, which hn_ppo.py uses instead of its own GAE (a thinned
//  trajectory has no sensible GAE of its own). Without keep the lines are what they always were.
// Output, JSONL. {t:"game"}: seed, who[] (the entry in each seat), learner[], winner (-1: capped), plies, turns, decisions,
//  pts[], ms. {t:"traj"}: one learner seat's game, columns not rows because rows as JSON objects were ten times the bytes:
//  n multi-choice decisions (forced moves teach nothing and aren't recorded), r (own win 1/0), then base64 little-endian
//  arrays: A actions (u16), LP log-probs and V values (f32), LK/L the count and concatenation of legal indices (u16), and
//  the features sparse: SI/SV the indices and values common to every row (the board's hexes and ports, stored once) and
//  FK/FI/FV the per-row count, indices and values of the rest. Row i's dense input is the common part plus its own.
import fs from "node:fs";
import { rules, pointsOf } from "./factor-rules.js";
import { botMove } from "./factor-bot.js";
import { seeded, mix } from "./seats.js";
import { legalMask, legalList, apply } from "./hn-actions.mjs";
import { D, features } from "./hn-features.mjs";
import { loadNet, decide } from "./hn-net.mjs";

const [shard, , out, games, seed0] = process.argv.slice(2), args = process.argv.slice(7);
const opt = (k, d) => args.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const SEATS = Number(opt("seats", 4)), CAP = Number(opt("cap", 6000)), RECORD = opt("record", "1") !== "0", GREEDY = opt("greedy", "0") === "1";
const KEEP = opt("keep", null) === null ? null : Number(opt("keep", null));
if (KEEP !== null && !(KEEP > 0 && KEEP <= 1)) throw new Error(`keep=${opt("keep", null)}: a probability in (0, 1]`);
const GAMMA = 1, LAMBDA = 0.95;   // hn_ppo.py's --gamma/--lam defaults; its flags don't reach rows that carry ADV
const MAIN = opt("main", "random"), OPPS = opt("opp", "bot:hard").split(",");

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
  const main = g % SEATS, who = [], from = [];
  let k = 0;
  for (let seat = 0; seat < SEATS; seat++) {
    if (seat === main) { who.push(MAIN); from.push(true); continue; }
    const e = OPPS[(g + k++) % OPPS.length];
    who.push(e === "main" ? MAIN : e); from.push(e === "main");
  }
  return { who, learner: who.map((w, i) => from[i] && learnerOf(w)) };
}

/** One game; returns its result and the learner seats' recorded decisions. */
function play(seed, who, learner) {
  const players = who.map(player), x = new Float32Array(D), rec = who.map((_, i) => (RECORD && learner[i] ? { feats: [], legal: [], act: [], lp: [], v: [] } : null));
  let s = rules.deal({ seats: SEATS, options: {}, rng: seeded(seed) }), n = 0, decisions = 0;
  while (!rules.over(s) && n < CAP) {
    const seat = rules.toMove(s), p = players[seat], ctx = { rng: null, now: 0 };
    let r;
    ctx.rng = seeded(s.step === "roll" ? mix(seed, 1e6 + s.turnNo) : mix(seed, 2e6 + n));
    if (p.level) {
      const m = botMove(JSON.parse(JSON.stringify(s)), seat, { level: p.level, rng: seeded(mix(mix(seed, seat), n)) });
      r = rules.act(s, seat, m, ctx);
    } else {
      const legal = legalList(legalMask(s, seat));
      let a = legal[0];
      if (legal.length > 1) {
        decisions++;
        const rng = seeded(mix(mix(seed ^ 0x5bd1e995, seat), n));
        if (p.net) {
          features(s, seat, x);
          const d = decide(p.net, x, legal, rng, GREEDY);
          a = d.action;
          rec[seat]?.lp.push(d.logp), rec[seat]?.v.push(d.value);
        } else {
          a = legal[Math.floor(rng() * legal.length)];
          rec[seat]?.lp.push(-Math.log(legal.length)), rec[seat]?.v.push(0);
        }
        if (rec[seat]) {
          if (!p.net) features(s, seat, x);
          rec[seat].feats.push(x.slice()); rec[seat].legal.push(legal); rec[seat].act.push(a);
        }
      }
      r = apply(s, seat, a, ctx, rules.act);
    }
    if (typeof r === "string" || !r) throw new Error(`seed ${seed}, ply ${n}, seat ${seat} (${who[seat]}): ${r || "refused"}`);
    s = r; n++;
  }
  const winner = rules.over(s) ? s.winner : -1;
  return { winner, plies: n, turns: s.turnNo, decisions, pts: [...Array(SEATS).keys()].map(i => pointsOf(s, i)), rec };
}

/**
 * GAE over one seat's own decisions: the other seats' moves in between are the environment. The only reward is the game's end
 * (own win 1, else 0; a capped game is 0 for everyone) and arrives after the last decision, where the value is 0. The values go
 * through float32 first because that is what hn_ppo.py reads back from the file, so the two agree to the bit.
 */
function gae(values, win, gamma = GAMMA, lambda = LAMBDA) {
  const v = Float64Array.from(Float32Array.from(values)), n = v.length, adv = new Float64Array(n);
  let run = 0;
  for (let t = n - 1; t >= 0; t--) {
    const d = (t === n - 1 ? (win ? 1 : 0) : gamma * v[t + 1]) - v[t];
    run = d + gamma * lambda * run; adv[t] = run;
  }
  return { adv: Float32Array.from(adv), ret: Float32Array.from(adv, (a, t) => a + v[t]) };
}

/** The rows of a recording at `at`, in order. */
const pick = (rec, at) => ({ feats: at.map(i => rec.feats[i]), legal: at.map(i => rec.legal[i]), act: at.map(i => rec.act[i]), lp: at.map(i => rec.lp[i]), v: at.map(i => rec.v[i]) });

/** One learner seat's decisions as the columns the header describes; null when keep= thinned every row away. */
function trajectory(seed, seat, win, full) {
  let rec = full, extra = {};
  if (KEEP !== null) {
    const { adv, ret } = gae(full.v, win), rng = seeded(mix(mix(seed ^ 0x2545f491, seat), 7));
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
    t: "traj", seed, seat, n, r: win ? 1 : 0,
    SI: b64(Uint16Array.from(common)), SV: b64(Float32Array.from(common, i => f[0][i])),
    FK: b64(fk), FI: b64(Uint16Array.from(fi)), FV: b64(Float32Array.from(fv)),
    LK: b64(lk), L: b64(Uint16Array.from(rec.legal.flat())), A: b64(Uint16Array.from(rec.act)),
    LP: b64(Float32Array.from(rec.lp)), V: b64(Float32Array.from(rec.v)), ...extra,
  };
}

fs.writeFileSync(out, "");
const t0 = Date.now();
let plies = 0, decisions = 0, rows = 0;
for (let g = 0; g < Number(games); g++) {
  const seed = (Number(seed0) * 7919 + Number(shard) * 100003 + g) >>> 0, { who, learner } = seating(g), t = Date.now();
  const r = play(seed, who, learner);
  plies += r.plies; decisions += r.decisions;
  let lines = "";
  r.rec.forEach((rec, seat) => {
    const traj = rec?.act.length ? trajectory(seed, seat, r.winner === seat, rec) : null;
    if (traj) { rows += traj.n; lines += JSON.stringify(traj) + "\n"; }
  });
  lines += JSON.stringify({ t: "game", seed, who, learner, winner: r.winner, plies: r.plies, turns: r.turns, decisions: r.decisions, pts: r.pts, ms: Date.now() - t }) + "\n";
  fs.appendFileSync(out, lines);
}
const secs = (Date.now() - t0) / 1000;
console.log(`hn-rollout shard ${shard}: ${games} games, ${plies} plies, ${decisions} net/random decisions, ${rows} recorded rows in ${secs.toFixed(1)} s (${(decisions / secs).toFixed(0)} decisions/s, ${fs.statSync(out).size} bytes)`);

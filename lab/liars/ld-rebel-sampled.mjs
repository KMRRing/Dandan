// Liar's Dice value net where exact reads don't fit (Fable 7 Dec 01:28Z, route (c) at 2v1, and the route 3v3 will need):
// first fit on exact labels from late decisions (ld-late-labels.mjs), then ReBeL rounds on sampled lines. Each round
// plays self-play rounds with the engine over the current net (depth-limited re-solves, the net at the cuts; ld-rebel's
// selfPlay), keeping every decision's solve values as a bootstrapped label, and keeps a uniform sample of the cut queries
// those solves made, labelled by a depth-limited solve of their own with the same net at its cuts (DAgger on the net's own
// queries). The rows go in, the net retrains warm. Every round reads the net's error on a fixed held-out set of late exact
// labels (the drift guard): if it rises two rounds running, the loop stops and says so; so does a second rise running of
// the error on its own fresh cuts. The late labels stay in every round's training (the file only grows; ≥ ~30% of rows).
// rebel2 (Fable 8 Dec): rebel1's error is 16x worse at standing-bid height 2 than late, so early=<share> makes at least that
// share of each round's new rows come from heights ≤ earlyheight, and held2=<dir> is a second fixed held-out set, exact rows
// at heights 2-3 (ld-read3.mjs rows=1), whose error is read beside the late one and stops the loop on the same two-rises rule.
// train= and held= each take several dirs, comma-separated.
// usage: node lab/liars/ld-rebel-sampled.mjs <a> <b> <dir> train=<dir of jsonl> held=<dir of jsonl> [rounds=5]
//        [early=0] [earlyheight=3] [held2=<dir>] [weigh=height] [cutweight=1] [states=1000] [per=1000] [passes=100] [depth=2] [epochs=600] [first=1500] [h=256,256] [explore=0.25] [seed=1] [out=]
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { hands, solveSubgame } from "./ld-engine.mjs";
import { inputOf, mass, valueNet } from "./ld-value.mjs";
import { selfPlay, frontierOf, floored, heightOf } from "./ld-rebel.mjs";
import { seeded } from "../../seats.js";

const [a, b] = process.argv.slice(2, 4).map(Number), dir = process.argv[4], args = process.argv.slice(5);
const opt = (k, d) => args.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const H = [hands(a), hands(b)], rng = seeded(Number(opt("seed", 1))), eps = 1e-3, t0 = Date.now();
const passes = Number(opt("passes", 100)), depth = Number(opt("depth", 2)), h = opt("h", "256,256"), per = Number(opt("per", 1000));
const nEarly = (play, cuts) => play.filter(r => heightOf(r.at.n) <= earlyHeight).length + cuts.filter(c => heightOf(c.n) <= earlyHeight).length;
const min = () => ((Date.now() - t0) / 60000).toFixed(0);

/** Rows from every .jsonl under each comma-separated directory (heads, the {bids, n0} lines, give the bids; a line with no x
 *  is no row, such as ld-read3's decision lines beside its rows). `height` is kept where a row has one. */
function rowsIn(dirs) {
  let bids = null; const rows = [];
  for (const d of dirs.split(",")) for (const f of fs.readdirSync(d, { recursive: true }).filter(f => f.endsWith(".jsonl")))
    for (const l of fs.readFileSync(path.join(d, f), "utf8").split("\n")) {
      if (!l.startsWith("{")) continue;
      const r = JSON.parse(l);
      if (r.bids) bids ??= r.bids; else if (r.x) rows.push({ x: r.x, y: r.y, height: r.height, kind: r.kind });
    }
  return { bids, rows };
}
const start = rowsIn(opt("train")), bids = start.bids;
// held-out sets are distinct states none of which is in training (Fable 10 Dec 16:45Z): rounds reaching a height by the same
// public path repeat x, and training keeps those repeats, but a held state that is also trained on is leakage
const trainKeys = new Set(start.rows.map(r => JSON.stringify(r.x)));
const clean = rows => [...new Map(rows.map(r => [JSON.stringify(r.x), r])).entries()].filter(([k]) => !trainKeys.has(k)).map(([, r]) => r);
const heldRaw = rowsIn(opt("held")).rows, held = clean(heldRaw);
const early = Number(opt("early", 0)), earlyHeight = Number(opt("earlyheight", 3)), states = Number(opt("states", 1000));
// the second held-out set is the exact rows at heights 2..earlyheight (an untagged row is kept)
const inEarly = r => r.height === undefined || (r.height >= 2 && r.height <= earlyHeight);
const held2Raw = opt("held2", "") ? rowsIn(opt("held2")).rows.filter(inEarly) : [], held2 = clean(held2Raw);
fs.mkdirSync(dir, { recursive: true });
const data = `${dir}/fit.jsonl`;
// weigh=height (Fable 10 Dec 10:32Z): every height's rows carry the same total loss weight, so a height with few rows (h4 at
// ~12%) is not drowned by the ones below the cut it was built over; untagged rows count as one height of their own
const weighByHeight = opt("weigh", "") === "height", perHeight = new Map();
for (const r of start.rows) perHeight.set(r.height, (perHeight.get(r.height) ?? 0) + 1);
// cutweight=<w> (Fable 10 Dec 18:38Z, the cut-query set): rows labelled at the states a solve queries the net at its cuts
// (kind "cut") are few beside the blueprint rows, so each counts w times
const cutWeight = Number(opt("cutweight", 1));
const weightOf = r => {
  const w = (weighByHeight ? start.rows.length / perHeight.size / perHeight.get(r.height) : 1) * (r.kind === "cut" ? cutWeight : 1);
  return w === 1 ? undefined : +w.toFixed(4);
};
// written a chunk at a time: one joined string of ~300k rows passes V8's string limit (3v3-v5d, 11 Dec)
const fd = fs.openSync(data, "w");
fs.writeSync(fd, JSON.stringify({ bids, n0: H[0].length }) + "\n");
for (let i = 0; i < start.rows.length; i += 10000)
  fs.writeSync(fd, start.rows.slice(i, i + 10000).map(r => JSON.stringify({ x: r.x, y: r.y, w: weightOf(r) })).join("\n") + "\n");
fs.closeSync(fd);
const train = (out, init, epochs) => execFileSync("python3", [new URL("./ld_value.py", import.meta.url).pathname, data, "--out", out, "--h", h, "--epochs", String(epochs), ...(init ? ["--init", init] : [])], { encoding: "utf8" })
  .trim().split("\n").filter(l => /epoch/.test(l)).slice(-1).join("");

/** Mean absolute error of a net on rows, normalised units (its input carries the ranges; unit masses give normalised values). */
function errorOn(j, rows) {
  const net = valueNet(j, H, bids), ones = H.map(hs => hs.map(() => 1));
  let e = 0, m = 0;
  for (const r of rows) { const v = net.withInput(r.x, ones).flat(); v.forEach((x, i) => { e += Math.abs(x - r.y[i]); m++; }); }
  return e / m;
}

console.log(`ld-rebel-sampled ${a}v${b}: ${start.rows.length} late exact labels to start, ${held.length} held out${held2.length ? `, ${held2.length} held out at heights 2-${earlyHeight}` : ""}; depth ${depth}, ${passes} passes`);
let path0 = `${dir}/net-0.json`;
console.log(`  fit on the late labels: ${train(path0, opt("init", ""), Number(opt("first", 1500)))}`);
let j = JSON.parse(fs.readFileSync(path0, "utf8")), last = errorOn(j, held), rises = 0, lastCut = Infinity, cutRises = 0;
let last2 = held2.length ? errorOn(j, held2) : 0, rises2 = 0;
console.log(`round 0: held-out error ${last.toFixed(5)}${held2.length ? `, height 2-${earlyHeight} held-out ${last2.toFixed(5)}` : ""} (${min()} min)`);
// labels built backwards by height need each height's error on its own (Fable, 3v3 recipe v1)
const heights = [...new Set(held2.map(r => r.height).filter(h => h !== undefined))].sort((x, y) => y - x);
if (heights.length > 1) console.log(`  by height (clean): ${heights.map(h => `h${h} ${errorOn(j, held2.filter(r => r.height === h)).toFixed(5)}`).join(", ")}`);
// both measures on every refit (Fable 10 Dec 18:38Z): play-weighted (every held row, repeats kept) gates promotion, since
// common states recur in play and their labels are deterministic; clean (distinct, unseen) predicts how the net does on
// the ranges a solve asks it about
console.log(`  play-weighted: h6 ${errorOn(j, heldRaw).toFixed(5)}${heights.map(h => `, h${h} ${errorOn(j, held2Raw.filter(r => r.height === h)).toFixed(5)}`).join("")}; clean: h6 ${last.toFixed(5)}`);
// training error by height beside the held-out one tells underfitting (both high) from too few rows (train low, held high)
const trainHeights = [...perHeight.keys()].filter(h => h !== undefined).sort((x, y) => y - x);
if (trainHeights.length > 1) console.log(`  train by height: ${trainHeights.map(h => `h${h} ${errorOn(j, start.rows.filter(r => r.height === h)).toFixed(5)} (${perHeight.get(h)} rows)`).join(", ")}${weighByHeight ? "; weighted per height" : ""}`);
for (let r = 1; r <= Number(opt("rounds", 5)); r++) {
  const front = frontierOf(j, H, bids, eps);
  // Two reservoirs of cut queries when early > 0, early ones (height ≤ earlyheight) given `early` of the `per` slots, so a
  // sparse early stratum isn't diluted by the many late queries a uniform sample would be mostly made of.
  const cap = [per, 0], seen = [[], []], count = [0, 0];
  if (early) { cap[1] = Math.ceil(early * per); cap[0] = per - cap[1]; }
  const asked = (n, reach) => {
    const k = early && heightOf(n) <= earlyHeight ? 1 : 0, i = count[k]++ < cap[k] ? seen[k].length : Math.floor(rng() * count[k]);
    if (i < cap[k]) seen[k][i] = { n, reach: reach.map(x => [...x]) };
    return front(n, reach);
  };
  // Self-play keeps going until the early states are `early` of the `states` asked for and the early cut slots are full:
  // the first decisions of a round are the early ones, so a round yields few of them and the quota needs more rounds.
  const isEarly = row => heightOf(row.at.n) <= earlyHeight;
  const until = early ? rs => rs.length >= states && rs.filter(isEarly).length >= Math.ceil(early * states) && seen[1].length >= cap[1] : undefined;
  const play0 = selfPlay(a, b, H, bids, asked, { states, passes, depth, explore: Number(opt("explore", 0.25)), rng, eps, ...(until && { until, rounds: 5000 }) });
  // Then the late rows are cut to the most that keeps the early share ≥ `early` over states and cuts together.
  let play = play0, late = seen[0];
  if (early) {
    const lateRoom = Math.max(0, Math.floor((play0.filter(isEarly).length + seen[1].length) * (1 - early) / early));
    const lateStates = play0.filter(row => !isEarly(row)).slice(0, lateRoom);
    play = [...play0.filter(isEarly), ...lateStates]; late = seen[0].slice(0, Math.max(0, lateRoom - lateStates.length));
  }
  const seenAll = [...late, ...seen[1]], calls = count[0] + count[1];
  const net = valueNet(j, H, bids);
  let dn = 0, dm = 0;
  const cuts = seenAll.map(({ n, reach }) => {
    const fl = reach.map(x => floored(x, eps)), { values } = solveSubgame(n, H, fl, { iters: passes, depth, frontier: front }), v = net(n, fl);
    const y = [0, 1].flatMap(s => { const m = mass(H, 1 - s, fl[1 - s]) || 1; values[s].forEach((x, i) => { dn += Math.abs(v[s][i] - x) / m; dm++; }); return values[s].map(x => +(x / m).toFixed(5)); });
    return { x: inputOf(n, fl, H, bids).map(x => +x.toFixed(5)), y };
  });
  fs.appendFileSync(data, [...play.map(({ x, y }) => ({ x, y })), ...cuts].map(x => JSON.stringify(x)).join("\n") + "\n");
  const next = `${dir}/net-${r}.json`, fit = train(next, path0, Number(opt("epochs", 600)));
  j = JSON.parse(fs.readFileSync(next, "utf8")); path0 = next;
  const e = errorOn(j, held), e2 = held2.length ? errorOn(j, held2) : 0;
  rises = e > last ? rises + 1 : 0;
  rises2 = e2 > last2 ? rises2 + 1 : 0;
  const cutErr = dn / dm; cutRises = cutErr > lastCut ? cutRises + 1 : 0; lastCut = cutErr;
  console.log(`round ${r}: ${play.length} decisions and ${cuts.length} of ${calls} cut queries labelled; error on its own cuts before ${(dn / dm).toFixed(5)}; held-out ${e.toFixed(5)}${rises ? ` (up ${rises})` : ""}${held2.length ? `, height 2-${earlyHeight} held-out ${e2.toFixed(5)}${rises2 ? ` (up ${rises2})` : ""}` : ""}${early ? `; ${nEarly(play, seenAll)} of ${play.length + cuts.length} new rows at height ≤ ${earlyHeight}` : ""}; ${fit} (${min()} min)`);
  last = e; last2 = e2;
  if (opt("out", "")) fs.copyFileSync(path0, opt("out", ""));
  if (rises >= 2) { console.log("stopped: the held-out error rose two rounds running (Fable 7 Dec 01:28Z drift guard)"); break; }
  if (rises2 >= 2) { console.log("stopped: the height 2-3 held-out error rose two rounds running (Fable 8 Dec rebel2 guard)"); break; }
  // the held-out set is late states only; early-round values can drift while it stays flat (Fable 7 Dec 05:31Z)
  if (cutRises >= 2) { console.log("stopped: the error on its own fresh cuts rose two rounds running (Fable 7 Dec 05:31Z)"); break; }
}
if (opt("out", "")) fs.copyFileSync(path0, opt("out", ""));

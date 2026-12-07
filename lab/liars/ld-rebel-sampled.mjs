// Liar's Dice value net where exact reads don't fit (Fable 7 Dec 01:28Z, route (c) at 2v1, and the route 3v3 will need):
// first fit on exact labels from late decisions (ld-late-labels.mjs), then ReBeL rounds on sampled lines. Each round
// plays self-play rounds with the engine over the current net (depth-limited re-solves, the net at the cuts; ld-rebel's
// selfPlay), keeping every decision's solve values as a bootstrapped label, and keeps a uniform sample of the cut queries
// those solves made, labelled by a depth-limited solve of their own with the same net at its cuts (DAgger on the net's own
// queries). The rows go in, the net retrains warm. Every round reads the net's error on a fixed held-out set of late exact
// labels (the drift guard): if it rises two rounds running, the loop stops and says so; so does a second rise running of
// the error on its own fresh cuts. The late labels stay in every round's training (the file only grows; ≥ ~30% of rows).
// usage: node lab/liars/ld-rebel-sampled.mjs <a> <b> <dir> train=<dir of jsonl> held=<dir of jsonl> [rounds=5]
//        [states=1000] [per=1000] [passes=100] [depth=2] [epochs=600] [first=1500] [h=256,256] [explore=0.25] [seed=1] [out=]
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { hands, solveSubgame } from "./ld-engine.mjs";
import { inputOf, mass, valueNet } from "./ld-value.mjs";
import { selfPlay, frontierOf, floored } from "./ld-rebel.mjs";
import { seeded } from "../../seats.js";

const [a, b] = process.argv.slice(2, 4).map(Number), dir = process.argv[4], args = process.argv.slice(5);
const opt = (k, d) => args.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const H = [hands(a), hands(b)], rng = seeded(Number(opt("seed", 1))), eps = 1e-3, t0 = Date.now();
const passes = Number(opt("passes", 100)), depth = Number(opt("depth", 2)), h = opt("h", "256,256"), per = Number(opt("per", 1000));
const min = () => ((Date.now() - t0) / 60000).toFixed(0);

/** Rows from every .jsonl under a directory (heads, the {bids, n0} lines, give the bids). */
function rowsIn(d) {
  const files = fs.readdirSync(d, { recursive: true }).filter(f => f.endsWith(".jsonl"));
  let bids = null; const rows = [];
  for (const f of files) for (const l of fs.readFileSync(path.join(d, f), "utf8").split("\n")) {
    if (!l.startsWith("{")) continue;
    const r = JSON.parse(l);
    if (r.bids) bids ??= r.bids; else rows.push({ x: r.x, y: r.y });
  }
  return { bids, rows };
}
const start = rowsIn(opt("train")), held = rowsIn(opt("held")).rows, bids = start.bids;
fs.mkdirSync(dir, { recursive: true });
const data = `${dir}/fit.jsonl`;
fs.writeFileSync(data, JSON.stringify({ bids, n0: H[0].length }) + "\n" + start.rows.map(r => JSON.stringify(r)).join("\n") + "\n");
const train = (out, init, epochs) => execFileSync("python3", [new URL("./ld_value.py", import.meta.url).pathname, data, "--out", out, "--h", h, "--epochs", String(epochs), ...(init ? ["--init", init] : [])], { encoding: "utf8" })
  .trim().split("\n").filter(l => /epoch/.test(l)).slice(-1).join("");

/** Mean absolute error of a net on rows, normalised units (its input carries the ranges; unit masses give normalised values). */
function errorOn(j, rows) {
  const net = valueNet(j, H, bids), ones = H.map(hs => hs.map(() => 1));
  let e = 0, m = 0;
  for (const r of rows) { const v = net.withInput(r.x, ones).flat(); v.forEach((x, i) => { e += Math.abs(x - r.y[i]); m++; }); }
  return e / m;
}

console.log(`ld-rebel-sampled ${a}v${b}: ${start.rows.length} late exact labels to start, ${held.length} held out; depth ${depth}, ${passes} passes`);
let path0 = `${dir}/net-0.json`;
console.log(`  fit on the late labels: ${train(path0, opt("init", ""), Number(opt("first", 1500)))}`);
let j = JSON.parse(fs.readFileSync(path0, "utf8")), last = errorOn(j, held), rises = 0, lastCut = Infinity, cutRises = 0;
console.log(`round 0: held-out error ${last.toFixed(5)} (${min()} min)`);
for (let r = 1; r <= Number(opt("rounds", 5)); r++) {
  const front = frontierOf(j, H, bids, eps), seen = [];
  let calls = 0;
  const asked = (n, reach) => {
    const i = calls++ < per ? seen.length : Math.floor(rng() * calls);
    if (i < per) seen[i] = { n, reach: reach.map(x => [...x]) };
    return front(n, reach);
  };
  const play = selfPlay(a, b, H, bids, asked, { states: Number(opt("states", 1000)), passes, depth, explore: Number(opt("explore", 0.25)), rng, eps });
  const net = valueNet(j, H, bids);
  let dn = 0, dm = 0;
  const cuts = seen.map(({ n, reach }) => {
    const fl = reach.map(x => floored(x, eps)), { values } = solveSubgame(n, H, fl, { iters: passes, depth, frontier: front }), v = net(n, fl);
    const y = [0, 1].flatMap(s => { const m = mass(H, 1 - s, fl[1 - s]) || 1; values[s].forEach((x, i) => { dn += Math.abs(v[s][i] - x) / m; dm++; }); return values[s].map(x => +(x / m).toFixed(5)); });
    return { x: inputOf(n, fl, H, bids).map(x => +x.toFixed(5)), y };
  });
  fs.appendFileSync(data, [...play.map(({ x, y }) => ({ x, y })), ...cuts].map(x => JSON.stringify(x)).join("\n") + "\n");
  const next = `${dir}/net-${r}.json`, fit = train(next, path0, Number(opt("epochs", 600)));
  j = JSON.parse(fs.readFileSync(next, "utf8")); path0 = next;
  const e = errorOn(j, held);
  rises = e > last ? rises + 1 : 0;
  const cutErr = dn / dm; cutRises = cutErr > lastCut ? cutRises + 1 : 0; lastCut = cutErr;
  console.log(`round ${r}: ${play.length} decisions and ${cuts.length} of ${calls} cut queries labelled; error on its own cuts before ${(dn / dm).toFixed(5)}; held-out ${e.toFixed(5)}${rises ? ` (up ${rises})` : ""}; ${fit} (${min()} min)`);
  last = e;
  if (opt("out", "")) fs.copyFileSync(path0, opt("out", ""));
  if (rises >= 2) { console.log("stopped: the held-out error rose two rounds running (Fable 7 Dec 01:28Z drift guard)"); break; }
  // the held-out set is late states only; early-round values can drift while it stays flat (Fable 7 Dec 05:31Z)
  if (cutRises >= 2) { console.log("stopped: the error on its own fresh cuts rose two rounds running (Fable 7 Dec 05:31Z)"); break; }
}
if (opt("out", "")) fs.copyFileSync(path0, opt("out", ""));

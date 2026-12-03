// Liar's Dice's gate 1, read exactly (Fable 28 Nov 2026 23:05Z, 29 Nov 08:50Z): the engine (continual re-solving, cut at a
// depth with Modicum's leaves over a blueprint) is re-solved at every public node of a small game's round, and a perfect
// opponent's gain against it measured, beside the blueprint's own and Codex Hard's (1v1 0.181, 2v1 0.310).
// The blueprint is a CFR+ solve stopped early (bp=<passes>), or the policy net (blueprint=<file>; "uniform" for none, the
// loop's start: Fable 29 Nov 19:00Z, 2v1 with no CFR anywhere). With data=<file>, the engine's strategies at the states it
// reaches are written as the policy net's next data (ld-policy.mjs's format): one engine run is the gate and the loop's step.
// usage: node lab/liars/ld-gate.mjs <a> <b> [bp=30 | blueprint=<file>|uniform] [passes=100] [depth=2] [lean=4] [top=<bids kept below the first ply: a number from the blueprint, cheapest (each face's cheapest bid), 0 all>] [data=<out.jsonl>] [vs=hard]
import fs from "node:fs";
import { hands, tree, continualStrategy, modicum, BIASES, setLean, topActions, cheapestActions } from "./ld-engine.mjs";
import { bestResponse, localBestResponse, solver } from "./ld-small.mjs";
import { bidIndex, inputOf } from "./ld-value.mjs";
import { policyNet, actionList } from "./ld-policy.mjs";
import { play, describe } from "./ld-small-play.mjs";
import { botStrategy } from "./ld-small.mjs";

const [a, b] = process.argv.slice(2, 4).map(Number), H = [hands(a), hands(b)];
const opt = (k, d) => { const x = process.argv.find(y => y.startsWith(`${k}=`)); return x ? x.slice(k.length + 1) : d; };
const passes = Number(opt("passes", 100)), depth = Number(opt("depth", 2)), file = opt("blueprint", ""), out = opt("data", "");
setLean(Number(opt("lean", 4)));
const bids = bidIndex([tree(a, b, 0), tree(a, b, 1)]), acts = actionList(bids);
const half = (T, sig) => (bestResponse(T, H, 0, sig) + bestResponse(T, H, 1, sig)) / 2;
const halfLocal = (T, sig, roll = sig) => (localBestResponse(T, H, 0, sig, roll) + localBestResponse(T, H, 1, sig, roll)) / 2;   // gate 3's tool, checked here
if (out) fs.writeFileSync(out, JSON.stringify({ bids, actions: acts, hands: H.map(h => h.map(x => x.key)) }) + "\n");
let eBlue = 0, eEngine = 0, eLocal = 0, rows = 0;
const vs = opt("vs", ""), bot = vs ? await botStrategy(vs, Number(opt("samples", 64)), a, b) : null, met = [];   // vs=hard: the engine against Codex's bot, exactly (Fable 3 Dec 02:15Z)
const t0 = Date.now();
for (const starter of [0, 1]) {                       // one starter at a time: the payoff matrices of one tree are what fits
  const T = tree(a, b, starter);
  let blue, name;
  if (file === "uniform") { blue = Object.assign(n => n.acts.map(() => 1 / n.acts.length), { markov: true }); name = "uniform"; }
  else if (file) { const j = JSON.parse(fs.readFileSync(file, "utf8")); blue = policyNet(j, H, j.bids); name = `policy net ${file}`; }
  else { const s = solver(T, H), bp = Number(opt("bp", 30)); for (let t = 1; t <= bp; t++) s.step(t); blue = (n, h) => s.avg(n, h); name = `${bp} CFR+ passes`; }
  const memo = [0, 1].map(() => Object.fromEntries(Object.keys(BIASES).map(k => [k, new Map()])));
  const seen = [];
  const top = opt("top", "0"), abstract = top === "cheapest" ? cheapestActions() : Number(top) ? topActions(H, blue, Number(top)) : null;
  const sig = continualStrategy(T, H, passes, { depth, abstract, frontierFor: me => modicum(H, blue, me, memo[me]), visit: (n, r) => {
    if (out) seen.push([n, r]);
    if ((seen.length || 0) % 20000 === 0 && seen.length) console.log(`  starter ${starter}: ${seen.length} re-solves (${((Date.now() - t0) / 60000).toFixed(1)} min)`);
  } });
  const eb = half(T, blue), ee = half(T, sig), el = opt("lbr", "") ? halfLocal(T, sig, opt("lbr") === "blueprint" ? blue : sig) : NaN;
  console.log(`starter ${starter}: blueprint (${name}) ${eb.toFixed(4)}, engine ${ee.toFixed(4)}${opt("lbr", "") ? `, engine against local best response ${el.toFixed(4)}` : ""}`);
  if (bot) met.push(play([T], H, (_, n, h) => sig(n, h), bot));
  eBlue += eb / 2; eEngine += ee / 2; eLocal += el / 2;
  for (const [n, r] of seen) {
    const me = n.who, tot = r[me].reduce((s, x, i) => s + x * H[me][i].p, 0);
    if (!(tot > 0)) continue;
    fs.appendFileSync(out, JSON.stringify({ x: inputOf(n, H.map(hs => hs.map(() => 1)), H, bids), who: me, legal: n.acts.map(x => acts.indexOf(x)),
      w: r[me].map((x, i) => x * H[me][i].p / tot), p: H[me].map((_, h) => sig(n, h)) }) + "\n");
    rows++;
  }
}
console.log(`ld-gate ${a}v${b}: blueprint exploitability ${eBlue.toFixed(4)}; engine (continual re-solving, depth ${depth}, Modicum k=${Object.keys(BIASES).length} lean ×${opt("lean", 4)}, ${passes} passes${opt("top", "0") !== "0" ? `, ${opt("top") === "cheapest" ? "each face's cheapest bid" : `top ${opt("top")} bids`} below the first ply` : ""}) ${eEngine.toFixed(4)} stakes a round (${((Date.now() - t0) / 60000).toFixed(0)} min)${out ? `; ${rows} policy states written to ${out}` : ""}`);
if (opt("lbr", "")) console.log(`ld-gate ${a}v${b}: engine against local best response ${eLocal.toFixed(4)} (one-step deviation; look-ahead by ${opt("lbr") === "blueprint" ? "the blueprint" : "the engine's own strategy"} for both seats)`);
if (bot) {
  const sum = k => met.reduce((s, m) => s + m[k], 0) / met.length, side = i => Object.fromEntries(Object.keys(met[0].side[i]).map(k => [k, met.reduce((s, m) => s + m.side[i][k], 0) / met.length]));
  console.log(`ld-gate ${a}v${b}: engine against ${vs}, paired, exact: ${sum("edge").toFixed(4)} stakes a round`);
  console.log(`  ${describe("engine", side(0))}`);
  console.log(`  ${describe(vs, side(1))}`);
}

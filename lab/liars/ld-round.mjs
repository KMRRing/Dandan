// Liar's Dice, one round of the engine against itself at Codex's sizes (Fable 30 Nov 05:30Z: 5×5 on the CPU fleet). Codex
// keeps five dice a cup every round (a round's loser loses lives, one per stake, boast-rules.js open()), so a round is the
// unit of play and of self-play data. Each decision is a depth-2 re-solve (ld-resolve.mjs) with the play budget: 30 passes,
// the blueprint's top 4 bids below the first ply, the gadget protecting the values the previous decision left; the mover's
// move is drawn from its hand's row, and its range reweighted by it (the ranges are public).
// usage: node lab/liars/ld-round.mjs <a> <b> <rounds> [seed=1] [blueprint=<policy net>|uniform] [passes=30] [top=4]
import fs from "node:fs";
import { hands, lazyTree, BIASES } from "./ld-engine.mjs";
import { roll } from "./codex/boast-rules.js";
import { OPTS } from "./ld-small.mjs";
import { policyNet } from "./ld-policy.mjs";
import { buildSubgame, resolve } from "./ld-resolve.mjs";
import { seeded } from "../../seats.js";

const [a, b, rounds] = process.argv.slice(2, 5).map(Number), opt = (k, d) => { const x = process.argv.find(y => y.startsWith(`${k}=`)); return x ? x.slice(k.length + 1) : d; };
const H = [hands(a), hands(b)], passes = Number(opt("passes", 30)), top = Number(opt("top", 4)), rng = seeded(Number(opt("seed", 1)));
const file = opt("blueprint", "uniform"), blue = file === "uniform" ? Object.assign(n => n.acts.map(() => 1 / n.acts.length), { markov: true }) : (j => policyNet(j, H, j.bids))(JSON.parse(fs.readFileSync(file, "utf8")));
const memo = [0, 1].map(() => Object.fromEntries(Object.keys(BIASES).map(k => [k, new Map()])));
const handIndex = (s, dice) => { const key = [...dice].sort((x, y) => x - y).join(""); return H[s].findIndex(h => [...h.dice].sort((x, y) => x - y).join("") === key); };
const pick = p => { let x = rng(), i = 0; for (; i < p.length - 1 && (x -= p[i]) > 0; i++); return i; };
for (let r = 0; r < rounds; r++) {
  const starter = r % 2, T = lazyTree(a, b, starter), cups = [roll(rng, OPTS).slice(0, a), roll(rng, OPTS).slice(0, b)], hand = cups.map((d, s) => handIndex(s, d));
  let n = T.root, ranges = H.map(hs => hs.map(() => 1)), protect = null;
  const t0 = Date.now(), steps = [];
  while (!n.leaf) {
    const t = Date.now(), sub = buildSubgame(n, H, blue, memo[n.who], { top }), { strategy, next } = resolve(sub, H, ranges, protect, passes);
    const act = pick(strategy[hand[n.who]]);
    steps.push(`${n.acts[act]} (${n.acts.length} actions, ${Date.now() - t} ms)`);
    ranges = ranges.map((rs, s) => (s === n.who ? rs.map((x, h) => x * strategy[h][act]) : rs));
    protect = next[act];
    n = n.kids[act];
  }
  console.log(`round ${r + 1}: ${((Date.now() - t0) / 1000).toFixed(1)} s, ${steps.length} decisions: ${steps.join(", ")}`);
}

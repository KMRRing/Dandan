// Liar's Dice, rounds of the engine against itself at Codex's sizes (Fable 30 Nov 05:30Z: 5×5 on the CPU fleet). Codex
// keeps five dice a cup every round (a round's loser loses lives, one per stake, boast-rules.js open()), so a round is the
// unit of play and of self-play data. Each decision is a depth-2 re-solve (ld-resolve.mjs): 30 passes, the gadget
// protecting the values the previous decision left, below the first ply all actions or the blueprint's top k; the mover's
// move is drawn from its hand's row, and its range reweighted by it (the ranges are public).
// usage: node lab/liars/ld-round.mjs <a> <b> <rounds> [seed=1] [blueprint=<policy net>|uniform] [passes=30] [top=0]
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { hands, lazyTree, BIASES, payoffMatrix, solveSubgame } from "./ld-engine.mjs";
import { frontierOf } from "./ld-rebel.mjs";
import { roll } from "./codex/boast-rules.js";
import { OPTS } from "./ld-small.mjs";
import { policyNet } from "./ld-policy.mjs";
import { buildSubgame, resolve } from "./ld-resolve.mjs";

/** A self-play player for cups of a and b dice: round(rng, starter, onDecision, { cups, choose }) plays one round, calling
 *  onDecision(node, ranges, strategy) at each decision (the data the policy net learns from), and returns its moves and
 *  timings. `cups` deals given dice; `choose(node, strategy, hand, cups)` may pick a seat's move instead of the engine (an
 *  outside opponent: the engine still re-solves that seat's turn, for both seats' ranges and the protected values; it also
 *  gets the public ranges). `continuation(n)` is the blueprint's own payoff matrix from n on, both seats on it (seat 0's
 *  value, hands i x j): the look-ahead of gate 3's exploiter (Fable 2 Dec 08:00Z). */
export function makePlayer({ a, b, blueprint = "uniform", passes = 30, top = 0, bare = false, net = "", depth = 2, exact = 0, exactIters = 200, exactPlain = false }) {
  const H = [hands(a), hands(b)];
  const blue = blueprint === "uniform" ? Object.assign(n => n.acts.map(() => 1 / n.acts.length), { markov: true }) : (j => policyNet(j, H, j.bids))(JSON.parse(fs.readFileSync(blueprint, "utf8")));
  const memo = [0, 1].map(() => Object.fromEntries(Object.keys(BIASES).map(k => [k, new Map()])));
  const keyOf = dice => [...dice].sort((x, y) => x - y).join(""), index = H.map(hs => new Map(hs.map((h, i) => [keyOf(h.dice), i])));
  const pick = (rng, p) => { let x = rng(), i = 0; for (; i < p.length - 1 && (x -= p[i]) > 0; i++); return i; };
  const plain = new Map();
  // bare: the blueprint plays as it stands, no re-solving (Fable 3 Dec 16:30Z: is the 5×5 leak the blueprint's or the
  // re-solve's?); the ranges still follow its strategy, so an exploiter at the table reads them as usual
  // net (Fable 7 Dec 01:28Z, route (c)): depth-limited re-solves with a value net at the cuts instead of Modicum's
  // blueprint leaves; the gadget protects as before, the blueprint stays for continuation() (the exploiters' look-ahead)
  const frontier = net ? (j => frontierOf(j, H, j.bids))(JSON.parse(fs.readFileSync(net, "utf8"))) : null;
  // exact (Fable 7 Dec 21:46Z, "rebel1-hybrid"): once the subtree left is under `exact` nodes, solve it to the end, as the late
  // labels do (exactIters passes), rather than cut it at depth 2 with the net: an exact answer we can afford
  const small = n => { let left = exact; const walk = m => { if (--left <= 0) return; if (!m.leaf) for (const c of m.kids) { walk(c); if (left <= 0) return; } }; walk(n); return left > 0; };
  const solve = (n, ranges, protect, p) => frontier
    ? (exact && small(n) ? solveSubgame(n, H, ranges, { iters: exactIters, protect: exactPlain ? null : protect }) : solveSubgame(n, H, ranges, { iters: p, depth, frontier, protect }))
    : resolve(buildSubgame(n, H, blue, memo[n.who], { top }), H, ranges, protect, p);
  const decide = bare ? n => ({ strategy: H[n.who].map((_, h) => blue(n, h)), next: [] }) : (n, ranges, protect) => solve(n, ranges, protect, passes);
  return {
    H,
    continuation: n => payoffMatrix(n, H, blue, 0, BIASES.blueprint, plain, blue.markov === true),
    /** The engine's re-solve at `n` (its strategy per hand, and the values it protects below each action). */
    resolveAt: (n, ranges, protect, p = passes) => solve(n, ranges, protect, p),
    round(rng, starter, onDecision, { cups = [roll(rng, OPTS).slice(0, a), roll(rng, OPTS).slice(0, b)], choose = null } = {}) {
      const T = lazyTree(a, b, starter), hand = cups.map((d, s) => index[s].get(keyOf(d)));
      let n = T.root, ranges = H.map(hs => hs.map(() => 1)), protect = null;
      const steps = [];
      while (!n.leaf) {
        const t = Date.now(), { strategy, next } = decide(n, ranges, protect);
        onDecision?.(n, ranges, strategy);
        const theirs = choose?.(n, strategy, hand[n.who], cups, ranges, next), act = theirs ?? pick(rng, strategy[hand[n.who]]);
        steps.push({ act: n.acts[act], who: n.who, width: n.acts.length, ms: Date.now() - t, ...(theirs !== undefined && theirs !== null ? { outside: true } : {}) });
        ranges = ranges.map((rs, s) => {
          if (s !== n.who) return rs;
          const r = rs.map((x, h) => x * strategy[h][act]);
          // a move the engine gave no weight with any hand (an outside player's): it can't place them, so back to the prior
          return r.some(x => x > 0) ? r : rs.map(() => 1);
        });
        protect = next[act] ?? null;
        n = n.kids[act];
      }
      return { steps, leaf: n, cups };
    },
  };
}

if (!!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { seeded } = await import("../../seats.js");
  const [a, b, rounds] = process.argv.slice(2, 5).map(Number), opt = (k, d) => { const x = process.argv.find(y => y.startsWith(`${k}=`)); return x ? x.slice(k.length + 1) : d; };
  const player = makePlayer({ a, b, blueprint: opt("blueprint", "uniform"), passes: Number(opt("passes", 30)), top: Number(opt("top", 0)) }), rng = seeded(Number(opt("seed", 1)));
  for (let r = 0; r < rounds; r++) {
    const t0 = Date.now(), { steps } = player.round(rng, r % 2);
    console.log(`round ${r + 1}: ${((Date.now() - t0) / 1000).toFixed(1)} s, ${steps.length} decisions: ${steps.map(s => `${s.act} (${s.width} actions, ${s.ms} ms)`).join(", ")}`);
  }
}

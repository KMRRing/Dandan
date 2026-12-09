// ReBeL (Brown et al. 2020) for Liar's Dice (Fable 4 Dec 00:35Z): the engine's beliefs read bids as coin-flips because its
// blueprint never saw ranges. Here no blueprint: every decision is a depth-limited CFR+ solve whose cut is valued by a net
// on the public belief state (the public node and both seats' ranges, ld-value.mjs's valueNet/inputOf), asked afresh at each
// pass's ranges. Self-play walks public belief states (no dice dealt): at each it solves, writes the root's values per hand
// as the net's target, and moves by the solve's strategy weighted over the mover's range, the ranges following that
// strategy and nothing else. Each iteration trains the next net (ld_value.py) on all data so far.
// Small games are read exactly: the engine (continual re-solving with this frontier, no blueprint) against the best
// response, beside the old engine's and the equilibrium's. The first check is 1v1/2v1, before 3v3 spends real compute.
//
// usage: node lab/liars/ld-rebel.mjs <a> <b> <dir> [iterations=5] [states=4000] [passes=100] [targets=200] [depth=2]
//        [explore=0.25] [h=128,128] [epochs=1500] [decay=0.5 (0: latest iteration only)] [audit=0] [exact=1] [seed=1]
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { hands, lazyTree, solveSubgame, continualStrategy } from "./ld-engine.mjs";
import { bestResponse } from "./ld-small.mjs";
import { bidIndexOf, inputOf, mass, valueNet } from "./ld-value.mjs";
import { seeded } from "../../seats.js";

// Ranges floored with ε of uniform before the net sees them or a solve makes its targets (Fable 4 Dec 04:50Z, b2): a hand off
// the path otherwise has no defined value at a cut, and the root's regrets need exactly those (ld-cut-check.mjs: the root's
// exploitability falls 0.026 → 0.003 at 1v1; ld-cut-continual.mjs: continual 0.0078 at 100 passes against Modicum's 0.016).
export const floored = (r, eps) => { const mx = Math.max(...r, 1e-300); return r.map(x => (1 - eps) * x / mx + eps); };

/** A frontier from a value net asked at floored ranges, its values rescaled to the true opponent mass; zero before a net. */
export function frontierOf(j, H, bids, eps = 1e-3) {
  if (!j) return () => [H[0].map(() => 0), H[1].map(() => 0)];
  const net = valueNet(j, H, bids), n0 = H[0].length;
  const one = (n, reach) => {
    const fl = reach.map(r => floored(r, eps)), v = net(n, fl);
    return [0, 1].map(s => { const k = mass(H, 1 - s, reach[1 - s]) / (mass(H, 1 - s, fl[1 - s]) || 1); return v[s].map(x => x * k); });
  };
  if (net.two) return one;
  // a pass's cuts in one batch (solveSubgame primes them): the net's normalised values times the other seat's true mass
  return Object.assign(one, {
    batch: list => net.forwardBatch(list.map(({ n, reach }) => Float64Array.from(inputOf(n, reach.map(r => floored(r, eps)), H, bids))))
      .map((y, i) => [0, 1].map(s => { const m = mass(H, 1 - s, list[i].reach[1 - s]); return Array.from(s ? y.subarray(n0) : y.subarray(0, n0), x => x * m); })),
  });
}

/** The standing bid's height (its number of dice) at a public node, 0 at the opening. */
export const heightOf = n => { const bs = n.hist.trim().split(/\s+/).filter(t => /^\d/.test(t)); return bs.length ? Number(/^(\d+)/.exec(bs[bs.length - 1])[1]) : 0; };

/** Self-play over public belief states: `rounds` rounds from alternating starters; returns rows {x, y} for ld_value.py.
 *  `until(rows)` replaces the default stop (`states` rows) where the caller needs a quota the count alone doesn't give. */
export function selfPlay(a, b, H, bids, frontier, { rounds = Infinity, states = Infinity, passes, depth, explore, rng, eps = 1e-3, until = rs => rs.length >= states }) {
  const rows = [];
  for (let r = 0; r < rounds && !until(rows); r++) {
    let n = lazyTree(a, b, r % 2).root, ranges = [H[0].map(() => 1), H[1].map(() => 1)];
    while (!n.leaf) {
      // the solve and its targets at floored ranges, so every hand's value is defined; moves and beliefs follow the true ones
      const fl = ranges.map(r => floored(r, eps)), { strategy, values } = solveSubgame(n, H, fl, { iters: passes, depth, frontier });
      const y = [0, 1].flatMap(s => { const m = mass(H, 1 - s, fl[1 - s]) || 1; return values[s].map(v => +(v / m).toFixed(5)); });
      rows.push({ x: inputOf(n, fl, H, bids).map(v => +v.toFixed(5)), y, at: { n, fl } });
      const me = n.who, w = H[me].map((h, i) => h.p * ranges[me][i]), t = w.reduce((s, x) => s + x, 0);
      const marginal = n.acts.map((_, ai) => w.reduce((s, x, i) => s + x * strategy[i][ai], 0) / t);
      const ps = rng() < explore ? n.acts.map(() => 1 / n.acts.length) : marginal;
      let u = rng(), ai = 0;
      for (; ai < ps.length - 1; ai++) { u -= ps[ai]; if (u < 0) break; }
      const next = [ranges[0], ranges[1]];
      next[me] = ranges[me].map((x, i) => x * strategy[i][ai]);
      if (!next[me].some(x => x > 1e-12)) break;                 // an explored move the mover never makes
      const mx = Math.max(...next[me]); next[me] = next[me].map(x => x / mx);
      ranges = next; n = n.kids[ai];
    }
  }
  return rows;
}

/** The engine over this frontier, exactly: mean exploitability over both starters (best response averaged over seats). Walks
 *  the whole round, so 2v2 at most: 3v3's has 8e11 nodes, and a read there is of a subtree (ld-read4.mjs). */
export function exploitability(a, b, H, frontier, { passes, depth }) {
  let e = 0;
  for (const s of [0, 1]) {
    const T = lazyTree(a, b, s), sig = continualStrategy(T, H, passes, { depth, frontier }), f = (n, h) => sig(n, h);
    e += (bestResponse(T, H, 0, f) + bestResponse(T, H, 1, f)) / 2;
  }
  return e / 2;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [a, b] = process.argv.slice(2, 4).map(Number), dir = process.argv[4];
  const opt = (k, d) => { const x = process.argv.find(y => y.startsWith(`${k}=`)); return x ? x.slice(k.length + 1) : d; };
  // the loop's fixes (Fable 4 Dec 22:55Z; a net fits exact labels to 0.0055, so the bootstrapped targets were the limit):
  // ≥ 4,000 states an iteration, targets solved at 200 passes, every iteration's states kept with each older iteration
  // weighted half the next, ~1,500 epochs warm-started from the last net
  const iterations = Number(opt("iterations", 5)), states = Number(opt("states", 4000)), passes = Number(opt("passes", 100)), depth = Number(opt("depth", 2));
  const targetPasses = Number(opt("targets", 200)), decay = Number(opt("decay", 0.5));
  const explore = Number(opt("explore", 0.25)), exact = opt("exact", "1") === "1", rng = seeded(Number(opt("seed", 1))), t0 = Date.now();
  const min = () => ((Date.now() - t0) / 60000).toFixed(1), H = [hands(a), hands(b)], bids = bidIndexOf(a, b);
  fs.mkdirSync(dir, { recursive: true });
  const data = `${dir}/data.jsonl`;
  fs.writeFileSync(data, JSON.stringify({ bids }) + "\n");
  let j = null;
  const kept = [];
  for (let it = 0; it <= iterations; it++) {
    const frontier = frontierOf(j, H, bids);
    if (exact) console.log(`ld-rebel ${a}v${b} iteration ${it} (${j ? `net ${it - 1}` : "zero frontier"}): engine exploitability ${exploitability(a, b, H, frontier, { passes, depth }).toFixed(4)} (${min()} min)`);
    if (it === iterations) break;
    const rows = selfPlay(a, b, H, bids, frontier, { states, passes: targetPasses, depth, explore, rng });
    // audit=k (Fable 5 Dec 02:55Z): k of this iteration's states labelled exactly too (a full solve of the subgame at the
    // same floored ranges), to see how far the loop's own targets drift from the truth
    const audit = Number(opt("audit", 0));
    if (audit) {
      let d = 0, m = 0;
      for (const r of rows.slice(0, audit)) {
        const { values } = solveSubgame(r.at.n, H, r.at.fl, { iters: targetPasses });
        const exactY = [0, 1].flatMap(s => { const ms = mass(H, 1 - s, r.at.fl[1 - s]) || 1; return values[s].map(v => v / ms); });
        exactY.forEach((v, i) => { d += Math.abs(v - r.y[i]); m++; });
      }
      console.log(`  iteration ${it}: loop targets against exact labels on ${Math.min(audit, rows.length)} states: mean abs gap ${(d / m).toFixed(5)}`);
    }
    kept.push(rows.map(({ at, ...r }) => r));
    // decay 0 keeps only the latest iteration (0⁰ = 1)
    const weighted = kept.flatMap((rs, k) => rs.map(r => ({ ...r, w: +(decay ** (kept.length - 1 - k)).toFixed(6) }))).filter(r => r.w > 0);
    fs.writeFileSync(data, JSON.stringify({ bids }) + "\n" + weighted.map(r => JSON.stringify(r)).join("\n") + "\n");
    const out = `${dir}/net-${it}.json`;
    const log = execFileSync("python3", [new URL("./ld_value.py", import.meta.url).pathname, data, "--out", out, "--h", opt("h", "128,128"), "--epochs", opt("epochs", "1500"), ...(j ? ["--init", `${dir}/net-${it - 1}.json`] : [])], { encoding: "utf8" });
    console.log(`  iteration ${it}: ${rows.length} states; ${log.trim().split("\n").filter(l => /epoch/.test(l)).pop()} (${min()} min)`);
    j = JSON.parse(fs.readFileSync(out, "utf8"));
  }
}

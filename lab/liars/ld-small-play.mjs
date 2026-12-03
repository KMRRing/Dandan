// Two strategies played against each other exactly on a small game (Fable 3 Dec 02:15Z, the bluffing diagnostic): every deal
// and every line weighted by its chance, no sampling. Paired: A takes each seat and each seat bids first in turn, so the
// game's own value cancels and A's score is A's edge. Per side it reports what ld-freq.mjs reads at 5×5 from sampled games:
// calls (开 and 劈) as a share of moves and their win rate, 劈 alone, and the side's own bids false when challenged.
//
// usage: node lab/liars/ld-small-play.mjs <a> <b> [iterations=2000] [--bot hard] [--samples 64]
//   the exact equilibrium (CFR+ to `iterations`) in self-play, and, with --bot, against Codex's bot
import { hands, tree, solver, botStrategy, OPTS } from "./ld-small.mjs";
import { tableCount } from "./codex/boast-rules.js";

const blank = () => ({ moves: 0, calls: 0, callWins: 0, pis: 0, piWins: 0, challenged: 0, falseBids: 0 });

/** A's edge (stakes a round) and both sides' frequencies when A and B (each (T, node, hand) → probabilities) meet. */
export function play(trees, H, A, B) {
  const side = [blank(), blank()];                               // 0 is A, 1 is B
  let edge = 0;
  for (const T of trees) for (const aSeat of [0, 1]) {
    const sigOf = seat => (seat === aSeat ? A : B), sideOf = seat => (seat === aSeat ? 0 : 1), w = 1 / (2 * trees.length);
    const walk = (n, r) => {
      if (n.leaf) {
        let m = 0, held = 0;
        for (let i = 0; i < H[0].length; i++) if (r[0][i]) for (let j = 0; j < H[1].length; j++) if (r[1][j]) {
          const x = r[0][i] * r[1][j] * H[0][i].p * H[1][j].p;
          m += x;
          if (tableCount([H[0][i].dice, H[1][j].dice], n.bid, OPTS) >= n.bid.n) held += x;
        }
        const c = side[sideOf(n.challenger)], b = side[sideOf(n.bid.s)], won = m - held;
        c.calls += w * m; c.callWins += w * won;
        if (n.stake > 1) { c.pis += w * m; c.piWins += w * won; }
        b.challenged += w * m; b.falseBids += w * won;
        const toChallenger = (won - held) * n.stake;              // the loser pays the stake
        edge += w * (sideOf(n.challenger) === 0 ? toChallenger : -toChallenger);
        return;
      }
      const me = n.who, ps = H[me].map((_, h) => (r[me][h] ? sigOf(me)(T, n, h) : null));
      if (!n.afterPi) side[sideOf(me)].moves += w * r[me].reduce((s, x, h) => s + x * H[me][h].p, 0) * r[1 - me].reduce((s, x, h) => s + x * H[1 - me][h].p, 0);
      n.kids.forEach((k, ai) => {
        const next = [r[0], r[1]];
        next[me] = r[me].map((x, h) => (x ? x * ps[h][ai] : 0));
        if (next[me].some(x => x > 0)) walk(k, next);
      });
    };
    walk(T.root, [H[0].map(() => 1), H[1].map(() => 1)]);
  }
  return { edge, side };
}

export const describe = (name, s) => `${name}: calls ${(100 * s.calls / s.moves).toFixed(1)}% of moves, won ${(100 * s.callWins / s.calls).toFixed(1)}%; 劈 ${(100 * s.pis / s.moves).toFixed(1)}% of moves, won ${(100 * s.piWins / (s.pis || 1)).toFixed(1)}%; own bids false when challenged ${(100 * s.falseBids / s.challenged).toFixed(1)}%`;

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2), flag = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const [a, b] = args.slice(0, 2).map(Number), iters = Number(args[2] && !args[2].startsWith("--") ? args[2] : 2000);
  const H = [hands(a), hands(b)], trees = [tree(a, b, 0), tree(a, b, 1)], solvers = trees.map(T => solver(T, H));
  for (let t = 1; t <= iters; t++) solvers.forEach(s => s.step(t));
  const eq = (T, n, h) => solvers[trees.indexOf(T)].avg(n, h);
  const self = play(trees, H, eq, eq);
  console.log(`ld-small-play ${a}v${b}, equilibrium after ${iters} CFR+ passes, in self-play (both sides pooled):`);
  const pool = Object.fromEntries(Object.keys(self.side[0]).map(k => [k, self.side[0][k] + self.side[1][k]]));
  console.log(`  ${describe("equilibrium", pool)}`);
  const level = flag("--bot", null);
  if (level) {
    const bot = await botStrategy(level, Number(flag("--samples", 64)), a, b), r = play(trees, H, eq, bot);
    console.log(`  equilibrium against ${level}, paired: ${r.edge.toFixed(4)} stakes a round (must be ≥ 0)`);
    console.log(`  ${describe("equilibrium", r.side[0])}`);
    console.log(`  ${describe(level, r.side[1])}`);
  }
}

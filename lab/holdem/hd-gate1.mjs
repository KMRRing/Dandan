// Hold'em gate 1 (Fable 1 Dec 17:40Z): the 2-street game (hd-flop.mjs) at 5 big blinds on a grid of `points`, solved until
// on-grid exploitability is under 0.005 bb; prints progress every `step` passes and a JSON row at the end.
// usage: node lab/holdem/hd-gate1.mjs <points> [step]
import { flops, gameTree, makeSolver } from "./hd-flop.mjs";
const [points, step = 25] = process.argv.slice(2).map(Number), t0 = Date.now();
const F = flops(), tree = gameTree({ points }), s = makeSolver(tree, F);
console.log(`grid ${points}: ${tree.acting[0]} pre-flop and ${tree.acting[1]} flop acting nodes (each flop its own rows: ${tree.acting[1] * F.length}), ${tree.count} nodes in the shared tree`);
const r = s.converge(0.5, { step, max: 20000, log: (it, e, ms) => console.log(`  ${it} passes: ${(e.exploitability / 100).toFixed(5)} bb (seats ${e.br.map(x => (x / 100).toFixed(4))}), ${(ms / step / 1000).toFixed(2)} s a pass`) });
console.log(JSON.stringify({ points, passes: r.iters, onGrid: +(r.exploitability / 100).toFixed(5), seats: r.br.map(x => +(x / 100).toFixed(5)),
  minutes: +((Date.now() - t0) / 60000).toFixed(1), heapMB: Math.round(process.memoryUsage().heapUsed / 2 ** 20), rssMB: Math.round(process.memoryUsage().rss / 2 ** 20) }));

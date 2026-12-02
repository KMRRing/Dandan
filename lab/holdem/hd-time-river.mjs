// Full-size timing (Fable 2 Dec 12:00Z): one river decision at 100 big blinds on one core, 52-card deck, uniform ranges,
// raise grid tapering 16, 8, 4, then 2 with the raise count; ms a pass, memory, exploitability as passes run.
import { riverTree, boardTables, makeSolver, grid } from "./hd-river.mjs";
const deck = Array.from({ length: 52 }, (_, i) => i), board = [48, 37, 22, 9, 3];     // A, J, 7, 4, 2 of mixed suits
const tab = boardTables(board, deck), taper = k => [16, 8, 4][k] ?? 2;
const tree = riverTree({ pot: 2400, behind: 8800, sizes: (lo, hi, k) => grid(lo, hi, taper(k)) });
const rs = [0, 1].map(() => new Float64Array(tab.H).fill(1)), s = makeSolver(tree, tab);
console.log(`river at 100 bb, pot 2400, 8800 behind, grid 16/8/4/2: ${tree.acting} acting nodes, ${tab.H} live hands`);
let t = Date.now(); s.run(rs, 1, 5); const pass = (Date.now() - t) / 5;
console.log(`${pass.toFixed(0)} ms a pass; heap ${Math.round(process.memoryUsage().heapUsed / 2 ** 20)} MB, rss ${Math.round(process.memoryUsage().rss / 2 ** 20)} MB`);
for (const [from, to] of [[6, 50], [51, 200]]) { t = Date.now(); s.run(rs, from, to); const e = s.exploit(rs); console.log(`${to} passes: ${(e.exploitability / 100).toFixed(4)} bb (${((Date.now() - t) / 1000).toFixed(0)} s)`); }

// Hold'em grid test, one river spot (Fable 1 Dec 17:40Z, 19:45Z): solve it exactly on a raise grid of `points` sizes until
// on-grid exploitability is under 0.005 bb, then read the any-size best response (hd-river-br.mjs: off-grid raises at the
// first raise of a line, so a lower bound). 20 spots at 10 big blinds on the 12-card deck: five board patterns (it has
// three cards a suit, so no flush; boards differ by rank pattern) at four pots. Ranges are uniform over the hands a
// board leaves: there's no engine yet to say which ranges it reaches (Exec 2 Dec).
// usage: node lab/holdem/hd-grid.mjs <points> <spot 0..19>
import { HANDS, riverTree, boardTables, makeSolver, grid } from "./hd-river.mjs";
import { anySize } from "./hd-river-br.mjs";

export const BOARDS = {
  "QQKKA two pair": [40, 41, 44, 45, 48],
  "KKAAQ two pair": [44, 45, 48, 49, 40],
  "QQQKA trips": [40, 41, 42, 44, 48],
  "QQQKK full house": [40, 41, 42, 44, 45],
  "AAAQK trips": [48, 49, 50, 40, 44],
};
export const POTS = [[200, 900], [400, 800], [800, 600], [1200, 400]];      // pot, and each stack behind (10 bb in all)
export const SPOTS = Object.entries(BOARDS).flatMap(([name, board]) => POTS.map(([pot, behind]) => ({ name, board, pot, behind })));

const [points, at] = process.argv.slice(2).map(Number), spot = SPOTS[at], bar = 0.5;         // 0.005 bb in chips
const tab = boardTables(spot.board), rs = [0, 1].map(() => Float64Array.from(tab.live, () => 1));
const spec = { pot: spot.pot, behind: spot.behind, sizes: (lo, hi) => grid(lo, hi, points) };
const tree = riverTree(spec), solver = makeSolver(tree, tab);
let t = Date.now();
const c = solver.converge(rs, bar);
const solveS = (Date.now() - t) / 1000;
t = Date.now();
const any = anySize({ tab, solver, ranges: rs, tree }, spec, { deviate: 1, perGap: 3, bar });
const row = {
  points, spot: at, board: spot.name, pot: spot.pot, behind: spot.behind, acting: tree.acting, iters: c.iters,
  onGrid: +(c.exploitability / 100).toFixed(5), anySize: +(any.exploitability / 100).toFixed(5), resolves: any.resolves,
  solveS, anyS: (Date.now() - t) / 1000, heapMB: Math.round(process.memoryUsage().heapUsed / 2 ** 20),
};
console.log(JSON.stringify(row));

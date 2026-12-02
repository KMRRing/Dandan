// DCFR against CFR+ on the full-size river spot (100 bb, 52 cards, taper 16/8/4/2): exploitability as passes run.
import { riverTree, boardTables, makeSolver, grid } from "./hd-river.mjs";
const deck = Array.from({ length: 52 }, (_, i) => i), tab = boardTables([48, 37, 22, 9, 3], deck), taper = k => [16, 8, 4][k] ?? 2;
const tree = riverTree({ pot: 2400, behind: 8800, sizes: (lo, hi, k) => grid(lo, hi, taper(k)) });
const rs = [0, 1].map(() => new Float64Array(tab.H).fill(1));
for (const scheme of ["dcfr", "cfr+"]) {
  const s = makeSolver(tree, tab, { scheme }); let t = 0; const t0 = Date.now(), line = [];
  for (const to of [25, 50, 100, 150, 200]) { s.run(rs, t + 1, to); t = to; line.push(`${to}: ${(s.exploit(rs).exploitability / 100).toFixed(3)}`); }
  console.log(`${scheme}: ${line.join(", ")} bb (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}

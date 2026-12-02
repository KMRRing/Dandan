// Full-size timing, turn (Fable 2 Dec 14:05Z: measured, not estimated): the parts of one depth-limited turn decision at
// 100 big blinds on the 52-card deck offcrate deals, raise grid tapering 16, 8, 4, then 2. (1) The turn's own tree and one
// CFR+ pass over it with zero leaf values (the solver's share). (2) The leaves: turn-ending lines times the 44 river
// cards, each a value-net evaluation over the ranges; (3) one forward pass of such a net (2 x 1,326 ranges in, two hidden
// layers of 512, 2 x 1,326 values out) timed in JS here. Exact enumeration of the river behind every turn line would be
// about 1,900 x 44 x 3,632 river nodes a pass, so it's out at 52 cards.
import { riverTree, boardTables, makeSolver, grid } from "./hd-river.mjs";
const deck = Array.from({ length: 52 }, (_, i) => i), board = [48, 37, 22, 9];   // a turn board (the river solver's tables need
const tab = boardTables([...board, 3], deck), taper = k => [16, 8, 4][k] ?? 2;   // 5 cards; a 5th only sizes the live hands)
const tree = riverTree({ pot: 1200, behind: 9400, sizes: (lo, hi, k) => grid(lo, hi, taper(k)) });
let ends = 0; const walk = n => { if (!n.acts) { if (n.kind === "show") ends++; return; } n.kids.forEach(walk); }; walk(tree.root);
const rs = [0, 1].map(() => new Float64Array(tab.H).fill(1)), s = makeSolver(tree, tab);
let t = Date.now(); s.run(rs, 1, 5); const pass = (Date.now() - t) / 5;
console.log(`turn at 100 bb, pot 1200, 9400 behind, taper 16/8/4/2: ${tree.acting} acting nodes, ${ends} lines that reach the river; solver ${pass.toFixed(0)} ms a pass over ${tab.H} hands`);
// a value net's forward pass, as the leaves would need it
const I = 2 * 1326, Hd = 512, O = 2 * 1326, layer = (n, m) => ({ w: Float32Array.from({ length: n * m }, () => Math.random() * 0.02 - 0.01), b: new Float32Array(m), n, m });
const L = [layer(I, Hd), layer(Hd, Hd), layer(Hd, O)], x0 = Float32Array.from({ length: I }, Math.random);
const fwd = x => L.reduce((v, l, k) => { const y = new Float32Array(l.m); for (let j = 0; j < l.m; j++) { let a = l.b[j]; for (let i = 0; i < l.n; i++) a += v[i] * l.w[i * l.m + j]; y[j] = k < 2 ? Math.max(0, a) : a; } return y; }, x);
fwd(x0); t = Date.now(); for (let k = 0; k < 20; k++) fwd(x0); const net = (Date.now() - t) / 20;
const evals = ends * 44;
console.log(`value net ${I}-${Hd}-${Hd}-${O} (${((I * Hd + Hd * Hd + Hd * O) / 1e6).toFixed(1)}M multiply-adds): ${net.toFixed(1)} ms a forward pass in JS`);
console.log(`leaves: ${ends} lines x 44 river cards = ${evals.toLocaleString()} evaluations a pass, ${(evals * net / 1000).toFixed(0)} s a pass at that speed (unbatched)`);
console.log(`heap ${Math.round(process.memoryUsage().heapUsed / 2 ** 20)} MB, rss ${Math.round(process.memoryUsage().rss / 2 ** 20)} MB`);

// What deeper re-solving costs at sizes where the net is still asked (Fable 6 Dec 13:20Z): depth 4 matched the exact cut
// at 1v1 (0.0062 against 0.0060) mostly because 1v1's lines end before the cut. Per size and depth, over decisions drawn
// along random lines of play: the share of the subgame's lines that end at a cut rather than a challenge, cut queries per
// decision (frontier calls over the passes, counted), the solver's own time on one core (the frontier stubbed with zeros),
// and the value net's share (calls × one 256² forward at that size, timed here unbatched).
// usage: node lab/liars/ld-depth-cost.mjs <a> <b> [depths=2,3,4] [decisions=12] [passes=100] [seed=1]
import { hands, lazyTree, solveSubgame } from "./ld-engine.mjs";
import { seeded } from "../../seats.js";

const [a, b] = process.argv.slice(2, 4).map(Number), args = process.argv.slice(4), opt = (k, d) => args.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
const depths = opt("depths", "2,3,4").split(",").map(Number), D = Number(opt("decisions", 12)), passes = Number(opt("passes", 100)), rng = seeded(Number(opt("seed", 1)));
const H = [hands(a), hands(b)];

// decisions along random lines: from the root, random moves (bids and calls alike) until a leaf; each node met is a candidate
const points = [];
while (points.length < D) {
  let n = lazyTree(a, b, points.length % 2).root;
  const line = [];
  while (!n.leaf) { line.push(n); n = n.kids[Math.floor(rng() * n.kids.length)]; }
  points.push(line[Math.floor(rng() * line.length)]);
}

// a 256² net's forward at this size: in = bids so far + 2 + both seats' hands, out = both seats' hands
const nIn = lazyTree(a, b, 0).root.acts.length + 2 + H[0].length + H[1].length, nOut = H[0].length + H[1].length;
const forward = (() => {
  const L = [[nIn, 256], [256, 256], [256, nOut]].map(([i, o]) => ({ w: Float32Array.from({ length: i * o }, () => rng() - 0.5), i, o }));
  return x => L.reduce((v, l) => { const y = new Float32Array(l.o); for (let j = 0; j < l.o; j++) { let s = 0; for (let k = 0; k < l.i; k++) s += l.w[j * l.i + k] * v[k]; y[j] = Math.max(0, s); } return y; }, x);
})();
const x0 = new Float32Array(nIn).fill(0.1), tf = Date.now();
for (let i = 0; i < 2000; i++) forward(x0);
const perCall = (Date.now() - tf) / 2000;

console.log(`ld-depth-cost ${a}v${b}: ${H[0].length}/${H[1].length} hands, ${D} decisions, ${passes} passes; one 256² forward ${perCall.toFixed(3)} ms unbatched`);
for (const d of depths) {
  let cut = 0, end = 0, calls = 0, ms = 0;
  for (const n of points) {
    const walk = (m, k) => { if (m.leaf) { end++; return; } if (k >= d) { cut++; return; } m.kids.forEach(c => walk(c, k + 1)); };
    walk(n, 0);
    const zero = () => [H[0].map(() => 0), H[1].map(() => 0)], t = Date.now();
    solveSubgame(n, H, [H[0].map(() => 1), H[1].map(() => 1)], { iters: passes, depth: d, frontier: (...q) => { calls++; return zero(); } });
    ms += Date.now() - t;
  }
  const q = calls / D;
  console.log(`  depth ${d}: ${(100 * cut / (cut + end)).toFixed(1)}% of lines end at a cut; ${(cut / D).toFixed(0)} cut nodes and ${q.toFixed(0)} cut queries a decision; solver ${(ms / D / 1000).toFixed(2)} s, net ${(q * perCall / 1000).toFixed(2)} s unbatched a decision`);
}

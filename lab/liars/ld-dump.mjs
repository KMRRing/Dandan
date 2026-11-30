// Liar's Dice: depth-2 re-solves dumped for the torch path (lab/liars/ld_resolve_torch.py; Fable 30 Nov 01:05Z, the 5×5
// re-solve's batched products): each one's shape (the root's actions, the opponent's under each, down to leaves and cut
// nodes), its matrices shared by public state (a leaf's payoffs by bid, caller and stake; a cut's four continuations,
// the searcher's blueprint below), its ranges and protected values, and, with check, what the JS solver answers.
// Matrices go to <out>.bin as float32 (5×5's opening is about 200 MB), the rest to <out> as JSON with offsets.
// usage: node lab/liars/ld-dump.mjs <a> <b> <blueprint net|uniform> <out.json> [count=6] [passes=30] [check=1]
//        (at 5×5 the tree is grown lazily and only the opening is dumped; the JS answer there would take hours, so no check)
import fs from "node:fs";
import { hands, tree, lazyTree, solveSubgame, continualStrategy, modicum, payoffMatrix, leafU, BIASES } from "./ld-engine.mjs";
import { policyNet } from "./ld-policy.mjs";

const [a, b, net, out] = process.argv.slice(2), opt = (k, d) => Number((process.argv.find(x => x.startsWith(`${k}=`)) || `=${d}`).split("=")[1]);
const H = [hands(+a), hands(+b)], big = H[0].length * H[1].length > 2000, passes = opt("passes", 30), check = opt("check", big ? 0 : 1);
const T = big ? lazyTree(+a, +b, 0) : tree(+a, +b, 0);
const blue = net === "uniform" ? Object.assign(n => n.acts.map(() => 1 / n.acts.length), { markov: true }) : (j => policyNet(j, H, j.bids))(JSON.parse(fs.readFileSync(net, "utf8")));
const memo = [0, 1].map(() => Object.fromEntries(Object.keys(BIASES).map(k => [k, new Map()])));
let picks;
if (big) picks = [[T.root, H.map(h => h.map(() => 1)), null]];
else {
  // positions the engine meets, with their ranges and protected values: the opening, and wider ones from a short walk
  const seen = [];
  continualStrategy(T, H, 4, { depth: 2, frontierFor: me => modicum(H, blue, me, memo[me]), visit: (n, r, p) => { if (seen.length < 4000) seen.push([n, r, p]); } });
  const wide = seen.filter(([n]) => n.kids.length >= 6), count = opt("count", 6);
  picks = [seen[0], ...Array.from({ length: count - 1 }, (_, i) => wide[Math.floor((i + 1) * wide.length / count)])];
}
const chunks = [];
let at = 0;
const put = M => { const f = M instanceof Float32Array ? M : Float32Array.from(M); chunks.push(f); at += f.length; return at - f.length; };
const t0 = Date.now();
const dumps = picks.map(([root, ranges, protect]) => {
  const me = root.who, leaves = [], states = [], lIdx = new Map(), sIdx = new Map();
  const leaf = n => {
    const key = `${n.bid.n}${n.bid.z ? "z" : "w"}${n.bid.f}|${n.bid.s}|${n.challenger}|${n.stake}`;
    if (!lIdx.has(key)) { lIdx.set(key, leaves.length); leaves.push(put(leafU(n, H).flat())); }
    return { leaf: lIdx.get(key) };
  };
  const cut = n => {
    const key = `${n.hist.trim().split(" ").pop()}|${n.who}`;
    if (!sIdx.has(key)) { sIdx.set(key, states.length); states.push(Object.keys(BIASES).map(c => put(payoffMatrix(n, H, blue, me, BIASES[c], memo[me][c], true)))); }
    return { cut: sIdx.get(key) };
  };
  const shape = root.kids.map(k => (k.leaf ? leaf(k) : { node: k.kids.map(g => (g.leaf ? leaf(g) : cut(g))) }));
  const expect = check ? (r => ({ strategy: r.strategy, next: r.next }))(solveSubgame(root, H, ranges, { iters: passes, depth: 2, protect, frontier: modicum(H, blue, me, memo[me]) })) : null;
  return { me, hist: root.hist, ranges, protect, shape, leaves, states, expect };
});
const bin = Buffer.alloc(at * 4);
let o = 0;
for (const f of chunks) { Buffer.from(f.buffer, f.byteOffset, f.byteLength).copy(bin, o * 4); o += f.length; }
fs.writeFileSync(`${out}.bin`, bin);
fs.writeFileSync(out, JSON.stringify({ n: H.map(h => h.length), p: H.map(h => h.map(x => x.p)), passes, choices: Object.keys(BIASES).length, bin: `${out}.bin`, dumps }));
console.log(`ld-dump: ${dumps.length} re-solves to ${out} (+ ${(at * 4 / 1e6).toFixed(0)} MB of matrices; ${((Date.now() - t0) / 1000).toFixed(0)} s): ${dumps.map(d => `${d.shape.length} actions, ${d.states.length} cut states, ${d.leaves.length} leaf matrices`).join("; ")}`);

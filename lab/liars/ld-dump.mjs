// Liar's Dice: depth-2 re-solves dumped for the torch path (lab/liars/ld_resolve_torch.py; Fable 30 Nov 01:05Z, the 5×5
// re-solve's batched products on the GPU runner): each one's shape (the root's actions, the opponent's under each, down to
// leaves and cut nodes), its matrices shared by public state (a leaf's payoffs; a cut's four continuations, the searcher's
// blueprint below), its ranges and protected values, and what the JS solver answers, to check the torch path against.
// usage: node lab/liars/ld-dump.mjs <a> <b> <blueprint net> <out.json> [count=6] [passes=30]
import fs from "node:fs";
import { hands, tree, solveSubgame, continualStrategy, modicum, payoffMatrix, leafU, BIASES } from "./ld-engine.mjs";
import { policyNet } from "./ld-policy.mjs";

const [a, b, net, out] = process.argv.slice(2), opt = (k, d) => Number((process.argv.find(x => x.startsWith(`${k}=`)) || `=${d}`).split("=")[1]);
const H = [hands(+a), hands(+b)], T = tree(+a, +b, 0), j = JSON.parse(fs.readFileSync(net, "utf8")), blue = policyNet(j, H, j.bids), passes = opt("passes", 30);
const memo = [0, 1].map(() => Object.fromEntries(Object.keys(BIASES).map(k => [k, new Map()])));
// positions the engine meets, with their ranges and protected values: from a short continual walk (cheap passes)
const seen = [];
continualStrategy(T, H, 4, { depth: 2, frontierFor: me => modicum(H, blue, me, memo[me]), visit: (n, r, p) => { if (seen.length < 4000) seen.push([n, r, p]); } });
const wide = seen.filter(([n]) => n.kids.length >= 6), picks = [seen[0], ...Array.from({ length: opt("count", 6) - 1 }, (_, i) => wide[Math.floor((i + 1) * wide.length / opt("count", 6))])];   // the opening, and positions with room to search
const flat = M => Array.from(M, x => +x.toFixed(6));
const dumps = picks.map(([root, ranges, protect]) => {
  const me = root.who, leaves = [], states = [], lIdx = new Map(), sIdx = new Map();
  const leaf = n => { if (!lIdx.has(n)) { lIdx.set(n, leaves.length); leaves.push(flat(leafU(n, H).flat())); } return { leaf: lIdx.get(n) }; };
  const cut = n => {
    const key = `${n.hist.trim().split(" ").pop()}|${n.who}`;
    if (!sIdx.has(key)) { sIdx.set(key, states.length); states.push(Object.keys(BIASES).map(c => flat(payoffMatrix(n, H, blue, me, BIASES[c], memo[me][c], true)))); }
    return { cut: sIdx.get(key) };
  };
  const shape = root.kids.map(k => (k.leaf ? leaf(k) : { node: k.kids.map(g => (g.leaf ? leaf(g) : cut(g))) }));
  const r = solveSubgame(root, H, ranges, { iters: passes, depth: 2, protect, frontier: modicum(H, blue, me, memo[me]) });
  return { me, hist: root.hist, ranges, protect, shape, leaves, states, expect: { strategy: r.strategy, next: r.next } };
});
fs.writeFileSync(out, JSON.stringify({ n: H.map(h => h.length), p: H.map(h => h.map(x => x.p)), passes, choices: Object.keys(BIASES).length, dumps }));
console.log(`ld-dump: ${dumps.length} re-solves to ${out} (${dumps.map(d => `${d.shape.length} actions, ${d.states.length} cut states`).join("; ")})`);

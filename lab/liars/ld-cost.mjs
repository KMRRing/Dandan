// Cost of the "rebel1-hybrid-plain" recipe (depth-2 re-solves with a value net, exact plain solve under `exact` nodes) at a
// given size, before training anything: per standing-bid height, the share of public nodes whose subtree is under the limit,
// the largest subtree, cut queries per decision, and wall time of a depth-2 re-solve and of an exact solve.
// usage: node --max-old-space-size=6000 lab/liars/ld-cost.mjs <a> <b> [net=<value net>|random] [policy=<policy net>] [rounds=30] [per=2] [passes=100] [exact=50000] [exactiters=200] [seed=1]
import fs from "node:fs";
import { hands, lazyTree, solveSubgame } from "./ld-engine.mjs";
import { bidsAfter, roll } from "./codex/boast-rules.js";
import { OPTS } from "./ld-small.mjs";
import { frontierOf, heightOf } from "./ld-rebel.mjs";
import { policyNet } from "./ld-policy.mjs";
import { seeded } from "../../seats.js";

const [a, b] = process.argv.slice(2, 4).map(Number), opt = (k, d) => { const x = process.argv.find(y => y.startsWith(`${k}=`)); return x ? x.slice(k.length + 1) : d; };
const rounds = +opt("rounds", 30), per = +opt("per", 2), passes = +opt("passes", 100), LIM = +opt("exact", 50000), eIters = +opt("exactiters", 200), cap = a + b;
const H = [hands(a), hands(b)], rng = seeded(+opt("seed", 1));
const key = x => `${x.n}${x.z ? "z" : "w"}${x.f}`;

// (1) subtree sizes by DP: a node's subtree depends only on the standing bid (and mover, symmetric). Counts nodes as ld-round's
// `small` does: the node, its children, kai leaf, pi node and its two leaves.
const size = new Map(), succ = new Map(), bidOf = new Map();
const sz = prev => {
  const k = prev ? key(prev) : "";
  if (size.has(k)) return size.get(k);
  const nx = bidsAfter(prev, 2, OPTS, cap); succ.set(k, nx.map(key)); if (prev) bidOf.set(k, prev);
  let s = 1 + (prev ? 4 : 0);
  for (const x of nx) s += sz(x);
  size.set(k, s); return s;
};
sz(null);
// history count reaching each standing bid (public decision nodes = histories), root = 1
const hist = new Map([["", 1]]);
const topo = []; { const seen = new Set(), dfs = k => { if (seen.has(k)) return; seen.add(k); (succ.get(k) || []).forEach(dfs); topo.push(k); }; dfs(""); topo.reverse(); }
for (const k of topo) for (const c of succ.get(k) || []) hist.set(c, (hist.get(c) || 0) + hist.get(k));
const heightKey = k => (k ? bidOf.get(k).n : 0);
const hs = [...new Set(topo.map(heightKey))].sort((x, y) => x - y), row = {};
for (const h of hs) row[h] = { states: 0, under: 0, hist: 0, histUnder: 0, max: 0, play: 0, playUnder: 0, cuts: [], t2: [], te: [], sizes: [] };
for (const k of topo) {
  const r = row[heightKey(k)], s = size.get(k), w = hist.get(k) * (k ? 2 : 1);   // the bid's node and its pi node
  r.states++; r.hist += w; r.max = Math.max(r.max, s); if (s < LIM) { r.under++; r.histUnder += w; }
}

// (2) sample play from the blueprint (or random-legal), counting decisions and measuring the cuts and times
const vj = opt("net", "random");
let bidsList = null, blue = null;
const pj = opt("policy", "");
if (pj) { const j = JSON.parse(fs.readFileSync(pj, "utf8")); bidsList = j.bids; blue = policyNet(j, H, j.bids); }
else bidsList = [...new Set([...size.keys()].filter(k => k))].sort();
let net;
if (vj === "random") {
  const nin = bidsList.length + 2 + H[0].length + H[1].length, nout = H[0].length + H[1].length, hid = +opt("hidden", 256), R = () => (rng() - 0.5) * 0.2;
  const L = (n, k) => ({ n, k, w: Array.from({ length: n * k }, R), b: new Array(n).fill(0) });
  net = { bids: bidsList, layers: [L(hid, nin), L(hid, hid), L(nout, hid)] };
} else net = JSON.parse(fs.readFileSync(vj, "utf8"));
const nin = net.layers[0].k, nparams = net.layers.reduce((s, l) => s + l.n * l.k + l.n, 0);
const frontier = frontierOf(net, H, net.bids);
const cutsOf = (n, depth = 2) => { let c = 0; const w = (m, d) => { if (m.leaf) return; if (d >= depth) { c++; return; } m.kids.forEach(k => w(k, d + 1)); }; w(n, 0); return c; };
const pick = p => { let x = rng(), i = 0; for (; i < p.length - 1 && (x -= p[i]) > 0; i++); return i; };
const index = H.map(hs => new Map(hs.map((h, i) => [h.key, i])));
const ranges = [H[0].map(() => 1), H[1].map(() => 1)], taken = {};
let decisions = 0, nRounds = 0;
const mem0 = process.memoryUsage().heapUsed;
for (let r = 0; r < rounds; r++) {
  const cups = [roll(rng, OPTS).slice(0, a), roll(rng, OPTS).slice(0, b)], hand = cups.map((d, s) => index[s].get([...d].sort((x, y) => x - y).join("")));
  let n = lazyTree(a, b, r % 2).root; nRounds++;
  while (!n.leaf) {
    decisions++;
    const h = heightOf(n), R = row[h], s = size.get(n.afterPi ? "" : (n.hist.trim().split(" ").filter(x => /^\d+[zw]\d$/.test(x)).pop() || ""));
    R.play++; if (s < LIM || n.afterPi) R.playUnder++;
    if (!n.afterPi && (taken[h] || 0) < per) {
      taken[h] = (taken[h] || 0) + 1;
      R.sizes.push(s); R.cuts.push(cutsOf(n));
      const exact = s < LIM;
      let t = Date.now(); solveSubgame(n, H, ranges, { iters: passes, depth: 2, frontier }); R.t2.push((Date.now() - t) / 1000);
      if (exact) { t = Date.now(); solveSubgame(n, H, ranges, { iters: eIters }); R.te.push((Date.now() - t) / 1000); }
      console.error(`h${h} size ${s} cuts ${R.cuts.at(-1)} t2 ${R.t2.at(-1)}s${exact ? ` exact ${R.te.at(-1)}s heap ${((process.memoryUsage().heapUsed) / 1e6).toFixed(0)}MB` : ""}`);
    }
    const act = blue ? pick(blue(n, hand[n.who])) : Math.floor(rng() * n.acts.length);
    n = n.kids[act];
  }
}
const f = (x, d = 2) => (x === undefined || isNaN(x) ? "-" : (+x).toPrecision(d));
const med = xs => xs.length ? [...xs].sort((p, q) => p - q)[xs.length >> 1] : NaN;
console.log(`${a}v${b}: hands ${H[0].length} x ${H[1].length}, bids ${bidsList.length}, net input ${nin}, output ${net.layers.at(-1).n}, params ${nparams} (${(nparams * 8 / 1e6).toFixed(1)} MB as doubles); total nodes ${size.get("")}; sampled ${nRounds} rounds, ${decisions} decisions`);
console.log("h | states | %states<lim | %histories<lim | max subtree | %played<lim | decisions | median cuts | median t_depth2 s | median t_exact s");
for (const h of hs) { const R = row[h]; console.log([h, R.states, f(100 * R.under / R.states, 3), f(100 * R.histUnder / R.hist, 3), R.max, f(100 * R.playUnder / (R.play || NaN), 3), R.play, f(med(R.cuts)), f(med(R.t2)), f(med(R.te))].join(" | ")); }
console.log(`heap delta ${((process.memoryUsage().heapUsed - mem0) / 1e6).toFixed(0)} MB; rss ${(process.memoryUsage().rss / 1e6).toFixed(0)} MB; decisions/round ${(decisions / nRounds).toFixed(2)}`);

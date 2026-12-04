// The sampled-iterate read (Fable 4 Dec 02:40Z and 12:45Z): ReBeL's safe play draws one CFR pass per decision, plays that
// pass's strategy and updates beliefs by it, so what's played is a mixture over draws; it must be read as that mixture,
// not as a best response to one draw. K continual re-solves, each with its own draws, are K full strategies; their uniform
// mixture is, by Kuhn's theorem, the behaviour strategy that at each node averages the K tables weighted by the mover's own
// reach under each. Read exactly, beside the K tables one by one and the engine playing the average.
// usage: node lab/liars/ld-sampled-read.mjs <a> <b> [cut=b2|modicum] [k=8] [passes=100] [inner=200] [eps=1e-3] [starters=0,1] [seed=1] [gadget=1] [floor=0]
import { hands, tree, solveSubgame, continualStrategy, modicum, BIASES } from "./ld-engine.mjs";
import { bestResponse, solver } from "./ld-small.mjs";
import { seeded } from "../../seats.js";

const [a, b] = process.argv.slice(2, 4).map(Number), opt = (k, d) => { const x = process.argv.find(y => y.startsWith(`${k}=`)); return x ? x.slice(k.length + 1) : d; };
const H = [hands(a), hands(b)], K = Number(opt("k", 8)), passes = Number(opt("passes", 100)), inner = Number(opt("inner", 200)), eps = Number(opt("eps", 1e-3));
const gadget = opt("gadget", "1") === "1", floor = Number(opt("floor", 0)), cutKind = opt("cut", "b2"), seed = Number(opt("seed", 1)), t0 = Date.now(), min = () => ((Date.now() - t0) / 60000).toFixed(0);
const mass = (s, r) => r.reduce((t, x, h) => t + x * H[s][h].p, 0);
const b2 = (n, reach) => {
  const fl = reach.map(r => { const mx = Math.max(...r, 1e-300); return r.map(x => (1 - eps) * x / mx + eps); });
  const { values } = solveSubgame(n, H, fl, { iters: inner });
  return [0, 1].map(s => values[s].map(v => (v / mass(1 - s, fl[1 - s])) * mass(1 - s, reach[1 - s])));
};

/** Each node's own-reach for its mover under table `sig`, per hand. */
function ownReach(T, sig) {
  const R = new Map(), walk = (n, r) => {
    if (n.leaf) return;
    R.set(n, r[n.who]);
    n.kids.forEach((k, ai) => { const next = [r[0], r[1]]; next[n.who] = r[n.who].map((x, h) => (x ? x * sig(n, h)[ai] : 0)); walk(k, next); });
  };
  walk(T.root, [H[0].map(() => 1), H[1].map(() => 1)]);
  return R;
}

const read = (T, sig) => (bestResponse(T, H, 0, sig) + bestResponse(T, H, 1, sig)) / 2;
for (const s of opt("starters", "0,1").split(",").map(Number)) {
  const T = tree(a, b, s);
  let frontierOpts;
  if (cutKind === "modicum") {
    const bp = solver(T, H); for (let t = 1; t <= 30; t++) bp.step(t);
    const blue = (n, h) => bp.avg(n, h), memo = [0, 1].map(() => Object.fromEntries(Object.keys(BIASES).map(k => [k, new Map()])));
    frontierOpts = { frontierFor: me => modicum(H, blue, me, memo[me]) };
  } else frontierOpts = { frontier: b2 };
  const avg = continualStrategy(T, H, passes, { depth: 2, ...frontierOpts, floor });
  console.log(`starter ${s}, cut ${cutKind}, ${passes} passes: playing the average ${read(T, avg).toFixed(4)} (${min()} min)`);
  const tables = [], reaches = [];
  for (let k = 0; k < K; k++) {
    const sig = continualStrategy(T, H, passes, { depth: 2, ...frontierOpts, gadget, floor, sample: seeded(seed * 1000 + 17 * s + k) });
    tables.push(sig); reaches.push(ownReach(T, sig));
    console.log(`  draw set ${k}: alone ${read(T, sig).toFixed(4)} (${min()} min)`);
  }
  const mix = (n, h) => {
    let w = 0; const p = n.acts.map(() => 0);
    tables.forEach((sig, k) => { const x = reaches[k].get(n)?.[h] ?? 0; if (x) { w += x; sig(n, h).forEach((q, ai) => { p[ai] += x * q; }); } });
    if (!w) { tables.forEach(sig => sig(n, h).forEach((q, ai) => { p[ai] += q / K; })); return p; }
    return p.map(q => q / w);
  };
  console.log(`ld-sampled-read ${a}v${b} starter ${s}, cut ${cutKind}, ${passes} passes: the mixture of ${K} draw sets ${read(T, mix).toFixed(4)} (${min()} min)`);
}

// Liar's Dice: where rebel1 loses against Modicum (Fable 7 Dec 15:45Z, diagnosis read 1). Two gate arms on the same deals and
// the same opponent (an exploiter or Modicum's own side), paired by deal and round. Where the two engines' rounds play the same
// moves they score the same; a round's difference comes from the first move where they part. Each round's difference is
// put on that move's stage: "late" when the subtree below it is under the 50,000 nodes an exact solve takes (ld-late-labels),
// else "early"; and by the height of the standing bid (dice bid, 0 = the opening). The stage's share of the gap is the mean
// over all rounds of its differences, so the shares add up to the whole gap. Also: each arm's deals missing from the other
// (Fable 17:48Z: lost shards should be spread evenly). Read-only.
// usage: node lab/ld-gate-stage.mjs <arm A> <arm B> [a=2] [b=1]
import { labStore } from "./lib.mjs";
import { lazyTree } from "./liars/ld-engine.mjs";

const store = await labStore(), [A, B] = process.argv.slice(2, 4), opt = (k, d) => Number(process.argv.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d);
const a = opt("a", 2), b = opt("b", 1), CAP = 50000;
async function rows(id) {
  const out = new Map();
  for (const n of (await store.list(`results/${id}/`)).filter(n => /part-\d+\.jsonl$/.test(n))) {
    for (const l of ((await store.get(n)) || "").split("\n")) if (l.startsWith("{")) { const q = JSON.parse(l); out.set(q.pair, q); }
  }
  return out;
}
function size(n, left = { k: CAP }) {
  if (--left.k <= 0) return CAP;
  if (!n.leaf) for (const c of n.kids) { size(c, left); if (left.k <= 0) return CAP; }
  return CAP - left.k;
}
/** The stage of the first move where two rounds' move lists part: late or early, and the standing bid's height. */
function parting(starter, ma, mb) {
  const xs = ma.split(" ").map(t => t.replace(/^bot:/, "")), ys = mb.split(" ").map(t => t.replace(/^bot:/, ""));
  let n = lazyTree(a, b, starter).root, height = 0;
  for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
    if (xs[i] !== ys[i]) return { late: size(n) < CAP, height };
    const m = /^(\d+)/.exec(xs[i]); if (m) height = Number(m[1]);
    n = n.kids[n.acts.indexOf(xs[i])];
    if (!n || n.leaf) break;
  }
  return null;
}
const [ra, rb] = await Promise.all([rows(A), rows(B)]);
const shared = [...ra.keys()].filter(k => rb.has(k));
const byShard = m => { const c = {}; for (const k of m.keys()) { const s = k.split(".")[0]; c[s] = (c[s] || 0) + 1; } return c; };
const missA = [...rb.keys()].filter(k => !ra.has(k)), missB = [...ra.keys()].filter(k => !rb.has(k));
console.log(`${A}: ${ra.size} pairs, ${B}: ${rb.size}; shared ${shared.length}. Missing from ${A}: ${missA.length} (pair-index groups ${JSON.stringify(byShard(new Map(missA.map(k => [k, 1]))))}); from ${B}: ${missB.length} (${JSON.stringify(byShard(new Map(missB.map(k => [k, 1]))))})`);
const cells = {}, all = [];
for (const k of shared) {
  const pa = ra.get(k), pb = rb.get(k);
  pa.rounds.forEach((r, i) => {
    const q = pb.rounds[i]; if (!q) return;
    const d = r.score - q.score, p = parting(pa.starter, r.moves, q.moves);
    const key = p ? `${p.late ? "late" : "early"} | bid height ${p.height}` : "same moves";
    (cells[key] ||= []).push(d); all.push({ key, d });
  });
}
const N = all.length, f = x => (x >= 0 ? "+" : "") + x.toFixed(4);
const total = all.reduce((s, x) => s + x.d, 0) / N;
console.log(`${N} rounds; whole gap ${f(total)} stakes a round (${A} minus ${B})`);
const share = key => { const v = all.map(x => (x.key === key ? x.d : 0)), m = v.reduce((s, x) => s + x, 0) / N, sd = Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (N - 1)); return [m, sd / Math.sqrt(N)]; };
const sum = k => Object.keys(cells).filter(c => c.startsWith(k));
for (const stage of ["early", "late"]) {
  const v = all.map(x => (x.key.startsWith(stage) ? x.d : 0)), m = v.reduce((s, x) => s + x, 0) / N, se = Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (N - 1) / N);
  console.log(`${stage}: ${sum(stage).reduce((s, c) => s + cells[c].length, 0)} rounds part here, share ${f(m)} ± ${se.toFixed(4)}`);
}
for (const k of Object.keys(cells).sort()) { const [m, se] = share(k); console.log(`  ${k}: ${cells[k].length} rounds, share ${f(m)} ± ${se.toFixed(4)}`); }

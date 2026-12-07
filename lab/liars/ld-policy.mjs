// Liar's Dice's policy net, the blueprint Modicum's leaves need at sizes no CFR solve reaches (Exec 29 Nov 12:45Z): public
// state in (ld-value.mjs inputOf), for each hand of the seat to move a distribution over the round's actions (every bid,
// 开, 劈) out, the illegal ones masked. Trained on the engine's own strategies at the public states it reaches, each hand's
// row weighted by its reach (a hand that never gets there teaches nothing).
//
// data:  node lab/liars/ld-policy.mjs data <a> <b> <out.jsonl> [passes=100] [blueprint=<policy net> continuation=<value net> depth=2]
//        (with a blueprint and a continuation net, the engine that makes the data is the learned one: the loop)
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { hands, tree, continualStrategy, modicum } from "./ld-engine.mjs";
import { bidIndex, inputOf, historyOf, continuationNet } from "./ld-value.mjs";
import { seeded } from "../../seats.js";

/** The fixed action list: the bids in bidIndex()'s order, then 开 and 劈, and the bidder's answers to 劈 (take, 反劈). */
export const actionList = bids => [...bids, "kai", "pi", "take", "fanpi"];

// Weights come as number arrays or as base64 little-endian float32 (ld_policy.py packs them: 5v5's net is 144 MB as text).
const floats = v => {
  if (typeof v !== "string") return Float64Array.from(v);
  return Float64Array.from(new Float32Array(Uint8Array.from(Buffer.from(v, "base64")).buffer));   // copied: pooled Buffers can sit unaligned
};

/** A blueprint from a net file ({ actions, layers }): (node, hand) → the node's action probabilities. */
export function policyNet(j, H, bids) {
  const layers = j.layers.map(l => ({ ...l, w: floats(l.w), b: floats(l.b) })), acts = actionList(bids);
  // a net is for one size: its input carries both seats' hands (3 Dec: 5v5-p4 run at 2v1 read its inputs misaligned and
  // lost 1.4 stakes a round to Hard without complaint)
  const history = j.history === true, want = bids.length + 2 + H[0].length + H[1].length + (history ? 2 * bids.length : 0);
  if (layers[0].k !== want) throw new Error(`policy net takes ${layers[0].k} inputs; a ${H[0][0].dice.length}v${H[1][0].dice.length} state has ${want}: a net is for the size it was trained at`);
  const forward = x => layers.reduce((h, l, li) => {
    const y = new Float64Array(l.n);
    for (let o = 0; o < l.n; o++) { let s = l.b[o]; for (let i = 0; i < l.k; i++) s += l.w[o * l.k + i] * h[i]; y[o] = li < layers.length - 1 && s < 0 ? 0 : s; }
    return y;
  }, x);
  // weak, so a round's lazily grown tree (ld-engine.mjs lazyTree) can go once its round is over: a Map kept every node of every
  // round a shard played, and ld-late-labels grew past 1 GB in 3 minutes (7 Dec 2026, ops saw fleet machines drop)
  const cache = new WeakMap();
  // the blueprint is a strategy of the round, so it can't depend on ranges the search moves: it sees the public state with
  // the ranges the blueprint's own play implies, approximated by uniform ranges (the net then learns the round's average)
  return Object.assign((n, h) => {
    let rows = cache.get(n);
    if (!rows) {
      const x = inputOf(n, H.map(hs => hs.map(() => 1)), H, bids);
      if (history) { const hx = new Array(2 * bids.length).fill(0); for (const i of historyOf(n, bids)) hx[i] = 1; x.push(...hx); }
      const y = forward(x), K = acts.length, idx = n.acts.map(a => acts.indexOf(a));
      rows = H[n.who].map((_, hh) => {
        const z = idx.map(i => y[hh * K + i]), top = Math.max(...z), e = z.map(v => Math.exp(v - top)), t = e.reduce((a, v) => a + v, 0);
        return e.map(v => v / t);
      });
      cache.set(n, rows);
    }
    return rows[h];
  }, { markov: !history, history });                  // without history it sees only the last bid (exactContinuations keys on it);
                                                       // with it, continuations can't be shared across histories (bare play only, 3 Dec)
}

if (!!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === "data") {      // run as a program, not imported
  const [, , , a, b, out] = process.argv, arg = (k, d) => Number((process.argv.find(x => x.startsWith(`${k}=`)) || `=${d}`).split("=")[1]);
  const file = k => (process.argv.find(x => x.startsWith(`${k}=`)) || "").slice(k.length + 1), json = f => JSON.parse(fs.readFileSync(f, "utf8"));
  const H = [hands(+a), hands(+b)], trees = [tree(+a, +b, 0), tree(+a, +b, 1)], bids = bidIndex(trees), acts = actionList(bids);
  fs.writeFileSync(out, JSON.stringify({ bids, actions: acts, hands: H.map(h => h.map(x => x.key)) }) + "\n");
  let n = 0;
  for (const T of trees) {
    const seen = [];
    const learned = file("blueprint") && file("continuation") && (() => {
      const pj = json(file("blueprint")), blue = policyNet(pj, H, pj.bids), cj = json(file("continuation")), vals = continuationNet(cj, H, cj.bids);
      return { depth: arg("depth", 2), frontierFor: me => modicum(H, blue, me, undefined, vals(me)) };
    })();
    const sig = continualStrategy(T, H, arg("passes", 100), { ...(learned || {}), visit: (node, ranges) => seen.push([node, ranges]) });
    for (const [node, ranges] of seen) {
      const me = node.who, tot = ranges[me].reduce((s, x, i) => s + x * H[me][i].p, 0);
      if (!(tot > 0)) continue;
      fs.appendFileSync(out, JSON.stringify({
        x: inputOf(node, H.map(hs => hs.map(() => 1)), H, bids), who: me, legal: node.acts.map(x => acts.indexOf(x)),
        w: ranges[me].map((x, i) => x * H[me][i].p / tot), p: H[me].map((_, h) => sig(node, h)),
      }) + "\n");
      n++;
    }
  }
  console.log(`ld-policy: ${n} public states written to ${out}`);
}

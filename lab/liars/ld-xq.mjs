// The trained exploiter at Codex's size (Fable 3 Dec 10:25Z): ld-exploit.mjs's Q-net learner, trained against a blueprint
// net alone (no re-solving), then saved for ld-match.mjs's level=xq to play against the real engine. A blueprint's input
// is the last bid, who moves and whether 劈 is pending (its ranges are uniform), so its whole strategy is one table of
// ~400 rows, read once from the net (a history-aware net's grows with the histories met): millions of rounds then cost no net time on its side.
// The exploiter sees the public bids in full (who said which; the Markov input cost ~0.01 at 2v1), its own hand, and the
// blueprint's range implied by the blueprint's moves; never the blueprint's dice. Its score against the blueprint is read
// on paired deals (the same dice with the seats swapped).
//
// usage: node lab/liars/ld-xq.mjs <a> <b> blueprint=<net> out=<file> [rounds=2000000] [checks=8] [h=256] [lr=1e-3]
//        [batch=256] [eval=100000] [seed=1]
import fs from "node:fs";
import { hands, lazyTree } from "./ld-engine.mjs";
import { OPTS } from "./ld-small.mjs";
import { tableCount } from "./codex/boast-rules.js";
import { policyNet, actionList } from "./ld-policy.mjs";
import { qNet } from "./ld-exploit.mjs";
import { seeded } from "../../seats.js";

const BID = /^(\d+)([zw])(\d)$/;
const parse = k => { const [, n, z, f] = BID.exec(k); return { n: Number(n), z: z === "z" || f === "1", f: Number(f) }; };

/** The exploiter's view: its features at a node, given the bids said so far (index, seat), its hand and the other's range. */
export function viewer(H, bids) {
  const B = bids.length, size = B + 2 * B + 3 + H[0].length + H[1].length;
  const at = new Map(bids.map((k, i) => [k, i]));
  return {
    size,
    features(said, me, afterPi, opened, hand, theirs) {
      const x = new Float64Array(size), last = said[said.length - 1];
      if (last) x[last[0]] = 1;
      for (const [i, s] of said) x[B + (s === me ? 0 : B) + i] = 1;
      x[3 * B] = afterPi ? 1 : 0; x[3 * B + 1] = opened === me ? 1 : 0; x[3 * B + 2] = me;
      const o = 3 * B + 3, other = 1 - me;
      x[o + (me === 0 ? 0 : H[0].length) + hand] = 1;                      // own hand, in its seat's block
      const w = H[other].map((h, i) => h.p * theirs[i]), t = w.reduce((s, y) => s + y, 0) || 1;
      const ob = o + (other === 0 ? 0 : H[0].length);
      w.forEach((y, i) => { x[ob + i] = y / t; });
      return x;
    },
    index: k => at.get(k),
  };
}

/** A blueprint net as a table over its inputs: (last bid key, who, afterPi) → per hand, the node's action probabilities. */
export function blueprintTable(j, H) {
  const net = policyNet(j, H, j.bids), rows = new Map();
  return n => {
    // a history-aware net (3 Dec) depends on every bid, so its rows are keyed by the whole history
    const last = n.hist.trim().split(" ").filter(x => BID.test(x)).pop() || "", key = `${j.history ? n.hist : last}|${n.who}|${n.afterPi ? 1 : 0}`;
    if (!rows.has(key)) rows.set(key, H[n.who].map((_, h) => net(n, h)));
    return rows.get(key);
  };
}

/** A saved exploiter as a player: at node `n` (opened by `starter`), holding hand index `h`, against the other seat's range
 *  `theirs` (its strategy's posterior from the public moves), the greedy move's index. */
export function exploiterFrom(j, H) {
  const floats = v => Float64Array.from(new Float32Array(Uint8Array.from(Buffer.from(v, "base64")).buffer));
  const layers = j.layers.map(l => ({ n: l.n, k: l.k, w: floats(l.w), b: floats(l.b) })), V = viewer(H, j.bids);
  if (layers[0].k !== V.size) throw new Error(`exploiter takes ${layers[0].k} inputs; this size gives ${V.size}`);
  const q = x => layers.reduce((h, l, li) => {
    const y = new Float64Array(l.n);
    for (let o = 0; o < l.n; o++) { let s = l.b[o]; for (let i = 0; i < l.k; i++) s += l.w[o * l.k + i] * h[i]; y[o] = li < layers.length - 1 && s < 0 ? 0 : s; }
    return y;
  }, x);
  return (n, h, theirs, starter) => {
    const said = n.hist.trim().split(" ").filter(x => BID.test(x)).map((k, i) => [V.index(k), (starter + i) % 2]);
    const out = q(V.features(said, n.who, n.afterPi, starter, h, theirs)), l = n.acts.map(y => j.actions.indexOf(y));
    return l.reduce((bi, y, kk) => (out[y] > out[l[bi]] ? kk : bi), 0);
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [a, b] = process.argv.slice(2, 4).map(Number), H = [hands(a), hands(b)];
  const opt = (k, d) => { const x = process.argv.find(y => y.startsWith(`${k}=`)); return x ? x.slice(k.length + 1) : d; };
  const rounds = Number(opt("rounds", 2e6)), checks = Number(opt("checks", 8)), lr = Number(opt("lr", 1e-3)), Bt = Number(opt("batch", 256));
  const rng = seeded(Number(opt("seed", 1))), t0 = Date.now(), min = () => ((Date.now() - t0) / 60000).toFixed(0);
  const j = JSON.parse(fs.readFileSync(opt("blueprint"), "utf8")), bids = j.bids, acts = actionList(bids), V = viewer(H, bids);
  const blue = blueprintTable(j, H);
  const net = qNet([V.size, Number(opt("h", 256)), Number(opt("h", 256)), acts.length], rng);
  const pick = ps => { let u = rng(), i = 0; for (; i < ps.length - 1; i++) { u -= ps[i]; if (u < 0) break; } return i; };
  const pickHand = s => pick(H[s].map(h => h.p));
  const pay0 = (leaf, hand) => {                                           // seat 0's result
    const held = tableCount([H[0][hand[0]].dice, H[1][hand[1]].dice], leaf.bid, OPTS) >= leaf.bid.n;
    return (held ? leaf.challenger : leaf.bid.s) === 0 ? -leaf.stake : leaf.stake;
  };
  /** One round with the exploiter in `seat`: ε-greedy (ε 0 to play greedy); returns its result and its decisions. */
  const round = (k, seat, hand, eps) => {
    // a fresh lazy tree each round: one kept for the run holds every node it ever opened (the first run died of it at
    // ~300k rounds, 3 Dec)
    let n = lazyTree(a, b, k).root, theirs = H[1 - seat].map(() => 1);
    const said = [], mine = [];
    while (!n.leaf) {
      let ai;
      if (n.who === seat) {
        const x = V.features(said, seat, n.afterPi, k, hand[seat], theirs), l = n.acts.map(y => acts.indexOf(y));
        if (rng() < eps) ai = Math.floor(rng() * l.length);
        else { const q = net.q(x); ai = l.reduce((bi, y, kk) => (q[y] > q[l[bi]] ? kk : bi), 0); }
        mine.push({ x, a: l[ai] });
      } else {
        const rows = blue(n);
        ai = pick(rows[hand[n.who]]);
        theirs = theirs.map((y, h) => y * rows[h][ai]);
      }
      const act = n.acts[ai];
      if (BID.test(act)) said.push([V.index(act), n.who]);
      n = n.kids[ai];
    }
    return { g: (seat === 0 ? 1 : -1) * pay0(n, hand), mine };
  };
  // paired: each deal played twice from the same opener, the exploiter taking each cup in turn, so the deal's luck cancels
  const score = deals => {
    let s = 0, s2 = 0;
    for (let d = 0; d < deals; d++) {
      const k = rng() < 0.5 ? 0 : 1, hand = [pickHand(0), pickHand(1)];
      const m = (round(k, 0, hand, 0).g + round(k, 1, hand, 0).g) / 2;
      s += m; s2 += m * m;
    }
    const mean = s / deals;
    return [mean, Math.sqrt((s2 / deals - mean * mean) / deals)];
  };
  console.log(`ld-xq ${a}v${b}: exploiter (${V.size} inputs, ${acts.length} actions) against ${opt("blueprint")} alone`);
  let buffer = [], losses = 0, lossN = 0;
  const every = Math.round(rounds / checks);
  for (let r = 1; r <= rounds; r++) {
    const k = rng() < 0.5 ? 0 : 1, seat = rng() < 0.5 ? 0 : 1, eps = Math.max(0.05, 0.3 * (1 - r / (0.6 * rounds)));
    const { g, mine } = round(k, seat, [pickHand(0), pickHand(1)], eps);
    for (const m of mine) buffer.push({ ...m, g });
    if (buffer.length >= Bt) { losses += net.train(buffer.splice(0, Bt), lr); lossN++; }
    if (r % every === 0) {
      const [m, se] = score(Number(opt("eval", 1e5)) / checks);
      console.log(`  ${r} rounds (${min()} min): squared error ${(losses / (lossN || 1)).toFixed(3)}; greedy against the blueprint ${m.toFixed(4)} ± ${se.toFixed(4)} stakes a round (paired)`);
      losses = 0; lossN = 0;
    }
  }
  const [m, se] = score(Number(opt("eval", 1e5)));
  console.log(`ld-xq ${a}v${b}: final, greedy against the blueprint ${m.toFixed(4)} ± ${se.toFixed(4)} stakes a round over ${opt("eval", 1e5)} paired deals (${min()} min)`);
  const out = opt("out", "");
  if (out) { fs.writeFileSync(out, JSON.stringify({ a, b, blueprint: opt("blueprint"), bids, actions: acts, inputs: V.size, layers: net.layers() })); console.log(`  written ${out}`); }
}

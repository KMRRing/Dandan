// The GPU solver's reference (Fable 7 Dec, step 1: lab/holdem/gpu/hd_solve_t.py must match the JS DCFR on the same 200 river
// spots, values within 0.001 bb and the chosen move in at least 99% of hands): river spots made as hd-river-data.mjs makes
// them, solved by its DCFR to its bar, written with everything the GPU solver needs to replay the same solve: the betting tree,
// each live hand's showdown score, both ranges, the pass count, then the answers, both seats' root values and the root
// player's average strategy, per live hand (live = the 1,081 hands the board leaves, in hd-river.mjs's order).
// usage: node lab/holdem/hd-solve-ref.mjs <shard> <shards> <out> <spots> <first seed> [bar=0.05] [max=3000] [floor=0 (chips; hd-river.mjs)] [passes=0: exactly this many, no bar]
import fs from "node:fs";
import { score } from "./offcrate/holdem-eval.js";
import { riverTree, boardTables, makeSolver, grid } from "./hd-river.mjs";
import { DECK, STACK, taper, sampleRange } from "./hd-river-data.mjs";
import { seeded } from "../../seats.js";

/** The tree as plain JSON: acting { p, acts, kids } and terminals { kind, loser?, put }. */
const plain = n => (n.acts ? { p: n.p, acts: n.acts, kids: n.kids.map(plain) } : { kind: n.kind, ...(n.kind === "fold" ? { loser: n.loser } : {}), put: n.put });
const f = x => +x.toPrecision(9);

export function refSpot(rng, { bar = 0.05, max = 3000, step = 50, floor = 0, passes = 0, pot: fixedPot = 0 } = {}) {
  const deck = DECK.slice();
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  const board = deck.slice(0, 5), drawn = 2 * Math.round(100 * 50 ** rng()), pot = fixedPot || drawn, behind = STACK - pot / 2;   // a fixed pot for tests
  const tab = boardTables(board, DECK), rs = [sampleRange(tab, rng), sampleRange(tab, rng)];
  const tree = riverTree({ pot, behind, sizes: (lo, hi, k) => grid(lo, hi, taper(k)) });
  const s = makeSolver(tree, tab, { scheme: "dcfr", floor });
  // a fixed number of passes (Fable 14:05Z: the same iterations on both sides), or hd-river-data.mjs's run to the bar
  const c = passes ? (s.run(rs, 1, passes), { iters: passes, ...s.exploit(rs) }) : s.converge(rs, bar * 100, { step, max });
  const values = [0, 1].map(me => { const v = new Float64Array(tab.H); s.valuesAt(tree.root, me, rs[1 - me], v); return Array.from(v, f); });
  return {
    board, pot, behind, H: tab.H, card: tab.card, scores: tab.live.map(i => score([...tab.hands[i], ...board])),
    ranges: rs.map(r => Array.from(r, f)), tree: plain(tree.root), passes: c.iters, exploitability: +(c.exploitability / 100).toFixed(4),
    floor, values, rootStrategy: Array.from(s.average(tree.root), f),
  };
}

if (/hd-solve-ref\.mjs$/.test(process.argv[1] ?? "")) {
  const [shard, , out, spots, seed0] = process.argv.slice(2), opt = (k, d) => Number(process.argv.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d);
  const rng = seeded(Number(seed0) * 7919 + Number(shard));
  fs.writeFileSync(out, "");
  for (let i = 0; i < Number(spots); i++) {
    const t = Date.now(), row = refSpot(rng, { bar: opt("bar", 0.05), max: opt("max", 3000), floor: opt("floor", 0), passes: opt("passes", 0) });
    fs.appendFileSync(out, JSON.stringify({ ...row, s: Math.round((Date.now() - t) / 1000) }) + "\n");
  }
}

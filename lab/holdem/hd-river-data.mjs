// Hold'em river training data (Fable 2 Dec 16:05Z), on CPU while the A30 is Korbi's call: random river spots at 100 big
// blinds on the 52-card deck offcrate deals, raise grid tapering 16, 8, 4, then 2 with the raise count, solved by DCFR to
// under `bar` (0.05 bb). Each spot's root counterfactual values per hand, for both seats, are the targets the turn net's
// pre-card training averages over the river card.
// Spots: a random board; a pot log-uniform from 2 to 100 big blinds, the rest of each 100 bb stack behind. Ranges are
// sampled broadly, as DeepStack did: a seat's live hands ordered by river strength, then probability mass split
// recursively at random points of that order (a random share each side), times a little noise. That gives polarised,
// capped, condensed and near-uniform ranges, correlated with strength the way real ones are, rather than uniform ones.
// Output, one JSON line a spot: board, pot, behind, ranges [2][1326] and values [2][1326] (chips; 0 for hands the board
// blocks), passes and exploitability (bb).
// usage: node lab/holdem/hd-river-data.mjs <shard> <shards> <out> <spots> <first seed> [bar=0.05] [max=3000]
import fs from "node:fs";
import { score } from "./offcrate/holdem-eval.js";
import { riverTree, boardTables, makeSolver, grid } from "./hd-river.mjs";
import { seeded } from "../../seats.js";

export const DECK = Array.from({ length: 52 }, (_, i) => i), STACK = 10000;
export const taper = k => [16, 8, 4][k] ?? 2;

/** A broad random range over a board's live hands (tab.live order): recursive random splits along river strength. */
export function sampleRange(tab, rng) {
  const sc = Array.from({ length: tab.H }, (_, i) => score([...tab.hands[tab.live[i]], ...tab.board]));
  const order = [...Array(tab.H).keys()].sort((a, b) => sc[a] - sc[b]);
  const r = new Float64Array(tab.H);
  const split = (lo, hi, mass) => {
    if (hi - lo <= 1 || mass < 1e-6) { for (let i = lo; i < hi; i++) r[order[i]] = mass / (hi - lo); return; }
    const cut = lo + 1 + Math.floor(rng() * (hi - lo - 1)), share = rng();
    split(lo, cut, mass * share); split(cut, hi, mass * (1 - share));
  };
  split(0, tab.H, 1);
  for (let i = 0; i < tab.H; i++) r[i] *= 0.5 + rng();                    // a little noise, so no two hands tie exactly
  const t = r.reduce((a, x) => a + x, 0);
  return r.map(x => x / t);
}

/** One spot: { board, pot, behind, ranges, values, passes, exploitability }. */
export function spot(rng, { bar = 0.05, max = 3000, step = 50, pot: fixedPot } = {}) {
  const deck = DECK.slice();
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  const board = deck.slice(0, 5), pot = fixedPot ?? 2 * Math.round(100 * 50 ** rng()), behind = STACK - pot / 2;
  const tab = boardTables(board, DECK), rs = [sampleRange(tab, rng), sampleRange(tab, rng)];
  const tree = riverTree({ pot, behind, sizes: (lo, hi, k) => grid(lo, hi, taper(k)) });
  const s = makeSolver(tree, tab, { scheme: "dcfr", floor: 1e-9 });   // the regret floor for all data from 7 Dec (Fable 15:45Z): noise only
  const c = s.converge(rs, bar * 100, { step, max });
  const values = [0, 1].map(me => { const v = new Float64Array(tab.H); s.valuesAt(tree.root, me, rs[1 - me], v); return v; });
  const full = v => { const out = new Array(1326).fill(0); tab.live.forEach((i, k) => { out[i] = +v[k].toPrecision(6); }); return out; };
  return { board, pot, behind, ranges: rs.map(full), values: values.map(full), passes: c.iters, exploitability: +(c.exploitability / 100).toFixed(4) };
}

// run as a script either directly or through lab/hd-river-data.mjs, the shim the worker runs
if (/hd-river-data\.mjs$/.test(process.argv[1] ?? "")) {
  const [shard, , out, spots, seed0] = process.argv.slice(2), opt = (k, d) => Number(process.argv.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d);
  const rng = seeded(Number(seed0) * 7919 + Number(shard));
  fs.writeFileSync(out, "");
  for (let i = 0; i < Number(spots); i++) {
    const t = Date.now(), row = spot(rng, { bar: opt("bar", 0.05), max: opt("max", 3000) });
    fs.appendFileSync(out, JSON.stringify({ ...row, s: Math.round((Date.now() - t) / 1000) }) + "\n");
  }
}

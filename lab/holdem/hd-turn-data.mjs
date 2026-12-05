// Hold'em turn pilot (Fable 5 Dec 11:00Z): the net that values a turn spot at the end of the turn's betting, before the
// river card, so a turn solve can cut there. Its target for each hand is the river net's value averaged over the river
// card, as DeepStack's auxiliary nets were made: a hand h and a river card c it doesn't hold, against an opponent range
// with the hands holding c taken out (mass m), is worth m times the river net's value at that range renormalised; a pair
// of hands leaves 44 cards, so each card counts 1/44. Inputs beside the ranges are each hand's showdown rank on the turn
// board and its exact equity over the river against the other seat's range (both derived from public cards, Korbi 23 Nov
// and 4 Dec), the river net's design one street back.
// Spots: as the river's (hd-river-data.mjs): a random 4-card board, pot log-uniform 2-100 bb, ranges split at random
// along the hands' strength on the turn board.
// This script makes the spots and every river card's inputs; hd_turn_eval.py runs the river net on them. Per spot it
// writes two lines: the spot (board, pot, behind, ranges, rank, equity, the 48 cards, the opponent masses), then the 48
// river inputs as base64 float32 [48][5][1326]: both renormalised ranges, rank, both equities.
// usage: node lab/holdem/hd-turn-data.mjs <shard> <spots> <first seed> | python3 lab/holdem/hd_turn_eval.py <net> <out>
//        node lab/holdem/hd-turn-data.mjs exact <shard> <shards> <out> <first seed> [bar=0.2] [max=3000] [only=i,j,…]
//          (the targets of shard 0's first spots by exact DCFR river solves instead of the net, one spot a shard)
import fs from "node:fs";
import { boardTables, meet, riverTree, makeSolver, grid } from "./hd-river.mjs";
import { DECK, STACK, taper, sampleRange } from "./hd-river-data.mjs";
import { ranksOf } from "./hd-ranks.mjs";
import { seeded } from "../../seats.js";

const N = 1326, round4 = x => +x.toFixed(4);

/** A random turn spot: { board, pot, behind, ranges [2][1326] (sum 1 over the board's live hands) }. */
export function turnSpot(rng) {
  const deck = DECK.slice();
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  const board = deck.slice(0, 4), pot = 2 * Math.round(100 * 50 ** rng()), behind = STACK - pot / 2;
  const tab = boardTables(board, DECK), rs = [sampleRange(tab, rng), sampleRange(tab, rng)];
  return { board, pot, behind, ranges: rs.map(r => { const out = new Float64Array(N); tab.live.forEach((i, k) => { out[i] = r[k]; }); return out; }) };
}

/** River card c under a turn spot: its tables, both ranges restricted to the hands c leaves (tab order) and renormalised,
 *  and the mass each kept. */
export function riverOf(spot, c) {
  const tab = boardTables([...spot.board, c], DECK);
  const m = [0, 0], rs = [0, 1].map(s => { const r = Float64Array.from(tab.live, i => spot.ranges[s][i]); m[s] = r.reduce((a, x) => a + x, 0); return r.map(x => x / (m[s] || 1)); });
  return { tab, rs, m };
}

/** Everything hd_turn_eval.py needs for one spot, plus the spot's own rank and exact over-the-river equity. */
export function turnInputs(spot) {
  const cards = DECK.filter(c => !spot.board.includes(c)), buf = new Float32Array(cards.length * 5 * N), m = [[], []];
  const net = [new Float64Array(N), new Float64Array(N)], all = [new Float64Array(N), new Float64Array(N)];
  cards.forEach((c, k) => {
    const { tab, rs, m: mc } = riverOf(spot, c), rank = ranksOf([...spot.board, c]), at = (b, i) => (k * 5 + b) * N + i;
    m[0].push(round4(mc[0])); m[1].push(round4(mc[1]));
    tab.live.forEach((i, h) => { buf[at(0, i)] = rs[0][h]; buf[at(1, i)] = rs[1][h]; buf[at(2, i)] = rank[i]; });
    for (const s of [0, 1]) {
      const a = meet("fold", rs[1 - s], tab, new Float64Array(tab.H)), w = meet("showdown", rs[1 - s], tab, new Float64Array(tab.H));
      tab.live.forEach((i, h) => {
        buf[at(3 + s, i)] = a[h] > 0 ? 0.5 + 0.5 * w[h] / a[h] : 0.5;
        all[s][i] += mc[1 - s] * a[h]; net[s][i] += mc[1 - s] * w[h];     // back to the turn range's scale before summing
      });
    }
  });
  const live = boardTables(spot.board, DECK).live;
  const equity = [0, 1].map(s => { const e = new Array(N).fill(0); for (const i of live) e[i] = all[s][i] > 0 ? round4(0.5 + 0.5 * net[s][i] / all[s][i]) : 0.5; return e; });
  return { cards, m, rank: ranksOf(spot.board), equity, buf };
}

const args = process.argv.slice(2), opt = (k, d) => Number(args.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d);
if (/hd-turn-data\.mjs$/.test(process.argv[1] ?? "") && args[0] === "exact") {
  // one spot a shard: shard k is the (k+1)-th spot of the pilot's shard 0, its targets by exact river solves
  // only=i,j,…: shard k does spot only[k] instead (a rerun of the spots a first run lost)
  const [, shard, , out, seed0] = args, rng = seeded(Number(seed0) * 7919), only = args.find(x => x.startsWith("only="))?.slice(5).split(",").map(Number);
  let spot;
  for (let k = 0; k <= (only ? only[Number(shard)] : Number(shard)); k++) spot = turnSpot(rng);
  const t = Date.now(), values = [new Float64Array(N), new Float64Array(N)];
  let worst = 0;
  for (const c of DECK.filter(c => !spot.board.includes(c))) {
    const { tab, rs, m } = riverOf(spot, c), tree = riverTree({ pot: spot.pot, behind: spot.behind, sizes: (lo, hi, k) => grid(lo, hi, taper(k)) });
    const s = makeSolver(tree, tab, { scheme: "dcfr" }), conv = s.converge(rs, opt("bar", 0.2) * 100, { step: 50, max: opt("max", 3000) });
    worst = Math.max(worst, conv.exploitability / 100);
    for (const me of [0, 1]) { const v = new Float64Array(tab.H); s.valuesAt(tree.root, me, rs[1 - me], v); tab.live.forEach((i, h) => { values[me][i] += m[1 - me] * v[h] / 44; }); }
  }
  fs.writeFileSync(out, JSON.stringify({ board: spot.board, pot: spot.pot, behind: spot.behind, values: values.map(v => Array.from(v, x => +x.toPrecision(6))), worst: round4(worst), s: Math.round((Date.now() - t) / 1000) }) + "\n");
} else if (/hd-turn-data\.mjs$/.test(process.argv[1] ?? "")) {
  const [shard, spots, seed0] = args.map(Number), rng = seeded(seed0 * 7919 + shard);
  for (let i = 0; i < spots; i++) {
    const spot = turnSpot(rng), { cards, m, rank, equity, buf } = turnInputs(spot);
    // wait for the reader: unpaced, node buffers every spot (~1.7 MB) in memory and four of them took the runner down
    if (!process.stdout.write(JSON.stringify({ board: spot.board, pot: spot.pot, behind: spot.behind, ranges: spot.ranges.map(r => Array.from(r, x => +x.toPrecision(5))), rank, equity, cards, m }) + "\n"
      + Buffer.from(buf.buffer).toString("base64") + "\n")) await new Promise(r => process.stdout.once("drain", r));
  }
}

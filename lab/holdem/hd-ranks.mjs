// Each river spot's showdown ranks (Korbi 4 Dec: allowed, as an input derived from the public board for every hand the net
// values, under his 23 Nov ruling on derived inputs): for each of the 1,326 hands, where it stands among the hands the board
// leaves, by holdem-eval's score (the function that decides the pot): (weaker + half the ties) / (live hands - 1); 0 for a
// hand the board blocks; and each hand's equity against the other seat's range. Reads river data (hd-river-data.mjs's
// records), writes each record with `rank` and `equity` added; a record that has them already (turn records carry the
// exact over-the-river equity, hd-turn-data.mjs) is kept as it is.
// usage: node lab/holdem/hd-ranks.mjs <in.jsonl> <out.jsonl>
import fs from "node:fs";
import { boardTables, meet } from "./hd-river.mjs";
import { DECK } from "./hd-river-data.mjs";

/** Percentile ranks over all 1,326 hands for `board` (cards as hd-river.mjs's deck indices). */
export function ranksOf(board) {
  const { live, H, groups, hands } = boardTables(board, DECK), rank = new Array(hands.length).fill(0);
  let below = 0;
  for (const g of groups) {
    for (const i of g) rank[live[i]] = +((below + (g.length - 1) / 2) / (H - 1)).toFixed(4);
    below += g.length;
  }
  return rank;
}

/** Each hand's showdown equity against the other seat's range (Fable 5 Dec 04:55Z): (wins + half the ties) over the
 *  other seat's hands that share no card with it, weighted by its range; for both seats, over all 1,326 hands (0 if blocked). */
export function equitiesOf(board, ranges) {
  const tab = boardTables(board, DECK), { live, H, hands } = tab;
  return [0, 1].map(s => {
    const r = Float64Array.from(live, i => ranges[1 - s][i]), all = meet("fold", r, tab, new Float64Array(H)), net = meet("showdown", r, tab, new Float64Array(H));
    const eq = new Array(hands.length).fill(0);
    live.forEach((i, k) => { eq[i] = all[k] > 0 ? +(0.5 + 0.5 * net[k] / all[k]).toFixed(4) : 0.5; });
    return eq;
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [inp, out] = process.argv.slice(2), lines = fs.readFileSync(inp, "utf8").split("\n").filter(l => l.startsWith("{"));
  fs.writeFileSync(out, lines.map(l => { const r = JSON.parse(l); return JSON.stringify(r.board && !r.equity ? { ...r, rank: ranksOf(r.board), equity: equitiesOf(r.board, r.ranges) } : r); }).join("\n") + "\n");
}

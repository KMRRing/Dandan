// Each river spot's showdown ranks (Korbi 4 Dec: allowed, as an input derived from the public board for every hand the net
// values, under his 23 Nov ruling on derived inputs): for each of the 1,326 hands, where it stands among the hands the board
// leaves, by holdem-eval's score (the function that decides the pot): (weaker + half the ties) / (live hands - 1); 0 for a
// hand the board blocks. Reads river data (hd-river-data.mjs's records), writes each record with `rank` added.
// usage: node lab/holdem/hd-ranks.mjs <in.jsonl> <out.jsonl>
import fs from "node:fs";
import { boardTables } from "./hd-river.mjs";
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

if (import.meta.url === `file://${process.argv[1]}`) {
  const [inp, out] = process.argv.slice(2), lines = fs.readFileSync(inp, "utf8").split("\n").filter(l => l.startsWith("{"));
  fs.writeFileSync(out, lines.map(l => { const r = JSON.parse(l); return JSON.stringify(r.board ? { ...r, rank: ranksOf(r.board) } : r); }).join("\n") + "\n");
}

// The river targets' noise floor (Fable 5 Dec 00:55Z): spots from the fixed held-out set (hd_river_net.py --held 11: board
// and pot hashing to 0 mod 11) are re-solved far tighter, from their stored ranges, and the stored values compared with the
// tight ones, all live hands, range-weighted, and on-range (above 10⁻³ of the seat's top hand), pot-normalised. That is
// the error any net carries from the data alone. One spot a shard.
// usage (a lab job): node lab/hd-noise.mjs <shard> <shards> <out> <jobs, comma list> [bar=0.005] [max=20000]
import fs from "node:fs";
import { createHash } from "node:crypto";
import { boardTables, riverTree, makeSolver, grid } from "./hd-river.mjs";
import { DECK, taper } from "./hd-river-data.mjs";

/** The held-out test of hd_river_net.py: md5 of Python's f"{board}|{pot}" (a list prints "[a, b, c]") is 0 mod `mod`. */
export const held = (r, mod = 11) => BigInt("0x" + createHash("md5").update(`[${r.board.join(", ")}]|${r.pot}`).digest("hex")) % BigInt(mod) === 0n;

/** Stored values against a tight re-solve of the same spot. */
export function noise(r, { bar = 0.005, max = 20000, step = 100 } = {}) {
  const tab = boardTables(r.board, DECK), rs = [0, 1].map(s => Float64Array.from(tab.live, i => r.ranges[s][i]));
  const tree = riverTree({ pot: r.pot, behind: r.behind, sizes: (lo, hi, k) => grid(lo, hi, taper(k)) });
  const s = makeSolver(tree, tab, { scheme: "dcfr" }), c = s.converge(rs, bar * 100, { step, max });
  let n = 0, all = 0, wsum = 0, wt = 0, on = 0, onN = 0;
  for (const me of [0, 1]) {
    const v = new Float64Array(tab.H); s.valuesAt(tree.root, me, rs[1 - me], v);
    const top = Math.max(...rs[me]);
    tab.live.forEach((i, k) => {
      const d = Math.abs(v[k] - r.values[me][i]) / r.pot, w = rs[me][k] / (top || 1);
      n++; all += d; wsum += w * d; wt += w;
      if (w > 1e-3) { onN++; on += d; }
    });
  }
  return { passes: c.iters, exploitability: +(c.exploitability / 100).toFixed(5), stored: r.exploitability, allPot: all / n, weightedPot: wsum / wt, onRangePot: on / Math.max(1, onN) };
}

if (/hd-noise\.mjs$/.test(process.argv[1] ?? "")) {
  const [shard, shards, out, jobs] = process.argv.slice(2), opt = (k, d) => Number(process.argv.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d);
  const { labStore } = await import("../lib.mjs"), store = await labStore(), spots = [];
  for (const id of jobs.split(",")) for (const name of (await store.list(`results/${id}/`)).filter(n => /part-\d+\.jsonl$/.test(n)).sort())
    for (const l of ((await store.get(name)) || "").split("\n")) if (l.startsWith("{")) { const r = JSON.parse(l); if (held(r)) spots.push(r); }
  spots.sort((x, y) => (x.board.join() + x.pot < y.board.join() + y.pot ? -1 : 1));
  const r = spots[Number(shard)];
  fs.writeFileSync(out, r ? JSON.stringify({ shard: Number(shard), of: spots.length, board: r.board, pot: r.pot, ...noise(r, { bar: opt("bar", 0.005), max: opt("max", 20000) }) }) + "\n" : "");
}

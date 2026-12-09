// Liar's Dice gate read paired by deal (Fable 7 Dec 01:28Z: the net engine's loss to an exploiter no worse than Modicum's by
// more than 2 SE, on shared deals): two ld-match.mjs jobs on the same seed, matched by pair id, the difference of the
// engine's mean stakes a round (A minus B) with its SE over the shared pairs, beside each job's own mean. Read-only.
// usage: node lab/ld-gate-pair.mjs <job A> <job B>; a job given as dir:<path> is read from that folder's part files instead of
// the store (lab-shards.yml: runner jobs leave their parts as an artifact, 9 Dec)
import fs from "node:fs";
import { labStore } from "./lib.mjs";

const [A, B] = process.argv.slice(2), store = [A, B].every(j => j.startsWith("dir:")) ? null : await labStore();
async function byPair(id) {
  const out = new Map();
  if (id.startsWith("dir:")) {
    const dir = id.slice(4);
    for (const n of fs.readdirSync(dir).filter(n => /^part-\d+\.jsonl$/.test(n)))
      for (const l of fs.readFileSync(`${dir}/${n}`, "utf8").split("\n")) if (l.startsWith("{")) { const q = JSON.parse(l); out.set(q.pair, q.mean); }
    return out;
  }
  for (const n of (await store.list(`results/${id}/`)).filter(n => /part-\d+\.jsonl$/.test(n))) {
    for (const l of ((await store.get(n)) || "").split("\n")) if (l.startsWith("{")) { const q = JSON.parse(l); out.set(q.pair, q.mean); }
  }
  return out;
}
const [a, b] = await Promise.all([byPair(A), byPair(B)]);
const shared = [...a.keys()].filter(k => b.has(k)), d = shared.map(k => a.get(k) - b.get(k));
const stat = xs => { const n = xs.length, m = xs.reduce((s, x) => s + x, 0) / (n || 1), sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, n - 1)); return { n, m, se: sd / Math.sqrt(n || 1) }; };
const sa = stat(shared.map(k => a.get(k))), sb = stat(shared.map(k => b.get(k))), sd = stat(d);
const f = x => (x >= 0 ? "+" : "") + x.toFixed(3);
console.log(`${A}: ${f(sa.m)} ± ${sa.se.toFixed(3)} a round; ${B}: ${f(sb.m)} ± ${sb.se.toFixed(3)}; on ${sd.n} shared pairs (of ${a.size} and ${b.size})`);
console.log(`${A} minus ${B}: ${f(sd.m)} ± ${sd.se.toFixed(3)} stakes a round (${(sd.m / Math.max(sd.se, 1e-9)).toFixed(1)} SE): ${sd.m >= -2 * sd.se ? "within" : "worse than"} the −2 SE bar`);

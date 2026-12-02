// Shards that finished without a result file: each one's exit code, seconds, machine and the end of what it printed.
// (Fable 2 Dec 02:20Z: were p4's lost shards random, or the slow ones?) Read-only.
// usage: node lab/lost-shards.mjs <job>[,<job>...]
import { labStore } from "./lib.mjs";
const store = await labStore();
for (const id of process.argv[2].split(",")) {
  const names = await store.list(`results/${id}/`), parts = new Set(names.filter(n => /part-\d+\.jsonl$/.test(n)).map(n => n.match(/part-(\d+)/)[1]));
  const done = names.filter(n => /\/done-\d+$/.test(n));
  const lost = done.map(n => n.match(/done-(\d+)$/)[1]).filter(s => !parts.has(s));
  console.log(`${id}: ${done.length} done, ${parts.size} with results, lost ${lost.length ? lost.join(" ") : "none"}`);
  for (const s of lost) {
    const d = await store.get(`results/${id}/done-${s}`), out = (await store.get(`results/${id}/stdout-${s}.txt`).catch(() => "")) || "";
    console.log(`  shard ${s}: ${d}\n    ${out.trim().split("\n").slice(-4).join("\n    ")}`);
  }
}

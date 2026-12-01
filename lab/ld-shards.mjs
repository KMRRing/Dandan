// Liar's Dice match jobs: which shards came back short, and whether short shards' rounds differ (Fable 1 Dec 21:50Z: a
// pilot or gate biased up if the pairs cut are long rounds, where we lose). For each job: shards by pairs written, and the
// engine's mean and seconds a round in full shards against short ones. Read-only.
// usage: node lab/ld-shards.mjs <job>[,<job>...] <pairs a shard>
const [jobs, want] = process.argv.slice(2);
const { labStore } = await import("./lib.mjs"), store = await labStore();
for (const id of jobs.split(",")) {
  const names = (await store.list(`results/${id}/`)).filter(n => /part-\d+\.jsonl$/.test(n)), by = { full: [], short: [] }, counts = {};
  for (const n of names) {
    let ps = [];
    try { ps = ((await store.get(n)) || "").split("\n").filter(l => l.startsWith("{")).map(l => JSON.parse(l)); } catch { /* being written */ }
    counts[ps.length] = (counts[ps.length] || 0) + 1;
    (ps.length < Number(want) ? by.short : by.full).push(...ps);
  }
  const read = ps => {
    if (!ps.length) return "none";
    const m = ps.reduce((a, p) => a + p.mean, 0) / ps.length, s = ps.flatMap(p => p.rounds.map(r => r.s)), sec = s.reduce((a, b) => a + b, 0) / s.length;
    return `${ps.length} pairs, engine ${m >= 0 ? "+" : ""}${m.toFixed(3)}, ${sec.toFixed(0)} s a round`;
  };
  console.log(`${id}: ${names.length} shards; by pairs written ${JSON.stringify(counts)}; full shards ${read(by.full)}; short shards ${read(by.short)}`);
}

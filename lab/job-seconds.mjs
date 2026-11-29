// Compute a job used: the shards' run times summed (results/<id>/done-<shard>), per job and as a share of the jobs listed.
// Read-only. usage: node lab/job-seconds.mjs <job>[,<job>...]
import { labStore } from "./lib.mjs";
const store = await labStore(), ids = process.argv[2].split(","), rows = [];
for (const id of ids) {
  let s = 0, n = 0;
  for (const k of (await store.list(`results/${id}/`)).filter(k => /done-\d+$/.test(k))) { try { s += JSON.parse(await store.get(k)).seconds || 0; n++; } catch { /* being written */ } }
  rows.push([id, s, n]);
}
const tot = rows.reduce((a, r) => a + r[1], 0);
for (const [id, s, n] of rows) console.log(`${id.padEnd(16)} ${n} shards, ${(s / 3600).toFixed(1)} core-hours, ${(100 * s / tot).toFixed(1)}%`);
console.log(`total ${(tot / 3600).toFixed(1)} core-hours`);

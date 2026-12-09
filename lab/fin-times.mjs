// How long a job's shards took on the fleet, from the `fin` records ([job, seconds, at]) in the workers' last beats, with
// the workers' hardware: the like-for-like base for comparing the fleet with GitHub runners (Fable 9 Dec 16:22Z). Read-only.
// usage: node lab/fin-times.mjs <job-prefix> [...]
import { labStore } from "./lib.mjs";
const store = await labStore(), prefixes = process.argv.slice(2);
const names = await store.list("workers/"), ws = [];
for (let i = 0; i < names.length; i += 25) ws.push(...(await Promise.all(names.slice(i, i + 25).map(async k => { try { return JSON.parse(await store.get(k)); } catch { return null; } }))).filter(Boolean));
for (const p of prefixes) {
  const rows = [];
  for (const w of ws) for (const [job, sec] of w.fin || []) if (job.startsWith(p)) rows.push({ job, sec, pool: w.pool || w.cloud, cpu: (w.hw && (w.hw.cpu || w.hw.model)) || "?", slots: w.slots });
  if (!rows.length) { console.log(`${p}: no fin records left in the beats`); continue; }
  const by = {};
  for (const r of rows) (by[`${r.job} | ${r.pool} | ${r.cpu} | ${r.slots} slots`] ||= []).push(r.sec);
  for (const [k, s] of Object.entries(by)) console.log(`${k}: ${s.length} shards, mean ${Math.round(s.reduce((a, b) => a + b, 0) / s.length)} s, min ${Math.min(...s)}, max ${Math.max(...s)}`);
}

// Mahjong bench results (lab/mahjong/mj-bench.mjs jobs): per job, the candidate's mean edge a hand over the baseline on
// duplicate deals, its SE and the deals read. usage: node lab/mj-sum.mjs <job prefix or job> [...]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { labStore } from "./lib.mjs";

const store = await labStore(), want = process.argv.slice(2);
const jobs = (await store.list("jobs/")).map(n => n.replace(/^jobs\//, "").replace(/\.json$/, "")).filter(id => want.some(w => id.startsWith(w))).sort();
for (const job of jobs) {
  const spec = JSON.parse(await store.get(`jobs/${job}.json`)), dir = fs.mkdtempSync(path.join(os.tmpdir(), "mj-"));
  execFileSync("node", [new URL("./schafkopf/sk-fetch.mjs", import.meta.url).pathname, dir, job], { stdio: ["ignore", "ignore", "inherit"] });
  const xs = fs.readdirSync(dir, { recursive: true }).filter(f => f.endsWith(".jsonl")).flatMap(f => fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(l => l.startsWith("{\"seed")).map(l => JSON.parse(l).mean));
  const n = xs.length, m = xs.reduce((a, b) => a + b, 0) / (n || 1), sd = Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, n - 1));
  const cand = /A=(\S+)/.exec(spec.args)?.[1];
  console.log(`${job} ${cand}: ${n} deals, edge ${m.toFixed(2)} ± ${(sd / Math.sqrt(n || 1)).toFixed(2)} a hand (${(m / (sd / Math.sqrt(n || 1) || 1)).toFixed(1)} SE)`);
}

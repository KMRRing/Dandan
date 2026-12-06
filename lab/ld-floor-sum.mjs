// Liar's Dice exact-cut floors from the fleet (lab/ld-floor.mjs jobs): each job's per-starter lines, and the mean when both
// starters are in. usage: node lab/ld-floor-sum.mjs <job> [job…]   (LAB_KEY and LAB_BUCKET as for lab-read.yml)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

for (const job of process.argv.slice(2)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "floor-"));
  execFileSync("node", [new URL("./schafkopf/sk-fetch.mjs", import.meta.url).pathname, dir, job], { stdio: ["ignore", "ignore", "inherit"] });
  const rows = fs.readdirSync(dir, { recursive: true }).filter(f => /\.jsonl?$/.test(f)).flatMap(f => fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(l => l.startsWith("{")).map(l => JSON.parse(l)));
  const line = rows.map(r => `starter ${r.starter} ${r.exploitability.toFixed(4)} (${r.min} min)`).join(", ");
  const both = new Set(rows.map(r => r.starter)).size === 2 ? `; mean ${(rows.reduce((t, r) => t + r.exploitability, 0) / rows.length).toFixed(4)}` : "";
  console.log(`${job}: ${rows.length ? `${rows[0].a}v${rows[0].b} depth ${rows[0].depth}, ${rows[0].passes} passes, inner ${rows[0].inner}: ${line}${both}` : "no results yet"}`);
}

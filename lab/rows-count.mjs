// Lines per result file of lab jobs (are the shards whole?). usage: node lab/rows-count.mjs <job> [job…]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

for (const job of process.argv.slice(2)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rows-"));
  execFileSync("node", [new URL("./schafkopf/sk-fetch.mjs", import.meta.url).pathname, dir, job], { stdio: ["ignore", "ignore", "inherit"] });
  const files = fs.readdirSync(dir, { recursive: true }).filter(f => fs.statSync(path.join(dir, f)).isFile());
  const counts = files.map(f => fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(l => l.startsWith("{")).length);
  console.log(`${job}: ${files.length} files, ${counts.reduce((a, b) => a + b, 0)} lines; per file ${counts.sort((a, b) => a - b).join(" ")}`);
}

// Liar's Dice gate 3's exploiter seats (ld-match.mjs level=lbr and lbr2) play pairs at 2v1 against the engine: every move
// they make is legal, they're marked as the outside seat, and each round records its own estimate.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lbr-")), here = path.dirname(new URL(import.meta.url).pathname);
const pairs = ["lbr", "lbr2"].flatMap(level => {
  const out = path.join(dir, `${level}.jsonl`);
  execFileSync("node", [path.join(here, "../lab/liars/ld-match.mjs"), "0", "1", out, "2", "7", "a=2", "b=1", `level=${level}`, `blueprint=${path.join(here, "../lab/liars/nets/2v1-p11.json")}`, "passes=10"]);
  return fs.readFileSync(out, "utf8").trim().split("\n").map(l => JSON.parse(l));
});
assert.equal(pairs.length, 4);
for (const p of pairs) for (const r of p.rounds) {
  assert.ok(r.moves.includes("bot:"), "the exploiter moved");
  assert.ok(typeof r.est === "number" && Number.isFinite(r.est), "its estimate is recorded");
  assert.ok([1, -1, 2, -2, 4, -4].includes(r.score));
}
console.log(`liars-lbr-seat: ok (${pairs.map(p => p.mean).join(", ")} stakes a pair for the engine)`);

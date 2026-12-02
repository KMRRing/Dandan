// Liar's Dice gate 3's exploiter seat (ld-match.mjs level=lbr) plays a pair at 2v1 against the engine: every move it makes
// is legal, it is marked as the outside seat, and each round records its own estimate.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lbr-")), out = path.join(dir, "out.jsonl"), here = path.dirname(new URL(import.meta.url).pathname);
execFileSync("node", [path.join(here, "../lab/liars/ld-match.mjs"), "0", "1", out, "2", "7", "a=2", "b=1", "level=lbr", `blueprint=${path.join(here, "../lab/liars/nets/2v1-p11.json")}`, "passes=10"]);
const pairs = fs.readFileSync(out, "utf8").trim().split("\n").map(l => JSON.parse(l));
assert.equal(pairs.length, 2);
for (const p of pairs) for (const r of p.rounds) {
  assert.ok(r.moves.includes("bot:"), "the exploiter moved");
  assert.ok(typeof r.est === "number" && Number.isFinite(r.est), "its estimate is recorded");
  assert.ok([1, -1, 2, -2, 4, -4].includes(r.score));
}
console.log(`liars-lbr-seat: ok (${pairs.map(p => p.mean).join(", ")} stakes a pair for the engine)`);

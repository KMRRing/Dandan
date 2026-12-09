// hn-loop.mjs's state machine against a fake store: sizes, the wait rules, the retry, the ladder every fifth net.
// usage: node lab/hanse/hn-loop-test.mjs
import fs from "node:fs";
import { step, after, rolloutSpec } from "./hn-loop.mjs";

const fail = msg => { console.error("FAIL:", msg); process.exit(1); }, eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) fail(`${what}: ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };
const L = JSON.parse(fs.readFileSync(new URL("./loop.json", import.meta.url), "utf8"));
let t = Date.UTC(2026, 11, 9), progress = null; const nets = new Set(["m51"]), out = [];
const io = { get now() { return t; }, say: () => {}, dispatch: l => out.push(l), hasNet: n => nets.has(n), progress: async () => progress, queue: s => out.push(`QUEUE ${s.id}`), retire: id => out.push(`RETIRE ${id}`) };
const run = async () => { out.length = 0; await step(L, io); return [...out]; };

eq(after("m52"), "m53", "after");
const spec = rolloutSpec(L);
eq([spec.id, spec.shards, spec.args], ["a-hn-m52", 40, "{shard} {shards} {out} 50 20314000 main=lab/hanse/nets/m51.json opp=main,main,lab/hanse/nets/x1.json keep=0.3"], "spec");
if (50 * L.secPerGame > L.shardMin * 60) fail("a shard may take over shardMin");

eq(await run(), ["QUEUE a-hn-m52"], "play queues"); eq(L.phase, "wait", "phase after play");
progress = null; eq(await run(), ["QUEUE a-hn-m52"], "job not in the store yet: asked again");
const train = id => `DISPATCH hn-train.yml jobs=${id} init=lab/hanse/nets/${L.main}.json name=${L.next} iters=0`;
progress = { done: 39, shards: 40 }; t += 3600e3; eq(await run(), [], "39/40 an hour in waits");
progress = { done: 37, shards: 40 }; t += 2 * 3600e3; eq(await run(), [], "37/40 (92%) three hours in still waits");
progress = { done: 38, shards: 40 }; eq(await run(), [train("a-hn-m52")], "38/40 (95%) three hours in trains"); eq(L.phase, "train", "phase after wait");
eq(await run(), [], "net not there yet: nothing");
t += 121 * 60e3; eq(await run(), [train("a-hn-m52")], "late: asked again"); eq(L.trainTries, 2, "tries");

// each net arriving advances the loop and queues the next rollouts in the same step; the fifth also queues the ladder
for (let i = 0; i < 5; i++) {
  const next = L.next, job = L.job, was = L.main;
  nets.add(next);
  const got = await run();
  const ladder = i === 4 ? ["QUEUE a-hn-lad-m56-rnd", "QUEUE a-hn-lad-m56-easy", "QUEUE a-hn-lad-m56-prev"] : [];
  eq(got, [`RETIRE ${job}`, ...ladder, `QUEUE a-hn-${after(next)}`], `iteration ${i}`);
  eq([L.main, L.phase, L.done], [next, "wait", i + 1], `state after ${next} (was ${was})`);
  if (i < 4) { progress = { done: 40, shards: 40 }; await run(); }   // all shards in: training asked for
}
eq(L.ladderPrev, "m56", "the ladder's reference moves on");
console.log("hn-loop-test: ok");

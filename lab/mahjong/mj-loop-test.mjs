// mj-loop.mjs's state machine against a fake store: sizes, the wait rules, the retry, the gates every fifth net.
// usage: node lab/mahjong/mj-loop-test.mjs
import fs from "node:fs";
import { step, after, rolloutSpec, gateSpecs } from "./mj-loop.mjs";

const fail = msg => { console.error("FAIL:", msg); process.exit(1); }, eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) fail(`${what}: ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };
const L = JSON.parse(fs.readFileSync(new URL("./loop.json", import.meta.url), "utf8"));
let t = Date.UTC(2026, 11, 9), progress = null; const nets = new Set(["j40"]), out = [];
const io = { get now() { return t; }, say: () => {}, dispatch: l => out.push(l), hasNet: n => nets.has(n), progress: async () => progress, queue: s => out.push(`QUEUE ${s.id}`), retire: id => out.push(`RETIRE ${id}`) };
const run = async () => { out.length = 0; await step(L, io); return [...out]; };

eq(after("j40"), "j41", "after");
const spec = rolloutSpec(L);
eq([spec.id, spec.shards, spec.args], ["a-mj-j41", 20, "{shard} {shards} {out} 1000 20304000 main=lab/mahjong/nets/j40.json opp=main,main,main keep=0.25"], "spec");
if (1000 * L.secPerHand > L.shardMin * 60) fail("a shard may take over shardMin");
const rows = L.hands * 106 * L.keep;
if (rows < 400e3 || rows > 600e3) fail(`${rows} rows an iteration, want 400-600k`);
// the gates as lab/queue/a-mj-gate-j30-*.json: same deals, 20 shards x 100 hands, greedy, nothing recorded
eq(gateSpecs(L, "j45").map(s => [s.id, s.shards, s.args]), [
  ["a-mj-gate-j45-hard", 20, "{shard} {shards} {out} 100 20261493 main=lab/mahjong/nets/j45.json opp=bot:hard,bot:hard,bot:hard greedy=1 record=0"],
  ["a-mj-gate-j45-easy", 20, "{shard} {shards} {out} 100 20261493 main=lab/mahjong/nets/j45.json opp=bot:easy,bot:easy,bot:easy greedy=1 record=0"],
  ["a-mj-gate-j45-rnd", 20, "{shard} {shards} {out} 100 20261493 main=lab/mahjong/nets/j45.json opp=random,random,random greedy=1 record=0"]], "gates");

eq(await run(), ["QUEUE a-mj-j41"], "play queues"); eq(L.phase, "wait", "phase after play");
progress = null; eq(await run(), ["QUEUE a-mj-j41"], "job not in the store yet: asked again");
const train = id => `DISPATCH mj-ppo.yml jobs=${id} init=lab/mahjong/nets/${L.main}.json name=${L.next} iters=0`;
progress = { done: 19, shards: 20 }; t += 3600e3; eq(await run(), [], "19/20 an hour in waits");
progress = { done: 18, shards: 20 }; t += 2 * 3600e3; eq(await run(), [], "18/20 (90%) three hours in still waits");
progress = { done: 19, shards: 20 }; eq(await run(), [train("a-mj-j41")], "19/20 (95%) three hours in trains"); eq(L.phase, "train", "phase after wait");
eq(await run(), [], "net not there yet: nothing");
t += 121 * 60e3; eq(await run(), [train("a-mj-j41")], "late: asked again"); eq(L.trainTries, 2, "tries");

// each net arriving advances the loop and queues the next rollouts in the same step; the fifth also queues the gates
for (let i = 0; i < 5; i++) {
  const next = L.next, job = L.job, was = L.main;
  nets.add(next);
  const got = await run();
  const gates = i === 4 ? ["QUEUE a-mj-gate-j45-hard", "QUEUE a-mj-gate-j45-easy", "QUEUE a-mj-gate-j45-rnd"] : [];
  eq(got, [`RETIRE ${job}`, ...gates, `QUEUE a-mj-${after(next)}`], `iteration ${i}`);
  eq([L.main, L.phase, L.done], [next, "wait", i + 1], `state after ${next} (was ${was})`);
  if (i < 4) { progress = { done: 20, shards: 20 }; await run(); }   // all shards in: training asked for
}
console.log("mj-loop-test: ok");

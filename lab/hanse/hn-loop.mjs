// Hanse's fleet loop (Fable 9 Dec 2026 02:10Z: from m51 the rollouts run on the Hanse fleet quarter, ~2,000 games an iteration,
// training still on a GitHub runner). One step a run, from lab/hanse/loop.json; .github/workflows/hn-loop.yml runs it every
// twenty minutes, commits what it wrote and dispatches what it asks for (a push with the workflow's token starts nothing).
//
//   play   queue lab/queue/hn-<next>.json: `main` playing the current net, opp = main,main,x1 (a third of the opposing seats the
//          exploiter, the rest self-play, all of main's seats recorded), keep= of the rows, a fresh seed
//   wait   until every shard has written its done mark, or, after partialAfterH hours, partialShare of them
//   train  hn-train.yml on that job, warm from the current net, 0 more iterations, committing nets/<next>.json and a row of
//          lab/hanse/loop-log.md; when the net is on main the job is retired, the next iteration is queued the same step, and
//          every ladderEvery-th net also queues the ladder (random, Easy bots, the net a ladder ago; greedy, same deals)
//
// It prints what it did; lines "DISPATCH <workflow> <key=value>…" and "QUEUE"/"RETIRE" are for the workflow to run.
// usage: node lab/hanse/hn-loop.mjs [--dry]    (reads the store as lab/lib.mjs does)
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const here = new URL(".", import.meta.url).pathname, LOOP = `${here}loop.json`, QUEUE = `${here}../queue/`, NETS = "lab/hanse/nets";
const netPath = name => `${NETS}/${name}.json`;
/** m52 → m53: the letters stay, the number counts the iterations. */
export function after(name) { const m = /^([a-z]+)(\d+)$/.exec(name); if (!m) throw new Error(`net name ${name}`); return `${m[1]}${Number(m[2]) + 1}`; }

/** The rollout job for `L.next`: as many shards as keep one under shardMin minutes at secPerGame (a conservative fleet-core pace). */
export function rolloutSpec(L) {
  const perShard = Math.max(1, Math.min(L.shardGames, Math.floor(L.shardMin * 60 / L.secPerGame))), shards = Math.ceil(L.games / perShard);
  const id = `a-hn-${L.next}`, seed = L.seedBase + 1000 * Number(L.next.replace(/\D/g, ""));   // 1,000 apart: shard and game offsets never meet
  // tier a: workers take jobs by tier in name order, so an hn- job would wait behind every chess backfill (8 Dec)
  return { id, script: "hn-rollout.mjs", shards, timeoutMin: 2 * L.shardMin,
    args: `{shard} {shards} {out} ${perShard} ${seed} main=${netPath(L.main)} opp=${L.opp} keep=${L.keep}`,
    purpose: `Hanse fleet loop (lab/hanse/hn-loop.mjs, Fable 9 Dec 2026): ${shards * perShard} games of ${L.main} against itself and the exploiter, ${L.keep} of the rows kept with advantages computed here, for hn-train.yml's ${L.next}.` };
}

/** The ladder for net `name`: the same deals every time (loop.json ladderSeed), the greedy net against what the old specs used. */
export function ladderSpecs(L, name) {
  const mk = (kind, opp, what) => ({ id: `a-hn-lad-${name}-${kind}`, script: "hn-rollout.mjs", shards: 20, timeoutMin: 60,
    args: `{shard} {shards} {out} 10 ${L.ladderSeed} main=${netPath(name)} opp=${opp} greedy=1 record=0`,
    purpose: `Hanse ladder (hn-loop.mjs, every ${L.ladderEvery}th net), same deals: ${name} ${what}.` });
  const three = x => `${x},${x},${x}`;
  return [mk("rnd", three("random"), "with three random-legal players"), mk("easy", three("bot:easy"), "with three Easy bots"),
    mk("prev", three(netPath(L.ladderPrev)), `against three copies of ${L.ladderPrev}`)];
}

/**
 * One step. io: { now: ms, hasNet(name), progress(id) → { done, shards } | null (the job isn't in the store), queue(spec), retire(id, why),
 * dispatch(line), say(text) }. Mutates L.
 */
export async function step(L, io) {
  const log = msg => { L.log = [...(L.log || []).slice(-40), `${new Date(io.now).toISOString()} ${msg}`]; io.say(msg); };
  if (L.phase === "wait") {
    const p = await io.progress(L.job), age = io.now - L.startedAt;
    if (!p) { io.say(`${L.job} isn't in the store yet: queue.yml asked again`); io.dispatch(`QUEUE ${L.job}`); return; }
    const share = p.done / p.shards;
    if (p.done < p.shards && !(share >= L.partialShare && age >= L.partialAfterH * 3600e3)) { io.say(`${L.job}: ${p.done}/${p.shards} shards in, ${(age / 60e3).toFixed(0)} min`); return; }
    log(`${L.job}: ${p.done}/${p.shards} shards in: training ${L.next} warm from ${L.main}`);
    L.phase = "train"; L.trainAsked = io.now; L.trainTries = 1;
    io.dispatch(`DISPATCH hn-train.yml jobs=${L.job} init=${netPath(L.main)} name=${L.next} iters=0`);
    return;
  }
  if (L.phase === "train") {
    if (!io.hasNet(L.next)) {
      if (io.now - L.trainAsked > L.trainRetryMin * 60e3 && L.trainTries < 3) {
        L.trainTries++; L.trainAsked = io.now; log(`${L.next} is late: training asked for again (${L.trainTries})`);
        io.dispatch(`DISPATCH hn-train.yml jobs=${L.job} init=${netPath(L.main)} name=${L.next} iters=0`);
      } else io.say(`${L.next} still training (asked ${((io.now - L.trainAsked) / 60e3).toFixed(0)} min ago, try ${L.trainTries})`);
      return;
    }
    io.retire(L.job, `${L.next} is trained on it`);
    L.done++;
    log(`${L.next} is in (warm from ${L.main}, ${L.job})`);
    if (L.done % L.ladderEvery === 0) {
      for (const s of ladderSpecs(L, L.next)) io.queue(s);
      L.ladderPrev = L.next; log(`ladder queued for ${L.next}`);
    }
    L.main = L.next; L.next = after(L.next); L.phase = "play"; delete L.job; delete L.trainAsked; delete L.trainTries;
  }
  if (L.phase === "play") {
    const spec = rolloutSpec(L);
    io.queue(spec);
    L.job = spec.id; L.startedAt = io.now; L.phase = "wait";
    log(`${L.job}: ${spec.shards} shards queued, ${L.main} to play`);
  }
}

async function main() {
  const dry = process.argv.includes("--dry"), L = JSON.parse(fs.readFileSync(LOOP, "utf8"));
  if (!L.on) { console.log("the loop is off (lab/hanse/loop.json: on false)"); return; }
  const { labStore } = await import("../lib.mjs"), store = await labStore();
  const io = {
    now: Date.now(), say: console.log, dispatch: console.log,
    hasNet: name => fs.existsSync(`${here}nets/${name}.json`),
    progress: async id => {
      const spec = JSON.parse((await store.get(`jobs/${id}.json`)) || "null");
      return spec ? { shards: spec.shards, done: (await store.list(`results/${id}/`)).filter(n => /\/done-\d+$/.test(n)).length } : null;
    },
    queue: spec => { if (!dry) fs.writeFileSync(`${QUEUE}${spec.id}.json`, JSON.stringify(spec, null, 2) + "\n"); console.log(`QUEUE ${spec.id}`); },
    retire: (id, why) => { if (!dry) fs.appendFileSync(`${QUEUE}retire.txt`, `${id}  # ${new Date(io.now).toISOString()} Hanse loop: ${why}\n`); console.log(`RETIRE ${id}`); },
  };
  await step(L, io);
  if (!dry) fs.writeFileSync(LOOP, JSON.stringify(L, null, 2) + "\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

// Hold'em turn re-solve, depth-limited (Fable 6 Dec 07:15Z, the CPU route): the turn's betting solved by DCFR with every
// line that reaches the river card cut and valued by a pre-card net (hd_leaf.py, a torch server on the same core). Leaf
// values are refreshed every k passes from both seats' reaches on the current strategies; between refreshes a leaf keeps
// its normalised values, scaled by the other seat's current mass. The root's exploitability is read with the leaves
// valued afresh at the average strategies.
// A schedule k/f (Fable 6 Dec 11:15Z) refreshes every k passes and then every pass for the last share f of them: DCFR's
// average leans on the late iterates, so staleness should matter most there.
// usage: node lab/holdem/hd-turn-solve.mjs <net.json> [spots=3] [seed=20261420] [ks=1,5,10,20,5/0.2] [iters=200]
import { spawn } from "node:child_process";
import readline from "node:readline";
import { boardTables, riverTree, makeSolver, grid } from "./hd-river.mjs";
import { DECK } from "./hd-river-data.mjs";
import { ranksOf } from "./hd-ranks.mjs";
import { turnSpot } from "./hd-turn-data.mjs";
import { score } from "./offcrate/holdem-eval.js";
import { seeded } from "../../seats.js";

const N = 1326;

/** A leaf server: send(line) -> the reply line. */
export function leafServer(net) {
  const py = spawn("python3", [new URL("./hd_leaf.py", import.meta.url).pathname, net], { stdio: ["pipe", "pipe", "inherit"] });
  const lines = readline.createInterface({ input: py.stdout }), waiting = [];
  lines.on("line", l => waiting.shift()(l));
  return {
    board(board, hist = 10) {
      const scores = DECK.filter(c => !board.includes(c)).map(c => {
        const tab = boardTables([...board, c], DECK), sc = new Array(N).fill(-1);
        tab.live.forEach(i => { sc[i] = score([...tab.hands[i], ...board, c]); });
        return sc;
      });
      py.stdin.write(JSON.stringify({ kind: "board", board, rank: ranksOf(board), scores, hist }) + "\n");
    },
    /** Leaves [{ pot, behind, r0, r1 }] (ranges over 1,326) -> per leaf [v0, v1] over 1,326, fractions of the pot. */
    async eval(leaves) {
      const x = new Float32Array(leaves.length * (2 + 2 * N));
      leaves.forEach((l, i) => { const o = i * (2 + 2 * N); x[o] = l.pot; x[o + 1] = l.behind; x.set(l.r0, o + 2); x.set(l.r1, o + 2 + N); });
      const reply = new Promise(r => waiting.push(r));
      py.stdin.write(JSON.stringify({ kind: "eval", n: leaves.length, x: Buffer.from(x.buffer).toString("base64") }) + "\n");
      const v = new Float32Array(new Uint8Array(Buffer.from(await reply, "base64")).buffer);
      return leaves.map((_, i) => [0, 1].map(s => v.subarray((i * 2 + s) * N, (i * 2 + s + 1) * N)));
    },
    close: () => py.stdin.end(),
  };
}

/** Solve a turn spot { board, pot, behind, ranges (over 1,326) }: refresh leaves every k passes; returns exploitability (bb). */
export async function turnSolve(server, spot, { k = 10, last = 0, iters = 200, taper = k2 => [2][k2] ?? 1 } = {}) {
  const tab = boardTables(spot.board, DECK), rs = spot.ranges.map(r => Float64Array.from(tab.live, i => r[i]));
  const tree = riverTree({ pot: spot.pot, behind: spot.behind, sizes: (lo, hi, k2) => grid(lo, hi, taper(k2)) });
  const leaves = [];
  const mark = n => { if (!n.acts) { if (n.kind === "show") { n.kind = "net"; leaves.push(n); } return; } n.kids.forEach(mark); };
  mark(tree.root);
  const s = makeSolver(tree, tab, { scheme: "dcfr" }), full = r => { const o = new Float32Array(N); tab.live.forEach((i, h) => { o[i] = r[h]; }); return o; };
  let evals = 0;
  const refresh = async average => {
    const at = [];
    s.reaches(rs, { average }, (t, r0, r1) => at.push({ t, pot: 2 * t.put[0], behind: spot.behind - (t.put[0] - spot.pot / 2), r0: full(r0), r1: full(r1) }));
    const v = await server.eval(at); evals++;
    at.forEach((l, i) => { l.t.v = v[i].map(vs => Float64Array.from(tab.live, j => vs[j])); });
  };
  const t0 = Date.now();
  for (let t = 1; t <= iters; t++) { if ((t - 1) % k === 0 || t > iters * (1 - last)) await refresh(false); s.run(rs, t, t); }
  const solveMs = Date.now() - t0;
  await refresh(true);
  return { exploitability: s.exploit(rs).exploitability / 100, leaves: leaves.length, refreshes: evals - 1, ms: solveMs };
}

if (/hd-turn-solve\.mjs$/.test(process.argv[1] ?? "")) {
  const args = process.argv.slice(2), opt = (k, d) => args.find(x => x.startsWith(`${k}=`))?.slice(k.length + 1) ?? d;
  const server = leafServer(args[0]), rng = seeded(Number(opt("seed", 20261420))), ks = opt("ks", "1,5,10,20").split(",");
  for (let i = 0; i < Number(opt("spots", 3)); i++) {
    const spot = turnSpot(rng);
    server.board(spot.board);
    const row = [];
    for (const ks1 of ks) {
      const [k, last = 0] = ks1.split("/").map(Number), r = await turnSolve(server, spot, { k, last, iters: Number(opt("iters", 200)) });
      row.push(`k ${ks1}: ${r.exploitability.toFixed(4)} bb, ${r.refreshes} refreshes, ${(r.ms / 1000).toFixed(1)} s`);
    }
    console.log(`spot ${i}: board ${spot.board}, pot ${spot.pot / 100} bb: ${row.join("; ")}`);
  }
  server.close();
}

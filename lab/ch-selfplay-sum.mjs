// Chess self-play's endings (Fable 29 Nov 17:00Z): each game of a job replayed from its moves, how it really ended (mate,
// stalemate, fifty, repetition, bare kings, the ply cap, a resignation) and the material at the end (pawn 1, minor 3,
// rook 5, queen 9) from the side that was ahead; the cap's and fifty's draws labelled as results teach the value that a
// rook up is level. Read-only. usage: node lab/ch-selfplay-sum.mjs <job>[,<job>...] [--dir <local folder of part-*.jsonl>]
import fs from "node:fs";
import { Board, uci } from "./chess/ch-board.js";
import { endKind, keyOf } from "./chess/ch-search.mjs";

const args = process.argv.slice(2), at = args.indexOf("--dir"), dir = at >= 0 ? args.splice(at, 2)[1] : null;
async function* games(id) {
  const parse = function* (t) { for (const l of t.split("\n")) if (l.startsWith("{")) yield JSON.parse(l); };
  if (dir) { for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".jsonl"))) yield* parse(fs.readFileSync(`${dir}/${f}`, "utf8")); return; }
  const { labStore } = await import("./lib.mjs"), store = await labStore();
  for (const n of (await store.list(`results/${id}/`)).filter(n => /part-\d+\.jsonl$/.test(n))) { try { yield* parse((await store.get(n)) || ""); } catch { /* being written */ } }
}
const VALUE = [0, 1, 3, 3, 5, 9, 0];
for (const id of args[0].split(",")) {
  const kinds = {};
  let n = 0;
  for await (const g of games(id)) {
    const b = new Board(), hist = [];
    for (const u of g.moves ? g.moves.split(" ") : []) { const m = b.moves().find(x => uci(x) === u); hist.push(keyOf(b)); b.make(m); }
    let kind = g.how === "resign" ? "resign" : endKind(b, b.moves(), hist);
    if (!kind) kind = "ply cap";
    let white = 0;
    for (let s = 0; s < 128; s++) { if (s & 0x88) { s += 7; continue; } const pc = b.sq[s]; if (pc) white += VALUE[pc & 7] * ((pc >> 3) === 0 ? 1 : -1); }
    const lead = Math.abs(white), e = (kinds[kind] ||= { n: 0, lead: 0, rook: 0, piece: 0, even: 0 });
    e.n++; e.lead += lead; if (lead >= 5) e.rook++; if (lead >= 3) e.piece++; if (lead <= 1) e.even++;
    n++;
  }
  console.log(`${id}: ${n} games; at the end, the side ahead's material lead`);
  for (const [k, e] of Object.entries(kinds).sort((x, y) => y[1].n - x[1].n))
    console.log(`  ${k.padEnd(11)} ${String(e.n).padStart(6)} (${(100 * e.n / n).toFixed(1)}%)  mean lead ${(e.lead / e.n).toFixed(1)}; a rook or more up ${(100 * e.rook / e.n).toFixed(0)}%, a piece or more ${(100 * e.piece / e.n).toFixed(0)}%, level within a pawn ${(100 * e.even / e.n).toFixed(0)}%`);
}

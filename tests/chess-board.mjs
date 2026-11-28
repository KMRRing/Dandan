// The lab's fast chess rules (lab/chess/ch-board.js) count every line of play to a fixed depth from the standard perft
// positions exactly as published (the move generator's usual check: castling, en passant, promotions, pins, checks), and
// play the same legal moves as chess.js, Codex's rules, along random games.
import { Board, perft, uci } from "../lab/chess/ch-board.js";
import { Chess } from "../lab/chess/codex/vendor/chess.js";

const fail = m => { console.error("chess-board:", m); process.exit(1); };
const POS = [
  ["rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", 4, 197281],
  ["r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", 3, 97862],
  ["8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", 4, 43238],
  ["r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", 3, 9467],
  ["rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", 3, 62379],
];
const t = Date.now();
for (const [fen, d, want] of POS) { const got = perft(new Board(fen), d); if (got !== want) fail(`perft ${d} of ${fen}: ${got}, published ${want}`); }
let r = 7;
for (let g = 0; g < 30; g++) {
  const b = new Board(), c = new Chess();
  for (let ply = 0; ply < 120; ply++) {
    const mine = b.moves().map(uci).sort(), theirs = c.moves({ verbose: true }).map(m => m.from + m.to + (m.promotion || "")).sort();
    if (mine.join() !== theirs.join()) fail(`game ${g} ply ${ply} at ${c.fen()}: ${mine.length} moves against chess.js's ${theirs.length}`);
    if (!mine.length) break;
    r = (r * 16807) % 2147483647;
    const pick = mine[r % mine.length];
    b.make(b.moves().find(m => uci(m) === pick));
    c.move({ from: pick.slice(0, 2), to: pick.slice(2, 4), promotion: pick[4] });
    if (b.fen().split(" ").slice(0, 3).join(" ") !== c.fen().split(" ").slice(0, 3).join(" ")) fail(`game ${g} ply ${ply}: ${b.fen()} against ${c.fen()}`);
  }
}
console.log(`chess-board: 5 perft positions exact, 30 random games move for move with chess.js (${Date.now() - t} ms)`);

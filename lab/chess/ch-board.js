// Chess rules fast enough for a self-play search (Fable 28 Nov 2026: Chess from zero): chess.js (Codex's rules,
// lab/chess/codex) lists about 1,300 positions a second, this about 100 times that. A 0x88 board (a square is 16*rank
// + file, off the board when `sq & 0x88`), pseudo-legal moves filtered by making each and asking whether the mover's king
// is attacked; make and unmake in place. Checked against chess.js by perft on the standard test positions
// (tests/chess-board.mjs). Moves are numbers: from | to << 7 | promotion << 14 | flags << 17.
export const WHITE = 0, BLACK = 1;
export const EMPTY = 0, PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
const piece = (colour, kind) => (colour << 3) | kind;               // 1..6 white, 9..14 black
const kindOf = p => p & 7, colourOf = p => p >> 3;
const FL_EP = 1, FL_CASTLE = 2, FL_DOUBLE = 4;
const N = -16, S = 16, E = 1, W = -1;
const KNIGHT_D = [33, 31, 18, 14, -14, -18, -31, -33], KING_D = [17, 16, 15, 1, -1, -15, -16, -17];
const BISHOP_D = [17, 15, -15, -17], ROOK_D = [16, 1, -1, -16];
const CASTLE_MASK = new Uint8Array(128).fill(15);
// castling rights: 1 white king side, 2 white queen side, 4 black king side, 8 black queen side; a move from or to one of
// these squares takes the rights that square carries
CASTLE_MASK[0x74] = 15 & ~3; CASTLE_MASK[0x77] = 15 & ~1; CASTLE_MASK[0x70] = 15 & ~2;
CASTLE_MASK[0x04] = 15 & ~12; CASTLE_MASK[0x07] = 15 & ~4; CASTLE_MASK[0x00] = 15 & ~8;

export const moveFrom = m => m & 127, moveTo = m => (m >> 7) & 127, movePromo = m => (m >> 14) & 7, moveFlags = m => m >> 17;
const mk = (from, to, promo = 0, flags = 0) => from | (to << 7) | (promo << 14) | (flags << 17);
const sqName = sq => "abcdefgh"[sq & 7] + (8 - (sq >> 4));
const sqOf = name => (8 - Number(name[1])) * 16 + "abcdefgh".indexOf(name[0]);
/** A move in UCI words ("e2e4", "e7e8q"). */
export const uci = m => sqName(moveFrom(m)) + sqName(moveTo(m)) + (movePromo(m) ? " nbrq"[movePromo(m) - 1] : "");

export class Board {
  constructor(fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1") { this.load(fen); }

  load(fen) {
    const [rows, side, castle, ep, half, full] = fen.split(" ");
    this.sq = new Uint8Array(128);
    let r = 0, f = 0;
    for (const ch of rows) {
      if (ch === "/") { r++; f = 0; continue; }
      if (ch >= "1" && ch <= "8") { f += Number(ch); continue; }
      const kind = "pnbrqk".indexOf(ch.toLowerCase()) + 1;
      this.sq[r * 16 + f] = piece(ch === ch.toLowerCase() ? BLACK : WHITE, kind);
      f++;
    }
    this.side = side === "b" ? BLACK : WHITE;
    this.castle = (castle.includes("K") ? 1 : 0) | (castle.includes("Q") ? 2 : 0) | (castle.includes("k") ? 4 : 0) | (castle.includes("q") ? 8 : 0);
    this.ep = ep && ep !== "-" ? sqOf(ep) : -1;
    this.half = Number(half || 0);
    this.full = Number(full || 1);
    this.kings = [0, 0];
    for (let s = 0; s < 128; s++) if (!(s & 0x88) && kindOf(this.sq[s]) === KING) this.kings[colourOf(this.sq[s])] = s;
    this.stack = [];
    this.keys = [];
    return this;
  }

  /** Whether square `s` is attacked by `by`. */
  attacked(s, by) {
    const sq = this.sq, pawnDir = by === WHITE ? S : N;                      // a white pawn attacks from the square below
    for (const d of [pawnDir + E, pawnDir + W]) { const t = s + d; if (!(t & 0x88) && sq[t] === piece(by, PAWN)) return true; }
    for (const d of KNIGHT_D) { const t = s + d; if (!(t & 0x88) && sq[t] === piece(by, KNIGHT)) return true; }
    for (const d of KING_D) { const t = s + d; if (!(t & 0x88) && sq[t] === piece(by, KING)) return true; }
    for (const d of BISHOP_D) for (let t = s + d; !(t & 0x88); t += d) { const p = sq[t]; if (p) { if (colourOf(p) === by && (kindOf(p) === BISHOP || kindOf(p) === QUEEN)) return true; break; } }
    for (const d of ROOK_D) for (let t = s + d; !(t & 0x88); t += d) { const p = sq[t]; if (p) { if (colourOf(p) === by && (kindOf(p) === ROOK || kindOf(p) === QUEEN)) return true; break; } }
    return false;
  }

  inCheck(side = this.side) { return this.attacked(this.kings[side], side ^ 1); }

  /** The pseudo-legal moves (the king may be left in check), pushed onto `out`. */
  pseudo(out = []) {
    const sq = this.sq, me = this.side, them = me ^ 1, up = me === WHITE ? N : S;
    const startRank = me === WHITE ? 6 : 1, lastRank = me === WHITE ? 0 : 7;
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) { s += 7; continue; }
      const p = sq[s];
      if (!p || colourOf(p) !== me) continue;
      const k = kindOf(p);
      if (k === PAWN) {
        const one = s + up;
        const push = (to, flags = 0) => { if ((to >> 4) === lastRank) for (let q = QUEEN; q >= KNIGHT; q--) out.push(mk(s, to, q, flags)); else out.push(mk(s, to, 0, flags)); };
        if (!(one & 0x88) && !sq[one]) {
          push(one);
          const two = one + up;
          if ((s >> 4) === startRank && !sq[two]) out.push(mk(s, two, 0, FL_DOUBLE));
        }
        for (const d of [up + E, up + W]) {
          const t = s + d;
          if (t & 0x88) continue;
          if (sq[t] && colourOf(sq[t]) === them) push(t);
          else if (t === this.ep) out.push(mk(s, t, 0, FL_EP));
        }
      } else if (k === KNIGHT || k === KING) {
        for (const d of k === KNIGHT ? KNIGHT_D : KING_D) { const t = s + d; if (!(t & 0x88) && (!sq[t] || colourOf(sq[t]) === them)) out.push(mk(s, t)); }
        if (k === KING) {
          const home = me === WHITE ? 0x74 : 0x04, ks = me === WHITE ? 1 : 4, qs = me === WHITE ? 2 : 8;
          if (s === home && this.castle & (ks | qs) && !this.attacked(home, them)) {
            if (this.castle & ks && !sq[home + 1] && !sq[home + 2] && !this.attacked(home + 1, them) && !this.attacked(home + 2, them)) out.push(mk(home, home + 2, 0, FL_CASTLE));
            if (this.castle & qs && !sq[home - 1] && !sq[home - 2] && !sq[home - 3] && !this.attacked(home - 1, them) && !this.attacked(home - 2, them)) out.push(mk(home, home - 2, 0, FL_CASTLE));
          }
        }
      } else {
        const dirs = k === BISHOP ? BISHOP_D : k === ROOK ? ROOK_D : KING_D;
        for (const d of dirs) for (let t = s + d; !(t & 0x88); t += d) {
          if (!sq[t]) { out.push(mk(s, t)); continue; }
          if (colourOf(sq[t]) === them) out.push(mk(s, t));
          break;
        }
      }
    }
    return out;
  }

  /** The legal moves. */
  moves() {
    const out = [];
    for (const m of this.pseudo()) { this.make(m); if (!this.inCheck(this.side ^ 1)) out.push(m); this.unmake(); }
    return out;
  }

  make(m) {
    const sq = this.sq, from = moveFrom(m), to = moveTo(m), fl = moveFlags(m), p = sq[from], me = this.side;
    let captured = sq[to], capSq = to;
    if (fl & FL_EP) { capSq = to + (me === WHITE ? S : N); captured = sq[capSq]; sq[capSq] = EMPTY; }
    this.stack.push({ m, captured, capSq, castle: this.castle, ep: this.ep, half: this.half });
    sq[to] = movePromo(m) ? piece(me, movePromo(m)) : p;
    sq[from] = EMPTY;
    if (fl & FL_CASTLE) {
      const rFrom = to > from ? from + 3 : from - 4, rTo = to > from ? from + 1 : from - 1;
      sq[rTo] = sq[rFrom]; sq[rFrom] = EMPTY;
    }
    if (kindOf(p) === KING) this.kings[me] = to;
    this.castle &= CASTLE_MASK[from] & CASTLE_MASK[to];
    this.ep = fl & FL_DOUBLE ? (from + to) >> 1 : -1;
    this.half = kindOf(p) === PAWN || captured ? 0 : this.half + 1;
    if (me === BLACK) this.full++;
    this.side = me ^ 1;
  }

  unmake() {
    const u = this.stack.pop(), { m, captured, capSq } = u, sq = this.sq;
    const from = moveFrom(m), to = moveTo(m), fl = moveFlags(m);
    this.side ^= 1;
    const me = this.side;
    if (me === BLACK) this.full--;
    sq[from] = movePromo(m) ? piece(me, PAWN) : sq[to];
    sq[to] = EMPTY;
    if (captured) sq[capSq] = captured;
    if (fl & FL_CASTLE) {
      const rFrom = to > from ? from + 3 : from - 4, rTo = to > from ? from + 1 : from - 1;
      sq[rFrom] = sq[rTo]; sq[rTo] = EMPTY;
    }
    if (kindOf(sq[from]) === KING) this.kings[me] = from;
    this.castle = u.castle; this.ep = u.ep; this.half = u.half;
  }

  /** The position's key for repetition: placement, side, castling, the en passant square only if a capture there is legal. */
  key() {
    let k = "";
    for (let s = 0; s < 128; s++) { if (s & 0x88) { s += 7; continue; } k += String.fromCharCode(65 + this.sq[s]); }
    return k + this.side + this.castle + (this.ep >= 0 && this.moves().some(m => moveFlags(m) & FL_EP) ? this.ep : "");
  }

  /** Not enough material for either side to mate: kings alone, or a single minor piece. */
  bare() {
    let minors = 0;
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) { s += 7; continue; }
      const k = kindOf(this.sq[s]);
      if (k === PAWN || k === ROOK || k === QUEEN) return false;
      if (k === KNIGHT || k === BISHOP) minors++;
    }
    return minors <= 1;
  }

  fen() {
    let rows = [];
    for (let r = 0; r < 8; r++) {
      let row = "", e = 0;
      for (let f = 0; f < 8; f++) {
        const p = this.sq[r * 16 + f];
        if (!p) { e++; continue; }
        if (e) { row += e; e = 0; }
        const ch = "pnbrqk"[kindOf(p) - 1];
        row += colourOf(p) === WHITE ? ch.toUpperCase() : ch;
      }
      rows.push(row + (e || ""));
    }
    const c = (this.castle & 1 ? "K" : "") + (this.castle & 2 ? "Q" : "") + (this.castle & 4 ? "k" : "") + (this.castle & 8 ? "q" : "") || "-";
    return `${rows.join("/")} ${this.side ? "b" : "w"} ${c} ${this.ep >= 0 ? sqName(this.ep) : "-"} ${this.half} ${this.full}`;
  }
}

/** Leaves under `depth` plies: the standard check of a move generator. */
export function perft(b, depth) {
  if (depth === 0) return 1;
  const ms = b.moves();
  if (depth === 1) return ms.length;
  let n = 0;
  for (const m of ms) { b.make(m); n += perft(b, depth - 1); b.unmake(); }
  return n;
}

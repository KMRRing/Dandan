// Chess from zero (Fable 28 Nov 2026 23:05Z): what the net sees and what it says. The board is always seen from the side to
// move (black's board turned over, so one net plays both colours): 12 planes of 64 squares (own pawns..king, then the other
// side's), castling rights (own two, the other's two), the en passant file, the fifty-move count / 100 and a repetition
// flag: 783 inputs, about 35 of them on. A move is from-square * 64 + to-square in that turned view (a queen promotion is
// the plain move), and underpromotions take 72 more indices (from file × left/straight/right × knight/bishop/rook): 4,168.
// The net is a trunk (ReLU layers) with two heads: the policy's logit for each legal move, computed only for those, and the
// value (tanh, the side to move's expected score in -1..1).
import { WHITE, BLACK, moveFrom, moveTo, movePromo, KNIGHT, QUEEN } from "./ch-board.js";

export const N_IN = 783, N_POLICY = 4168;
const sq64 = (sq, side) => { const r = sq >> 4, f = sq & 7; return (side === WHITE ? r : 7 - r) * 8 + f; };

/** The indices of the inputs that are on (all inputs are 0 or 1 but the fifty-move count, returned as `half`). */
export function features(b, repeated = false) {
  const me = b.side, on = [];
  for (let s = 0; s < 128; s++) {
    if (s & 0x88) { s += 7; continue; }
    const p = b.sq[s];
    if (!p) continue;
    const colour = p >> 3, kind = p & 7;
    on.push((colour === me ? kind - 1 : 6 + kind - 1) * 64 + sq64(s, me));
  }
  const rights = me === WHITE ? [b.castle & 1, b.castle & 2, b.castle & 4, b.castle & 8] : [b.castle & 4, b.castle & 8, b.castle & 1, b.castle & 2];
  rights.forEach((x, i) => { if (x) on.push(768 + i); });
  if (b.ep >= 0) on.push(772 + (b.ep & 7));
  if (repeated) on.push(781);
  return { on, half: Math.min(1, b.half / 100) };       // 780 carries `half`
}

/** A move's policy index in the side to move's view. */
export function moveIndex(m, side) {
  const from = sq64(moveFrom(m), side), to = sq64(moveTo(m), side), promo = movePromo(m);
  if (!promo || promo === QUEEN) return from * 64 + to;
  const dir = (to & 7) - (from & 7) + 1;                 // 0 left, 1 straight, 2 right
  return 4096 + ((from & 7) * 3 + dir) * 3 + (promo - KNIGHT);
}

const f32 = b64 => { const u = Uint8Array.from(Buffer.from(b64, "base64")); return new Float32Array(u.buffer, u.byteOffset, u.byteLength / 4); };

/** A net from its file: { trunk: [{n, k, w, b}], policy: {k, w (N_POLICY × k), b}, value: [{n, k, w, b}] }, weights as base64
 *  float32 or plain arrays; `null` is the untrained net (uniform policy, value 0). */
export function loadNet(j) {
  if (!j) return null;
  const arr = x => (typeof x === "string" ? f32(x) : Float32Array.from(x.flat ? x.flat() : x));
  const layer = l => ({ n: l.n, k: l.k, w: arr(l.w), b: arr(l.b) });
  const trunk = j.trunk.map(layer), first = trunk[0], wt = new Float32Array(first.n * first.k);
  for (let o = 0; o < first.n; o++) for (let i = 0; i < first.k; i++) wt[i * first.n + o] = first.w[o * first.k + i];
  first.wt = wt;                                         // the first layer by input: most inputs are off
  return { trunk, policy: layer(j.policy), value: j.value.map(layer), name: j.name || "net" };
}

const dense = (l, x, relu) => {
  const y = new Float32Array(l.n);
  for (let o = 0; o < l.n; o++) { let s = l.b[o]; const row = o * l.k; for (let i = 0; i < l.k; i++) s += l.w[row + i] * x[i]; y[o] = relu && s < 0 ? 0 : s; }
  return y;
};

/** The net on a position: the legal moves' prior probabilities (softmax over their logits) and the value. */
export function evaluate(net, b, moves, repeated = false) {
  if (!net) return { priors: moves.map(() => 1 / moves.length), value: 0 };
  const { on, half } = features(b, repeated), first = net.trunk[0];
  let h = Float32Array.from(first.b);
  for (const i of on) { const col = i * first.n; for (let o = 0; o < first.n; o++) h[o] += first.wt[col + o]; }
  if (half) { const col = 780 * first.n; for (let o = 0; o < first.n; o++) h[o] += half * first.wt[col + o]; }
  for (let o = 0; o < h.length; o++) if (h[o] < 0) h[o] = 0;
  for (let i = 1; i < net.trunk.length; i++) h = dense(net.trunk[i], h, true);
  const P = net.policy, logits = moves.map(m => { const r = moveIndex(m, b.side) * P.k; let s = P.b[moveIndex(m, b.side)]; for (let i = 0; i < P.k; i++) s += P.w[r + i] * h[i]; return s; });
  const top = Math.max(...logits), e = logits.map(x => Math.exp(x - top)), tot = e.reduce((a, x) => a + x, 0);
  let v = h;
  net.value.forEach((l, i) => { v = dense(l, v, i < net.value.length - 1); });
  return { priors: e.map(x => x / tot), value: Math.tanh(v[0]) };
}

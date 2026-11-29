// Chess from zero (Fable 28 Nov 2026 23:05Z): what the net sees and what it says. The board is always seen from the side to
// move (black's board turned over, so one net plays both colours): 12 planes of 64 squares (own pawns..king, then the other
// side's), castling rights (own two, the other's two), the en passant file, the fifty-move count / 100 and a repetition
// flag: 783 inputs, about 35 of them on. A move is from-square * 64 + to-square in that turned view (a queen promotion is
// the plain move), and underpromotions take 72 more indices (from file × left/straight/right × knight/bishop/rook): 4,168.
// The net is a trunk with two heads: the policy's logit for each legal move, computed only for those, and the value (tanh,
// the side to move's expected score in -1..1). The trunk is dense ReLU layers, or (kind "conv", Fable 29 Nov 04:45Z) 3x3
// convolutions over the same inputs as 19 planes of the board, weights shared across squares (ch_train.py Conv).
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
  if (j.kind === "conv") return { kind: "conv", ch: j.ch, blocks: j.blocks, name: j.name || "net", p: Object.fromEntries(Object.entries(j.params).map(([k, v]) => [k, f32(v)])) };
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

/** A 3x3 (k 3, padding 1) or 1x1 convolution over planes of 64 squares, torch's weight layout [out][in][k][k]. */
function conv(x, cin, w, bias, cout, k, relu) {
  const y = new Float32Array(cout * 64);
  for (let o = 0; o < cout; o++) {
    const acc = y.subarray(o * 64, o * 64 + 64);
    acc.fill(bias[o]);
    for (let c = 0; c < cin; c++) {
      const src = c * 64;
      if (k === 1) { const wk = w[o * cin + c]; for (let i = 0; i < 64; i++) acc[i] += wk * x[src + i]; continue; }
      const base = (o * cin + c) * 9;
      for (let ky = -1; ky <= 1; ky++) for (let kx = -1; kx <= 1; kx++) {
        const wk = w[base + (ky + 1) * 3 + kx + 1];
        if (!wk) continue;
        for (let r = Math.max(0, -ky); r < Math.min(8, 8 - ky); r++) {
          const row = r * 8, srow = src + (r + ky) * 8 + kx;
          for (let f = Math.max(0, -kx); f < Math.min(8, 8 - kx); f++) acc[row + f] += wk * x[srow + f];
        }
      }
    }
    if (relu) for (let i = 0; i < 64; i++) if (acc[i] < 0) acc[i] = 0;
  }
  return y;
}

/** The 19 input planes (ch_train.py Conv.planes): 12 piece planes, the castling rights, the en passant file, the fifty-move
 *  count and repetition. */
export function convPlanes({ on, half }) {
  const x = new Float32Array(19 * 64);
  for (const i of on) {
    if (i < 768) x[i] = 1;
    else if (i < 772) x.fill(1, (12 + i - 768) * 64, (13 + i - 768) * 64);
    else if (i < 780) for (let r = 0; r < 8; r++) x[16 * 64 + r * 8 + (i - 772)] = 1;
    else if (i === 781) x.fill(1, 18 * 64, 19 * 64);
  }
  if (half) x.fill(half, 17 * 64, 18 * 64);
  return x;
}

/** The conv net's legal-move logits and value from a position's features and its legal moves' policy indices. */
/** The first layer from the inputs that are on: each adds its 3x3 kernel to the squares around it. About 35 of the 1,216
 *  plane squares are on, so this is some 30x less work than the dense convolution (29 Nov: 330 ms a move at 160
 *  simulations before, the dense layer's share). */
function stem(x, w, bias, cout) {
  const y = new Float32Array(cout * 64);
  for (let o = 0; o < cout; o++) y.fill(bias[o], o * 64, o * 64 + 64);
  for (let c = 0; c < 19; c++) for (let q = 0; q < 64; q++) {
    const v = x[c * 64 + q];
    if (!v) continue;
    const qr = q >> 3, qf = q & 7;
    for (let ky = -1; ky <= 1; ky++) {
      const r = qr - ky;
      if (r < 0 || r > 7) continue;
      for (let kx = -1; kx <= 1; kx++) {
        const f = qf - kx;
        if (f < 0 || f > 7) continue;
        const p = r * 8 + f, k = (ky + 1) * 3 + kx + 1;
        for (let o = 0; o < cout; o++) y[o * 64 + p] += v * w[(o * 19 + c) * 9 + k];
      }
    }
  }
  for (let i = 0; i < y.length; i++) if (y[i] < 0) y[i] = 0;
  return y;
}

export function forwardConv(net, feats, idx) {
  const P = net.p, ch = net.ch;
  let h = stem(convPlanes(feats), P["stem.weight"], P["stem.bias"], ch);
  for (let i = 0; i < 2 * net.blocks; i += 2) {
    const t = conv(conv(h, ch, P[`res.${i}.weight`], P[`res.${i}.bias`], ch, 3, true), ch, P[`res.${i + 1}.weight`], P[`res.${i + 1}.bias`], ch, 3, false);
    for (let j = 0; j < h.length; j++) h[j] = Math.max(0, h[j] + t[j]);
  }
  const ph = conv(h, ch, P["ph.weight"], P["ph.bias"], 2, 1, true), W = P["policy.weight"], B = P["policy.bias"];
  const logits = idx.map(i => { const r = i * 128; let s = B[i]; for (let k = 0; k < 128; k++) s += W[r + k] * ph[k]; return s; });
  const vh = conv(h, ch, P["vh.weight"], P["vh.bias"], 1, 1, true);
  const v1 = dense({ n: 64, k: 64, w: P["v1.weight"], b: P["v1.bias"] }, vh, true), v2 = dense({ n: 1, k: 64, w: P["v2.weight"], b: P["v2.bias"] }, v1, false);
  return { logits, value: Math.tanh(v2[0]) };
}

/** The net on a position: the legal moves' prior probabilities (softmax over their logits) and the value. */
export function evaluate(net, b, moves, repeated = false) {
  if (!net) return { priors: moves.map(() => 1 / moves.length), value: 0 };
  if (net.kind === "conv") {
    const { logits, value } = forwardConv(net, features(b, repeated), moves.map(m => moveIndex(m, b.side))), top = Math.max(...logits), e = logits.map(x => Math.exp(x - top)), tot = e.reduce((a, x) => a + x, 0);
    return { priors: e.map(x => x / tot), value };
  }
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

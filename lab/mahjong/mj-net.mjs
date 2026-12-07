// Mahjong's afterstate value net as a player (see mj-data.mjs): at its own discard the seat tries each legal discard on a
// copy of the state and keeps the one whose afterstate the net values most; every other decision (wins, calls, kongs,
// flowers) is still the hard bot's for now. A net file is mj_value.py's: { layers: [{ in, out, w, b }], prelu: [...], mean, scale }.
import { act, legal } from "./hong-engine.js";
import { decide } from "./hong-bot.js";

const floats = b => { const u = Uint8Array.from(Buffer.from(b, "base64")); return new Float32Array(u.buffer, u.byteOffset, u.length / 4); };

/** Features {d, n} → the net's input vector, as mj_value.py builds it. */
export function inputOf(x, j) {
  const v = new Float32Array(j.layers[0].in);
  for (let i = 0; i < x.d.length; i++) v[i] = (x.d.charCodeAt(i) - 48) / 4;
  for (let i = 0; i < x.n.length; i++) v[x.d.length + i] = (x.n[i] - j.mean[i]) / j.scale[i];
  return v;
}
export function valueOf(j) {
  const L = j.layers.map(l => ({ ...l, w: floats(l.w), b: floats(l.b) }));
  return v => {
    let h = v;
    L.forEach((l, li) => {
      const y = new Float32Array(l.out);
      for (let o = 0; o < l.out; o++) { let s = l.b[o]; for (let i = 0; i < l.in; i++) s += l.w[o * l.in + i] * h[i]; y[o] = li < L.length - 1 ? (s > 0 ? s : s * j.prelu[li]) : s; }
      h = y;
    });
    return h[0];
  };
}
/** A policy: (state, seat) → { action }. */
export function netPolicy(j, features) {
  const value = valueOf(j);
  return (state, seat) => {
    const options = legal(state, seat);
    if (!options.some(a => a.t === "discard") || options.some(a => a.t === "win")) return decide(state, seat, { noise: false });
    const hard = decide(state, seat, { noise: false });
    if (hard?.action?.t !== "discard") return hard;               // the hard bot's kong or flowers, as it chose
    let best = null, bestV = -Infinity;
    for (const a of options.filter(x => x.t === "discard")) {
      const s = structuredClone(state);
      act(s, seat, a);
      const v = value(inputOf(features(s, seat), j));
      if (v > bestV) { bestV = v; best = a; }
    }
    return { action: best };
  };
}

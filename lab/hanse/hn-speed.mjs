// Net-in-the-loop speed: whole games where every decision with more than one legal action runs a random-weight MLP
// (features -> 256 -> 256 -> N logits + value), masked softmax, sampled action. Not a strength test: it prices the
// forward pass and the legal-mask work per game, to size the self-play budget.
// usage: node lab/hanse/hn-speed.mjs [games=20] [ply cap=3000]
import { rules } from "./factor-rules.js";
import { seeded, mix } from "./seats.js";
import { N, legalMask, apply } from "./hn-actions.mjs";
import { D, features } from "./hn-features.mjs";

const GAMES = Number(process.argv[2] || 20), PLY_CAP = Number(process.argv[3] || 3000), H = 256;
/** An MLP of random weights (Xavier-ish): the input layer is walked by column so zero inputs, most of the board, cost nothing. */
function net(rng) {
  const mat = (i, o) => { const w = new Float32Array(i * o), a = Math.sqrt(3 / i); for (let x = 0; x < w.length; x++) w[x] = (rng() * 2 - 1) * a; return w; };
  return { w1: mat(D, H), b1: new Float32Array(H), w2: mat(H, H), b2: new Float32Array(H), wp: mat(H, N), bp: new Float32Array(N), wv: mat(H, 1), h1: new Float32Array(H), h2: new Float32Array(H), logits: new Float32Array(N), value: 0 };
}
function forward(m, x) {
  const { w1, b1, w2, b2, wp, bp, wv, h1, h2, logits } = m;
  h1.set(b1);
  for (let i = 0; i < D; i++) { const v = x[i]; if (v === 0) continue; const row = i * H; for (let j = 0; j < H; j++) h1[j] += v * w1[row + j]; }
  for (let j = 0; j < H; j++) if (h1[j] < 0) h1[j] = 0;
  h2.set(b2);
  for (let i = 0; i < H; i++) { const v = h1[i]; if (v === 0) continue; const row = i * H; for (let j = 0; j < H; j++) h2[j] += v * w2[row + j]; }
  for (let j = 0; j < H; j++) if (h2[j] < 0) h2[j] = 0;
  logits.set(bp);
  let val = 0;
  for (let i = 0; i < H; i++) { const v = h2[i]; if (v === 0) continue; const row = i * N; for (let j = 0; j < N; j++) logits[j] += v * wp[row + j]; val += v * wv[i]; }
  m.value = Math.tanh(val);
}
/** Samples among the legal indices by masked softmax. */
function sample(m, mask, rng) {
  let top = -Infinity;
  for (let i = 0; i < N; i++) if (mask[i] && m.logits[i] > top) top = m.logits[i];
  let z = 0; const p = m.logits;
  for (let i = 0; i < N; i++) { if (mask[i]) { p[i] = Math.exp(p[i] - top); z += p[i]; } else p[i] = 0; }
  let u = rng() * z;
  for (let i = 0; i < N; i++) if (mask[i] && (u -= p[i]) < 0) return i;
  for (let i = N - 1; i >= 0; i--) if (mask[i]) return i;
}

const model = net(seeded(42)), x = new Float32Array(D), pickRng = seeded(7);
let games = 0, ended = 0, plies = 0, decisions = 0, legalSum = 0, legalMax = 0, fwdMs = 0, maskMs = 0;
const t0 = performance.now();
for (let g = 0; g < GAMES; g++) {
  const seed = 5000 + g;
  let s = rules.deal({ seats: 4, options: {}, rng: seeded(seed) }), n = 0;
  while (!rules.over(s) && n < PLY_CAP) {
    const seat = rules.toMove(s), a = performance.now(), mask = legalMask(s, seat);
    let count = 0, only = -1;
    for (let i = 0; i < N; i++) if (mask[i]) { count++; only = i; }
    maskMs += performance.now() - a;
    let choice = only;
    if (count > 1) {
      const b = performance.now();
      features(s, seat, x); forward(model, x);
      fwdMs += performance.now() - b;
      choice = sample(model, mask, pickRng);
      decisions++; legalSum += count; legalMax = Math.max(legalMax, count);
    }
    const r = apply(s, seat, choice, { rng: seeded(s.step === "roll" ? mix(seed, 1e6 + s.turnNo) : mix(seed, 2e6 + n)), now: 0 }, rules.act);
    if (typeof r === "string") throw new Error(`game ${seed} ply ${n}: refused: ${r}`);
    s = r; n++;
  }
  games++; plies += n; if (rules.over(s)) ended++;
}
const secs = (performance.now() - t0) / 1000;
console.log(`inputs ${D}, hidden ${H}x2, outputs ${N}+value`);
console.log(`${games} games (${ended} ended, ${games - ended} capped at ${PLY_CAP} plies) in ${secs.toFixed(1)} s: ${(games / secs).toFixed(2)} games/s on one core`);
console.log(`per game: ${(plies / games).toFixed(0)} plies, ${(decisions / games).toFixed(0)} net decisions; legal actions per decision mean ${(legalSum / decisions).toFixed(1)}, max ${legalMax}`);
console.log(`forward pass incl. features ${(fwdMs / decisions).toFixed(3)} ms; mask+count ${(maskMs / plies).toFixed(3)} ms a ply; net share of wall time ${(100 * fwdMs / 1000 / secs).toFixed(0)}%`);

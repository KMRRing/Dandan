// Mahjong's policy/value net in JS (planner Fable's recipe, as Hanse's hn-net.mjs): one MLP over the own-information inputs of
// mj-features.mjs, a logit per action of mj-actions.mjs and a value head, trained by mj_ppo.py and run here in the rollouts.
// (mj-net.mjs is the older afterstate value net that defers to hong-bot; not this.)
//
// File layout (JSON, mj_ppo.py writes it, loadNet reads it): { name, kind: "mj-mlp", in, out, h: [hidden sizes], trunk:
// [{k, n, w, b}], policy: {k, n, w, b}, value: {k: h.at(-1), n: 1, w, b}, ...free metadata (iter, parent) }. Each w is
// base64 little-endian float32, row-major [k inputs][n outputs] (a torch Linear's weight transposed), b is [n]. Hidden
// units are ReLU. The value is LINEAR, not squashed: the seat's expected payment for the hand in units of VALUE_SCALE (a
// payment can be negative and runs past 1, so a sigmoid would be wrong, unlike Hanse's win chance).
import { D } from "./mj-features.mjs";
import { N } from "./mj-actions.mjs";

export const KIND = "mj-mlp";
export const VALUE_SCALE = 32;      // payment units per value unit: the least a legal win pays (3 fan, off a discard: 4 x 8)
const f32 = b64 => { const u = Uint8Array.from(Buffer.from(b64, "base64")); return new Float32Array(u.buffer, u.byteOffset, u.byteLength / 4); };

/** A net from its JSON. The policy matrix is kept transposed so only legal actions' logits are computed. */
export function loadNet(j) {
  if (j.kind !== KIND) throw new Error(`not an ${KIND} net (kind ${j.kind})`);
  if (j.in !== D || j.out !== N) throw new Error(`net ${j.name} is for ${j.in} inputs / ${j.out} actions, the code has ${D} / ${N}`);
  const layer = l => ({ k: l.k, n: l.n, w: f32(l.w), b: f32(l.b) });
  const trunk = j.trunk.map(layer), policy = layer(j.policy), value = layer(j.value);
  const H = policy.k, wpT = new Float32Array(N * H);
  for (let i = 0; i < H; i++) for (let a = 0; a < N; a++) wpT[a * H + i] = policy.w[i * N + a];
  return { name: j.name, trunk, policy, value, wpT, bits: trunk.map(l => new Float32Array(l.n)), logits: new Float32Array(N), meta: j };
}

/** Trunk forward from a dense input; the first layer is walked by input so the many zero inputs cost nothing. Returns the value. */
export function forward(net, x) {
  let prev = x, k = D;
  for (let L = 0; L < net.trunk.length; L++) {
    const { n, w, b } = net.trunk[L], h = net.bits[L];
    h.set(b);
    for (let i = 0; i < k; i++) { const v = prev[i]; if (v === 0) continue; const row = i * n; for (let j = 0; j < n; j++) h[j] += v * w[row + j]; }
    for (let j = 0; j < n; j++) if (h[j] < 0) h[j] = 0;
    prev = h; k = n;
  }
  let z = net.value.b[0];
  for (let i = 0; i < k; i++) z += prev[i] * net.value.w[i];
  return z;
}

/**
 * The net's decision over `legal` (indices, at least two): the chosen action, its log-probability under the full masked
 * softmax (what PPO's ratio needs), and the value. `greedy` takes the best logit instead of sampling (for gates).
 */
export function decide(net, x, legal, rng, greedy = false) {
  const value = forward(net, x), h = net.bits[net.bits.length - 1], H = net.policy.k, { logits, wpT } = net, bp = net.policy.b;
  let top = -Infinity, best = legal[0];
  for (const a of legal) {
    let z = bp[a]; const row = a * H;
    for (let i = 0; i < H; i++) z += h[i] * wpT[row + i];
    logits[a] = z;
    if (z > top) { top = z; best = a; }
  }
  let sum = 0;
  for (const a of legal) sum += Math.exp(logits[a] - top);
  const logZ = top + Math.log(sum);
  let pick = best;
  if (!greedy) {
    let u = rng() * sum;
    pick = legal[legal.length - 1];
    for (const a of legal) if ((u -= Math.exp(logits[a] - top)) < 0) { pick = a; break; }
  }
  return { action: pick, logp: logits[pick] - logZ, value };
}

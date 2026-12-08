// Hanse's policy/value net in JS (Fable 7 Dec 2026 13:40Z recipe): one MLP over the own-information inputs of hn-features.mjs,
// a logit per action of hn-actions.mjs and a value head, trained by hn_ppo.py and run here in the rollouts.
//
// File layout (JSON, hn_ppo.py writes it, loadNet reads it): { name, kind: "hn-mlp", in, out, h: [hidden sizes], trunk:
// [{k, n, w, b}], policy: {k, n, w, b}, value: {k: h.at(-1), n: 1, w, b}, ...free metadata (iter, parent) }. Each w is
// base64 little-endian float32, row-major [k inputs][n outputs] (a torch Linear's weight transposed), b is [n]. Hidden units
// are ReLU; the value is sigmoid(linear), the seat's chance of winning, since the return is 1 for a win and 0 otherwise.
// The sizes are checked against hn-features/hn-actions so a net made for another input or action layout fails loudly.
import { D } from "./hn-features.mjs";
import { N } from "./hn-actions.mjs";

export const KIND = "hn-mlp";
const f32 = b64 => { const u = Uint8Array.from(Buffer.from(b64, "base64")); return new Float32Array(u.buffer, u.byteOffset, u.byteLength / 4); };

/** A net from its JSON. The policy matrix is also kept transposed: only legal actions' logits are computed (about 40 of 489). */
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
  return 1 / (1 + Math.exp(-z));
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

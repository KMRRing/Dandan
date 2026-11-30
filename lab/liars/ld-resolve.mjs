// Liar's Dice's depth-2 re-solve, batched, in plain JS for the CPU fleet (Fable 30 Nov 05:30Z: 5×5 on the fleet, no image
// change). The same CFR+ as ld-engine.mjs solveSubgame with the gadget and Modicum's leaves, cut at depth 2, but organised
// as lab/liars/ld_resolve_torch.py's batched form: matrices once per public state (a cut's four continuations, a leaf's
// payoffs), and per pass one sweep over each state's matrices that serves all of its cut nodes at once (each matrix
// element read once a pass, not once per cut node). Below the first ply the opponent's actions can be cut to the
// blueprint's top bids (topActions: 5×5's play budget, top 4).
import { payoffMatrix, leafMatrix, BIASES, topActions, publicKey } from "./ld-engine.mjs";

const CH = Object.keys(BIASES);

/** The depth-2 subgame at `root`, searcher root.who: shape and matrices in the searcher's orientation [its hand][the
 *  opponent's hand], its payoff. `memo` is the searcher's continuation cache (ld-engine payoffMatrix, Markov keys). */
export function buildSubgame(root, H, blueprint, memo, { top = 0 } = {}) {
  const me = root.who, nm = H[me].length, no = H[1 - me].length, sign = me === 0 ? 1 : -1;
  const orient = M => {                                // seat 0's payoff [h0][h1] → the searcher's [mine][theirs]
    if (me === 0) return M;                            // already so: shared, not copied
    const out = new Float32Array(nm * no), n1 = H[1].length;
    for (let i = 0; i < nm; i++) for (let j = 0; j < no; j++) out[i * no + j] = sign * (me === 0 ? M[i * n1 + j] : M[j * n1 + i]);
    return out;
  };
  // the oriented matrices are kept in the searcher's cache too: the same states and leaves recur at every decision and round.
  // Cuts share by public state only under a blueprint that sees only the public state (blueprint.markov); any other
  // blueprint plays differently below each history, so its cuts are keyed by node.
  const markov = blueprint.markov === true;
  const kept = (memo.oriented ||= new Map()), once = (key, make) => { let m = kept.get(key); if (!m) kept.set(key, (m = make())); return m; };
  const leaves = [], lIdx = new Map(), states = [], sIdx = new Map(), abstract = top ? topActions(H, blueprint, top) : null;
  const leaf = n => {
    const key = `${n.bid.n}${n.bid.z ? "z" : "w"}${n.bid.f}|${n.bid.s}|${n.challenger}|${n.stake}`;
    if (!lIdx.has(key)) { lIdx.set(key, leaves.length); leaves.push(once(`L${key}`, () => orient(leafMatrix(n, H)))); }
    return lIdx.get(key);
  };
  const cut = n => {
    const key = markov ? publicKey(n) : n;
    if (!sIdx.has(key)) { sIdx.set(key, states.length); const make = () => CH.map(c => orient(payoffMatrix(n, H, blueprint, me, BIASES[c], memo[c], markov))); states.push(markov ? once(`S${key}`, make) : make()); }
    return sIdx.get(key);
  };
  const rootLeaves = [], nodes = [];
  root.kids.forEach((k, i) => {
    if (k.leaf) { rootLeaves.push([i, leaf(k)]); return; }
    const keep = abstract ? abstract(k) : null, acts = [];
    k.kids.forEach((g, b) => { if (!keep || keep[b]) acts.push(g.leaf ? { b, leaf: leaf(g) } : { b, cut: cut(g) }); });
    nodes.push({ i, acts, width: k.kids.length });
  });
  return { me, nm, no, A: root.kids.length, rootLeaves, nodes, leaves, states };
}

const matchRegrets = (R, n, w) => {                  // regret matching over w entries starting at n·w
  let t = 0;
  for (let a = 0; a < w; a++) t += R[n * w + a];
  const out = new Float64Array(w);
  for (let a = 0; a < w; a++) out[a] = t > 0 ? R[n * w + a] / t : 1 / w;
  return out;
};

/** CFR+ on the subgame for `passes` passes from `ranges` (each seat's reach per hand), with the gadget when `protect` (the
 *  opponent's counterfactual values from the solve above) is given. Returns the root's average strategy per hand of the
 *  searcher, and the searcher's counterfactual values at each root action under the average (what the next re-solve
 *  protects). */
export function resolve(sub, H, ranges, protect, passes) {
  const { me, nm, no, A, rootLeaves, nodes, leaves, states } = sub, C = CH.length, pm = H[me].map(h => h.p), po = H[1 - me].map(h => h.p);
  const rm0 = Float64Array.from(ranges[me]), ro0 = Float64Array.from(ranges[1 - me]);
  const K = nodes.length;
  // the cut entries grouped by state, and the regret tables
  const cuts = [];
  nodes.forEach((nd, k) => nd.acts.forEach((x, b) => { if (x.cut !== undefined) cuts.push({ k, b, s: x.cut }); }));
  const byState = states.map(() => []);
  cuts.forEach((e, c) => byState[e.s].push(c));
  const Rr = new Float64Array(nm * A), Sr = new Float64Array(nm * A);
  const Ro = nodes.map(nd => new Float64Array(no * nd.acts.length)), So = nodes.map(nd => new Float64Array(no * nd.acts.length));
  const Rc = new Float64Array(cuts.length * no * C), Sc = new Float64Array(cuts.length * no * C);
  const G = protect ? new Float64Array(no * 2) : null;
  const ws = [], vmE = [], voE = [];                   // per node: the opponent's strategy, the values per action
  nodes.forEach(nd => { const B = nd.acts.length; ws.push(new Float64Array(no * B)); vmE.push(new Float64Array(B * nm)); voE.push(new Float64Array(B * no)); });
  const voc = new Float64Array(cuts.length * no * C), q = new Float64Array(cuts.length * no * C);

  const walk = (t, average, ro) => {
    const sr = new Float64Array(nm * A);
    for (let h = 0; h < nm; h++) sr.set(matchRegrets(average ? Sr : Rr, h, A), h * A);
    for (let c = 0; c < cuts.length; c++) for (let j = 0; j < no; j++) q.set(matchRegrets(average ? Sc : Rc, c * no + j, C), (c * no + j) * C);
    const wo = new Float64Array(no);
    for (let j = 0; j < no; j++) wo[j] = po[j] * ro[j];
    const rmK = nodes.map(nd => { const r = new Float64Array(nm); for (let h = 0; h < nm; h++) r[h] = pm[h] * rm0[h] * sr[h * A + nd.i]; return r; });   // chance × reach
    nodes.forEach((nd, k) => {
      const B = nd.acts.length, so = ws[k];
      for (let j = 0; j < no; j++) so.set(matchRegrets(average ? So[k] : Ro[k], j, B), j * B);
      vmE[k].fill(0); voE[k].fill(0);
      // the depth-2 leaves
      nd.acts.forEach((x, b) => {
        if (x.leaf === undefined) return;
        const L = leaves[x.leaf], vm = vmE[k].subarray(b * nm, b * nm + nm), vo = voE[k].subarray(b * no, b * no + no), r = rmK[k];
        for (let i = 0; i < nm; i++) {
          let s = 0;
          const row = i * no, ri = r[i];
          for (let j = 0; j < no; j++) { const m = L[row + j]; s += m * wo[j] * so[j * B + b]; vo[j] -= ri * m; }
          vm[i] = s;
        }
      });
    });
    // the cut nodes, one sweep per public state over its matrices for all of its cut nodes
    voc.fill(0);
    states.forEach((Ms, s) => {
      const es = byState[s], m = es.length;
      if (!m) return;
      const X = new Float64Array(nm * m);              // [hand][entry]: the searcher's chance-weighted reach into the cut
      es.forEach((c, e) => { const r = rmK[cuts[c].k]; for (let i = 0; i < nm; i++) X[i * m + e] = r[i]; });
      const out = new Float64Array(nm * m), vcs = Ms.map(() => new Float64Array(no * m));
      Ms.forEach((M, ch) => {
        const W = new Float64Array(no * m), V = vcs[ch];     // [their hand][entry]: their reach through the cut × its choice
        es.forEach((c, e) => {
          const { k, b } = cuts[c], B = nodes[k].acts.length, so = ws[k];
          for (let j = 0; j < no; j++) W[j * m + e] = wo[j] * so[j * B + b] * q[(c * no + j) * C + ch];
        });
        for (let i = 0; i < nm; i++) {
          const row = i * no, oi = i * m;
          for (let j = 0; j < no; j++) {
            const x = M[row + j], wj = j * m;
            if (x === 0) continue;
            for (let e = 0; e < m; e++) { out[oi + e] += x * W[wj + e]; V[wj + e] -= x * X[oi + e]; }
          }
        }
      });
      es.forEach((c, e) => {
        const { k, b } = cuts[c], vm = vmE[k].subarray(b * nm, b * nm + nm), vo = voE[k].subarray(b * no, b * no + no);
        for (let i = 0; i < nm; i++) vm[i] = out[i * m + e];
        for (let j = 0; j < no; j++) {
          let v = 0;
          for (let ch = 0; ch < C; ch++) { const x = vcs[ch][j * m + e]; voc[(c * no + j) * C + ch] = x; v += q[(c * no + j) * C + ch] * x; }
          vo[j] = v;
        }
      });
    });
    // up to the root
    const vmChild = new Float64Array(A * nm), voTotal = new Float64Array(no);
    nodes.forEach((nd, k) => {
      const B = nd.acts.length, so = ws[k], vm = vmChild.subarray(nd.i * nm, nd.i * nm + nm), voNode = new Float64Array(no);
      for (let b = 0; b < B; b++) for (let i = 0; i < nm; i++) vm[i] += vmE[k][b * nm + i];
      for (let j = 0; j < no; j++) { let v = 0; for (let b = 0; b < B; b++) v += so[j * B + b] * voE[k][b * no + j]; voNode[j] = v; voTotal[j] += v; }
      if (t) {
        for (let j = 0; j < no; j++) for (let b = 0; b < B; b++) {
          const at = j * B + b;
          Ro[k][at] = Math.max(0, Ro[k][at] + voE[k][b * no + j] - voNode[j]);
          So[k][at] += t * ro[j] * so[at];
        }
      }
    });
    if (t) cuts.forEach(({ k, b }, c) => {
      const B = nodes[k].acts.length, so = ws[k];
      for (let j = 0; j < no; j++) {
        const vo = voE[k][b * no + j], w = t * ro[j] * so[j * B + b];
        for (let ch = 0; ch < C; ch++) {
          const at = (c * no + j) * C + ch;
          Rc[at] = Math.max(0, Rc[at] + voc[at] - vo);
          Sc[at] += w * q[at];
        }
      }
    });
    for (const [i, l] of rootLeaves) {
      const L = leaves[l], vm = vmChild.subarray(i * nm, i * nm + nm);
      for (let h = 0; h < nm; h++) {
        let s = 0;
        const row = h * no, w = pm[h] * rm0[h] * sr[h * A + i];
        for (let j = 0; j < no; j++) { const x = L[row + j]; s += x * wo[j]; voTotal[j] -= w * x; }
        vm[h] = s;
      }
    }
    if (t) for (let h = 0; h < nm; h++) {
      let v = 0;
      for (let i = 0; i < A; i++) v += sr[h * A + i] * vmChild[i * nm + h];
      for (let i = 0; i < A; i++) {
        const at = h * A + i;
        Rr[at] = Math.max(0, Rr[at] + vmChild[i * nm + h] - v);
        Sr[at] += t * rm0[h] * sr[at];
      }
    }
    return { voTotal, vmChild };
  };

  for (let t = 1; t <= passes; t++) {
    if (!G) { walk(t, false, ro0); continue; }
    const f = new Float64Array(no);
    for (let j = 0; j < no; j++) { const e = G[2 * j], x = G[2 * j + 1]; f[j] = e + x > 0 ? e / (e + x) : 0.5; }
    const ro = ro0.map((x, j) => x * f[j]), { voTotal } = walk(t, false, ro);
    for (let j = 0; j < no; j++) {
      const mean = f[j] * voTotal[j] + (1 - f[j]) * protect[j];
      G[2 * j] = Math.max(0, G[2 * j] + voTotal[j] - mean); G[2 * j + 1] = Math.max(0, G[2 * j + 1] + protect[j] - mean);
    }
  }
  const strategy = Array.from({ length: nm }, (_, h) => Array.from(matchRegrets(Sr, h, A)));
  const { vmChild } = walk(0, true, ro0);
  return { strategy, next: Array.from({ length: A }, (_, i) => Array.from(vmChild.subarray(i * nm, i * nm + nm))) };
}

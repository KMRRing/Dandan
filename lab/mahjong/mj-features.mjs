// Mahjong's net inputs, own information only: my concealed hand and the one tile I just drew, everything public (melds,
// discards, flowers, the last discard, the wall's size, how many tiles each other seat holds), and what is therefore unseen.
// Other seats' hands and the wall's order are never read; neither are the pending claims of other seats (hidden until the
// engine settles them). Seats are RELATIVE (0 = me, 1 = next to play), so one net plays any seat. A face-down (concealed)
// kong of another seat is public only as "that seat has one", not as a tile kind, so the unseen counts leave it out too.
// No hand-built features (no shanten, no waits): counts of tiles and of public structure only. A change here changes D and
// invalidates every saved net, which loadNet refuses.
import { counts, windOf, wallLeft, deal, DEFAULTS } from "./hong-engine.js";
import { toMove } from "./mj-actions.mjs";

const meldTiles = m => (m.t === "chow" ? [m.k, m.k + 1, m.k + 2] : m.t === "kong" ? [m.k, m.k, m.k, m.k] : [m.k, m.k, m.k]);

export function features(s, seat, out) {
  out.fill(0);
  let k = 0;
  const put = x => { out[k++] = x; }, hot = (n, i) => { for (let j = 0; j < n; j++) put(j === i ? 1 : 0); };
  const me = s.seats[seat], mine = counts(me.hand), seen = mine.slice(), order = [0, 1, 2, 3].map(r => (seat + r) % 4);
  for (let t = 0; t < 34; t++) for (let n = 1; n <= 4; n++) put(mine[t] >= n ? 1 : 0);        // my hand, as a thermometer per kind
  const hideKong = (o, m) => o !== seat && m.t === "kong" && !m.open;
  for (const o of order) {
    const S = s.seats[o], c = new Array(34).fill(0), r = new Array(34).fill(0);
    for (const m of S.melds) if (!hideKong(o, m)) for (const t of meldTiles(m)) c[t]++;
    for (const d of S.river) if (d.by === undefined) r[d.k]++;                                  // a claimed discard lives in the meld
    for (let t = 0; t < 34; t++) { seen[t] += c[t] + r[t]; put(c[t] / 4); put(r[t] / 4); }
  }
  for (let t = 0; t < 34; t++) put(Math.max(0, 4 - seen[t]) / 4);
  const claim = s.phase === "claim" || s.phase === "rob";
  for (let t = 0; t < 34; t++) put(claim && s.last.k === t ? 1 : 0);                             // the discard (or added-kong tile) in question
  for (let r = 0; r < 4; r++) put(claim && s.last.seat === order[r] ? 1 : 0);
  const mineNow = s.phase === "act" && s.turn === seat && s.drawn !== null;
  for (let t = 0; t < 34; t++) put(mineNow && s.drawn === t ? 1 : 0);                            // the tile I just drew
  for (const o of order) { const f = s.seats[o].flowers; for (let t = 34; t < 42; t++) put(f.includes(t) ? 1 : 0); }
  for (const o of order) {
    const S = s.seats[o];
    put(S.melds.filter(m => m.t === "chow").length / 4); put(S.melds.filter(m => m.t === "pung").length / 4);
    put(S.melds.filter(m => m.t === "kong" && m.open).length / 4); put(S.melds.filter(m => m.t === "kong" && !m.open).length / 4);
    put(S.hand.length / 14); put(S.river.length / 20); put(S.flowers.length / 8);
  }
  hot(4, windOf(s, seat)); hot(4, s.round); hot(4, (s.dealer - seat + 4) % 4);
  put(s.phase === "act" ? 1 : 0); put(s.phase === "claim" ? 1 : 0); put(s.phase === "rob" ? 1 : 0);
  put(wallLeft(s) / 100);
  const f = s.flags;
  put(me.passBlock ? 1 : 0); put(f.firstTurn[seat] ? 1 : 0); put(f.afterKong ? 1 : 0); put(f.kongChain / 2);
  put(f.lastDraw ? 1 : 0); put(f.finalDiscard ? 1 : 0); put(f.calls / 8);
  put(s.liable.some((l, o) => l === seat && o !== seat) ? 1 : 0);                                // I am liable (包) for someone's self-draw
  put(toMove(s) === seat ? 1 : 0);
  return k;
}
export const D = (() => { const s = deal({ seed: 1, dealer: 0, opts: DEFAULTS }); return features(s, 0, new Float32Array(4096)); })();

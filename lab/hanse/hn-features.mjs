// Hanse's net inputs, own information only (split out of hn-speed.mjs so the rollout, the net and the speed bench share one
// definition; a change here changes D and invalidates every saved net, which loadNet refuses).
import { pointsOf, rules } from "./factor-rules.js";
import { HEXES, VERTS, EDGES, PORT_AT, pips } from "./factor-board.js";
import { seeded } from "./seats.js";

const STEPS = ["setup", "roll", "main", "discard", "blockade", "steal", "causeway", "offer", "pick", "over"];
const CARDS = ["privateer", "patent", "causeway", "windfall", "corner"];

/**
 * What `seat` may know, relative to itself (seat 0 = me, 1 = next clockwise): my hand and cards, the public board, and
 * every seat's PUBLIC counts (hand size, visible points, pieces, fleet). Another seat's cards and the deck's order are not
 * read; the open offer is public to the table.
 */
export function features(s, seat, out) {
  out.fill(0);
  let k = 0;
  const put = x => { out[k++] = x; }, rel = i => (i - seat + s.seats) % s.seats;
  s.hand[seat].forEach(n => put(n / 8));
  const mine = {}; for (const c of s.devs[seat]) mine[c] = (mine[c] || 0) + 1;
  CARDS.forEach(c => put((mine[c] || 0) / 3));
  put(s.fresh.length / 3); put(s.playedDev ? 1 : 0);
  for (let r = 0; r < 4; r++) {                            // per relative seat: public counts (a seat missing at three-up reads zero)
    const i = (seat + r) % s.seats, here = r < s.seats;
    put(here ? s.hand[i].reduce((t, x) => t + x, 0) / 10 : 0);
    put(here ? pointsOf(s, i, false) / 10 : 0);
    put(here ? s.devs[i].length / 5 : 0);
    put(here ? s.played[i] / 5 : 0);
    put(here && s.longest === i ? 1 : 0); put(here && s.army === i ? 1 : 0);
  }
  put(pointsOf(s, seat, true) / 10); put(s.deck.length / 25);
  for (const v of VERTS.keys()) { const o = s.vo[v] ? rel(s.vo[v] - 1) : -1; for (let r = 0; r < 4; r++) put(o === r ? s.vl[v] / 2 : 0); }
  for (const e of EDGES.keys()) { const o = s.eo[e] ? rel(s.eo[e] - 1) : -1; for (let r = 0; r < 4; r++) put(o === r ? 1 : 0); }
  HEXES.forEach((_, h) => { for (let t = 0; t < 6; t++) put(s.kind[h] === t ? 1 : 0); put(pips(s.num[h]) / 5); put(s.robber === h ? 1 : 0); });
  PORT_AT.forEach((_, p) => { for (let t = 0; t < 6; t++) put((s.ports[p] === "any" ? 5 : s.ports[p]) === t ? 1 : 0); });
  STEPS.forEach(st => put(s.step === st ? 1 : 0));
  put(s.part === "post" ? 1 : 0);
  put(s.turn === seat ? 1 : 0); put(s.turnNo / 100); put(s.offers / 4);
  put((s.owe[seat] - (s.dp?.[seat]?.reduce((t, x) => t + x, 0) || 0)) / 8);
  if (s.step === "offer" || s.step === "pick") { put(rel(s.offer.from) / 3); s.offer.give.forEach(n => put(n / 2)); s.offer.get.forEach(n => put(n / 2)); }
  return k;
}
export const D = (() => { const s = rules.deal({ seats: 4, options: {}, rng: seeded(1) }); return features(s, 0, new Float32Array(4096)); })();


// Hanse's fixed action space for a learned policy: every move kind act() accepts, as one index, so a net can put a logit on
// each and a mask can say which are legal now. The layout is built once from the board's sizes (see KINDS for the order).
//
// Choices, and why:
//  - Setup reuses ROAD/POST: the setup move is the same {t:"build"} as a main-phase one, and the step tells them apart.
//  - Seat choices (steal victim, which answer to take) are RELATIVE to the acting seat (1 = next clockwise), so a net trained
//    in one seat plays any; absolute seat numbers would force it to learn four copies of each skill.
//  - Offers: give and take over the 5 resources, disjoint, 1..OFFER_CAP cards a side, no "?" tiles (ag = aw = 0). Cap 2 is
//    230 offers; the cap is a constant so a bigger table can be tried (cap 1: 20, cap 3: 1,170).
//  - Answers to an offer: no / yes (exact). Counter-proposals are left out of v1: they are cards-for-cards again and would
//    multiply the space by the hand sizes; a "no" plus the proposer's next offer covers most of what a counter does.
//  - Discard: a multiset of up to ~7 cards from five kinds runs to 1,000+ vectors, so it is a sequence of single-card actions
//    (DISCARD[r] = "give up one r"). The part-made discard lives in s.dp[seat] on the state (act() has no such step) and
//    apply() sends the whole discard to act() when the count reaches what is owed. Every multiset is reachable.
//  - Bank: one lot only (give `rate` of i, take one j: 20 actions). Multi-lot and "?" bank trades are left out of v1; two
//    one-lot trades reach the same hands, one decision longer.
//  - Windfall is an unordered pair of resources (15); the engine's ordered pair is the same trade twice.
// legalMask() asks the rules' own predicates (bankWhy, postSpots, ...), and tests/hn-actions-test.mjs checks the mask
// against act() on every index, so the two cannot drift apart unnoticed.
import { VERTS, EDGES, HEXES } from "./factor-board.js";
import {
  COSTS, MAX_OFFERS, bankWhy, bankOf, factorySpots, has, piecesLeft, playable, postSpots, rates, roadSpots, toMove, victims,
} from "./factor-rules.js";

export const OFFER_CAP = 2;
const NV = VERTS.length, NE = EDGES.length, NH = HEXES.length, R = 5;
const sum = a => a.reduce((t, x) => t + x, 0);

/** Resource count vectors holding 1..cap cards. */
function vectors(cap) {
  const out = [];
  const walk = (k, left, v) => {
    if (k === R) { if (left < cap) out.push(v.slice()); return; }
    for (let n = 0; n <= left; n++) { v[k] = n; walk(k + 1, left - n, v); }
    v[k] = 0;
  };
  walk(0, cap, [0, 0, 0, 0, 0]);
  return out;
}
/** Every offer (give, take) with disjoint kinds and 1..cap cards a side. */
export function offerTable(cap = OFFER_CAP) {
  const vs = vectors(cap), out = [];
  for (const give of vs) for (const get of vs) if (!give.some((n, i) => n > 0 && get[i] > 0)) out.push({ give, get });
  return out;
}
const OFFERS = offerTable();
const PAIRS = [];                                   // windfall's two resources, unordered
for (let a = 0; a < R; a++) for (let b = a; b < R; b++) PAIRS.push([a, b]);
const BANKS = [];                                   // [give kind, take kind]
for (let i = 0; i < R; i++) for (let j = 0; j < R; j++) if (i !== j) BANKS.push([i, j]);

export const KINDS = [
  ["roll", 1], ["road", NE], ["post", NV], ["factory", NV], ["buy", 1],
  ["privateer", 1], ["causeway", 1], ["windfall", PAIRS.length], ["corner", R], ["skip", 1],
  ["blockade", NH], ["steal", 3], ["discard", R], ["bank", BANKS.length], ["end", 1],
  ["offer", OFFERS.length], ["answer", 2], ["pick", 4],
];
export const BASE = {};
export let N = 0;
for (const [k, n] of KINDS) { BASE[k] = N; N += n; }
export const BREAKDOWN = Object.fromEntries(KINDS);
const KIND_AT = new Uint8Array(N);
KINDS.forEach(([, n], k) => { for (let i = 0; i < n; i++) KIND_AT[BASE[KINDS[k][0]] + i] = k; });

const ANSWER_NO = BASE.answer, ANSWER_YES = BASE.answer + 1;
const PICK_NONE = BASE.pick + 3;                    // pick 0..2 is the answerer 1..3 seats on; 3 turns every answer down

const rel = (seat, other, seats) => (other - seat + seats) % seats;

/** Legal actions of `seat` now as a Uint8Array(N); all zero when it isn't that seat's decision. */
export function legalMask(s, seat) {
  const m = new Uint8Array(N);
  if (s.step === "over" || toMove(s) !== seat) return m;
  const hand = s.hand[seat], on = (k, i = 0) => { m[BASE[k] + i] = 1; };
  switch (s.step) {
    case "setup":
      if (s.part === "post") postSpots(s, seat, { setup: true }).forEach(v => on("post", v));
      else roadSpots(s, seat, s.last).forEach(e => on("road", e));
      break;
    case "roll":
      on("roll");
      if (canPlay(s, seat, "privateer")) on("privateer");
      break;
    case "discard": {
      const left = s.owe[seat] - sum(s.dp?.[seat] || [0]);
      for (let r = 0; r < R; r++) if (left > 0 && hand[r] - (s.dp?.[seat]?.[r] || 0) > 0) on("discard", r);
      break;
    }
    case "blockade":
      for (let h = 0; h < NH; h++) if (h !== s.robber) on("blockade", h);
      break;
    case "steal":
      for (const v of victims(s, s.robber, seat)) on("steal", rel(seat, v, s.seats) - 1);
      break;
    case "causeway":
      on("skip");
      if (piecesLeft(s, seat).road >= 1) roadSpots(s, seat).forEach(e => on("road", e));
      break;
    case "offer": {
      on("answer", 0);
      const o = s.offer;
      if (!o.ag && !o.aw && has(hand, o.get)) m[ANSWER_YES] = 1;
      break;
    }
    case "pick":
      m[PICK_NONE] = 1;
      s.offer.resp.forEach((r, i) => { if (r === 1 && i !== seat) m[BASE.pick + rel(seat, i, s.seats) - 1] = 1; });
      break;
    case "main": {
      const left = piecesLeft(s, seat);
      on("end");
      if (left.road >= 1 && has(hand, COSTS.road)) roadSpots(s, seat).forEach(e => on("road", e));
      if (left.post >= 1 && has(hand, COSTS.post)) postSpots(s, seat).forEach(v => on("post", v));
      if (left.factory >= 1 && has(hand, COSTS.factory)) factorySpots(s, seat).forEach(v => on("factory", v));
      if (s.deck.length && has(hand, COSTS.dev)) on("buy");
      if (canPlay(s, seat, "privateer")) on("privateer");
      if (canPlay(s, seat, "causeway") && left.road >= 1 && roadSpots(s, seat).length) on("causeway");
      if (canPlay(s, seat, "corner")) for (let r = 0; r < R; r++) on("corner", r);
      if (canPlay(s, seat, "windfall")) {
        PAIRS.forEach(([a, b], i) => { const t = [0, 0, 0, 0, 0]; t[a]++; t[b]++; if (t.every((n, r) => n <= bankOf(s, r))) on("windfall", i); });
      }
      const rt = rates(s, seat);
      BANKS.forEach(([i, j], k) => {
        const give = [0, 0, 0, 0, 0], get = [0, 0, 0, 0, 0];
        give[i] = rt[i]; get[j] = 1;
        if (!bankWhy(s, seat, give, get)) on("bank", k);
      });
      if (s.offers < MAX_OFFERS) OFFERS.forEach(({ give }, k) => { if (has(hand, give)) on("offer", k); });
      break;
    }
  }
  return m;
}
const canPlay = (s, seat, card) => !s.playedDev && playable(s, seat).includes(card);

/** The indices set in a mask. */
export const legalList = m => { const out = []; for (let i = 0; i < m.length; i++) if (m[i]) out.push(i); return out; };

/** The move object for act(). A DISCARD index gives {t:"discard-part"}: use apply(), which collects the cards. */
export function moveOf(s, seat, index) {
  const k = KINDS[KIND_AT[index]][0], i = index - BASE[k], z = () => [0, 0, 0, 0, 0];
  switch (k) {
    case "roll": return { t: "roll" };
    case "road": return { t: "build", what: "road", at: i };
    case "post": return { t: "build", what: "post", at: i };
    case "factory": return { t: "build", what: "factory", at: i };
    case "buy": return { t: "buy" };
    case "privateer": return { t: "play", card: "privateer" };
    case "causeway": return { t: "play", card: "causeway" };
    case "windfall": return { t: "play", card: "windfall", res: PAIRS[i].slice() };
    case "corner": return { t: "play", card: "corner", res: i };
    case "skip": return { t: "skip" };
    case "blockade": return { t: "blockade", hex: i };
    case "steal": return { t: "steal", from: (seat + i + 1) % s.seats };
    case "discard": return { t: "discard-part", res: i };
    case "bank": {
      const [a, b] = BANKS[i], give = z(), get = z();
      give[a] = rates(s, seat)[a]; get[b] = 1;
      return { t: "bank", give, get };
    }
    case "end": return { t: "end" };
    case "offer": return { t: "offer", give: OFFERS[i].give.slice(), get: OFFERS[i].get.slice(), ag: 0, aw: 0 };
    case "answer": return i ? { t: "answer", yes: true } : { t: "answer" };
    case "pick": return { t: "pick", with: i === 3 ? -1 : (seat + i + 1) % s.seats };
  }
}

/** Plays an index: act()'s result (the state, or why not). A discard card is held in s.dp until the whole discard is made. */
export function apply(s, seat, index, ctx, act) {
  const mv = moveOf(s, seat, index);
  if (mv.t !== "discard-part") return act(s, seat, mv, ctx);
  if (s.step !== "discard" || toMove(s) !== seat) return "Not your discard";
  const dp = ((s.dp ||= {})[seat] ||= [0, 0, 0, 0, 0]);
  if (sum(dp) >= s.owe[seat] || dp[mv.res] >= s.hand[seat][mv.res]) return "You don't hold that card to give up";
  dp[mv.res]++;
  if (sum(dp) < s.owe[seat]) return s;
  delete s.dp[seat];
  return act(s, seat, { t: "discard", n: dp }, ctx);
}

/** A readable name for an index, for debugging. */
export function describe(index) {
  const k = KINDS[KIND_AT[index]][0], i = index - BASE[k], RESN = ["timber", "clay", "wool", "grain", "iron"];
  const words = v => v.map((n, r) => (n ? `${n} ${RESN[r]}` : "")).filter(Boolean).join("+");
  switch (k) {
    case "road": case "post": case "factory": return `${k} at ${k === "road" ? "edge" : "corner"} ${i}`;
    case "windfall": return `windfall ${PAIRS[i].map(r => RESN[r]).join("+")}`;
    case "corner": return `corner ${RESN[i]}`;
    case "blockade": return `blockade to hex ${i}`;
    case "steal": return `steal from seat +${i + 1}`;
    case "discard": return `discard one ${RESN[i]}`;
    case "bank": return `bank ${RESN[BANKS[i][0]]} for ${RESN[BANKS[i][1]]}`;
    case "offer": return `offer ${words(OFFERS[i].give)} for ${words(OFFERS[i].get)}`;
    case "answer": return i ? "answer yes" : "answer no";
    case "pick": return i === 3 ? "pick nobody" : `pick answer of seat +${i + 1}`;
    default: return k;
  }
}

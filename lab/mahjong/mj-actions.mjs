// Mahjong's fixed action space for a learned policy: every decision the engine asks a seat for as one index, so a net can
// put a logit on each and a mask can say which are legal now. Hong Kong rules (hong-engine.js): no riichi, no declared
// ready hand; the decisions are discard, win, the flowers win, kongs, and the answers to a discard (win / kong / pung /
// chow / pass) or to an added kong (win / pass).
//
// Choices, and why:
//  - Discard is per tile kind (34): flowers never sit in a hand, so 34 covers every discard.
//  - WIN is one index in all three places it can come (own draw, a discard, a robbed kong): the phase tells them apart.
//  - A kong in your own turn is per tile (34); concealed vs added is not a choice, since four in hand and a pung of the same
//    kind on the table cannot both be (that is 7 of 4 copies), so moveOf derives `how` from the hand.
//  - Claims on a discard have no tile to choose: the tile IS the discard. So exposed kong and pung are one index each, and a
//    chow is the discard's place in the run (CHOW 0 = it is the lowest tile, 1 = middle, 2 = highest) instead of 21 absolute
//    starts: three actions that mean the same in every suit.
//  - PASS answers a discard or an added kong. "Decline the flowers win" is just discarding.
//  - Only the seat that waitingOn() lists first has a decision (seats answer a discard in turn order, and a seat with only
//    PASS is passed by the engine itself), so the mask of anyone else is empty.
// legalMask() maps the engine's own legal() list, and mj-actions-test.mjs checks the mask against act() on every index.
import { legal, waitingOn, counts } from "./hong-engine.js";

export const KINDS = [["discard", 34], ["win", 1], ["flowers", 1], ["kong", 34], ["kongx", 1], ["pung", 1], ["chow", 3], ["pass", 1]];
export const BASE = {};
export let N = 0;
for (const [k, n] of KINDS) { BASE[k] = N; N += n; }
export const BREAKDOWN = Object.fromEntries(KINDS);
const KIND_AT = new Uint8Array(N);
KINDS.forEach(([, n], k) => { for (let i = 0; i < n; i++) KIND_AT[BASE[KINDS[k][0]] + i] = k; });

/** The action index of one of the engine's legal() entries; s is the state it was legal in. */
function indexOf(s, a) {
  switch (a.t) {
    case "discard": return BASE.discard + a.k;
    case "win": return BASE.win;
    case "flowers": return BASE.flowers;
    case "kong": return a.how === "exposed" ? BASE.kongx : BASE.kong + a.k;
    case "pung": return BASE.pung;
    case "chow": return BASE.chow + (s.last.k - a.k);
    case "pass": return BASE.pass;
  }
  throw new Error(`unknown action ${JSON.stringify(a)}`);
}

/** The seat to decide now (the first still to answer), -1 when the hand is over. */
export const toMove = s => (s.phase === "over" ? -1 : waitingOn(s)[0] ?? -1);

/** Legal actions of `seat` now as a Uint8Array(N); all zero when it isn't that seat's decision. */
export function legalMask(s, seat) {
  const m = new Uint8Array(N);
  if (toMove(s) !== seat) return m;
  for (const a of legal(s, seat)) m[indexOf(s, a)] = 1;
  return m;
}

/** The indices set in a mask. */
export const legalList = m => { const out = []; for (let i = 0; i < m.length; i++) if (m[i]) out.push(i); return out; };

/** The engine action for an index in state `s` (it may be illegal there: act() decides). */
export function moveOf(s, seat, index) {
  const k = KINDS[KIND_AT[index]][0], i = index - BASE[k];
  switch (k) {
    case "discard": return { t: "discard", k: i };
    case "win": return { t: "win" };
    case "flowers": return { t: "flowers" };
    case "kong": return { t: "kong", k: i, how: counts(s.seats[seat].hand)[i] >= 4 ? "concealed" : "added" };
    case "kongx": return { t: "kong", k: s.last?.k, how: "exposed" };
    case "pung": return { t: "pung", k: s.last?.k };
    case "chow": return { t: "chow", k: (s.last?.k ?? 0) - i };
    case "pass": return { t: "pass" };
  }
}

const TILE = k => (k < 27 ? `${(k % 9) + 1}${"mps"[Math.floor(k / 9)]}` : k < 31 ? "ESWN"[k - 27] : ["Rd", "Gd", "Wd"][k - 31]);
/** A readable name for an index, for debugging. */
export function describe(index) {
  const k = KINDS[KIND_AT[index]][0], i = index - BASE[k];
  switch (k) {
    case "discard": return `discard ${TILE(i)}`;
    case "kong": return `kong ${TILE(i)} (own turn)`;
    case "kongx": return "kong the discard";
    case "chow": return `chow with the discard as the ${["lowest", "middle", "highest"][i]}`;
    default: return k;
  }
}

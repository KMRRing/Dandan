// Checks mj-actions.mjs against the engine: random legal play must never be refused by act(), the mask must agree with
// act() on EVERY index (not just the ones it calls legal), and every kind must come up. Odd games favour claims, kongs and
// wins so the rarer kinds are reached by plain random play.
// usage: node lab/mahjong/mj-actions-test.mjs [quick]     (quick: 16 hands, a few seconds; full: 400 hands)
import { deal, act, DEFAULTS } from "./hong-engine.js";
import { N, BREAKDOWN, KINDS, BASE, legalMask, legalList, moveOf, describe, toMove } from "./mj-actions.mjs";
import { D, features } from "./mj-features.mjs";

const quick = process.argv[2] === "quick", GAMES = quick ? 16 : 400, SWEEP_EVERY = quick ? 8 : 3;
const fail = msg => { console.error("FAIL:", msg); process.exit(1); };
const clone = v => structuredClone(v);
let r = 12345;
const rand = () => ((r = (r * 1103515245 + 12345) >>> 0) / 4294967296);

const used = new Uint32Array(N);
let ended = 0, wins = 0, refused = 0, plies = 0, sweeps = 0, mismatches = 0, singles = 0, decisions = 0;
const x = new Float32Array(D), t0 = Date.now();
for (let g = 0; g < GAMES; g++) {
  const s = deal({ seed: 5000 + g, dealer: g % 4, opts: { ...DEFAULTS, minFan: g % 3 === 0 ? 0 : 3 } });
  let n = 0;
  while (s.phase !== "over" && n < 2000) {
    const seat = toMove(s);
    if (seat < 0) fail(`game ${g} ply ${n}: nobody to move in phase ${s.phase}`);
    const mask = legalMask(s, seat), legal = legalList(mask);
    if (!legal.length) fail(`game ${g} ply ${n}: phase ${s.phase}, seat ${seat} has no legal action`);
    for (let o = 0; o < 4; o++) if (o !== seat && legalMask(s, o).some(Boolean)) fail(`game ${g} ply ${n}: seat ${o} has a mask out of turn`);
    if (features(s, seat, x) !== D) fail("feature count changed with the state");
    if (n % SWEEP_EVERY === 0) {
      sweeps++;
      for (let i = 0; i < N; i++) {
        let ok = true;
        try { act(clone(s), seat, moveOf(s, seat, i)); } catch { ok = false; }
        if (ok !== !!mask[i]) { mismatches++; console.error(`mask/act disagree: game ${g} ply ${n} ${s.phase} ${describe(i)}: mask ${mask[i]}, act ${ok ? "ok" : "refused"}`); }
      }
    }
    decisions++; if (legal.length === 1) singles++;
    const rare = g % 2 && legal.filter(i => i !== BASE.pass && !(i >= BASE.discard && i < BASE.discard + 34));
    const i = rare?.length && rand() < 0.6 ? rare[Math.floor(rand() * rare.length)] : legal[Math.floor(rand() * legal.length)];
    used[i]++;
    try { act(s, seat, moveOf(s, seat, i)); } catch (e) { refused++; console.error(`REFUSED game ${g} ply ${n}: ${describe(i)}: ${e.message}`); break; }
    n++;
  }
  plies += n;
  if (s.phase === "over") { ended++; if (s.result.kind === "win") wins++; }
}
// seven flowers is too rare for random play: set one up by hand
{
  const s = deal({ seed: 9, dealer: 0, opts: DEFAULTS });
  s.seats[0].flowers = [34, 35, 36, 37, 38, 39, 40];
  const mask = legalMask(s, 0);
  if (!mask[BASE.flowers]) fail("seven flowers did not offer the flowers win");
  act(s, 0, moveOf(s, 0, BASE.flowers)); used[BASE.flowers]++;
  if (s.result?.how !== "flowers") fail("the flowers win did not end the hand");
}
{
  const s = deal({ seed: 9, dealer: 0, opts: { ...DEFAULTS, minFan: 0 } });
  s.seats[0].hand = [0, 1, 2, 3, 4, 5, 9, 10, 11, 18, 19, 20, 27, 27]; s.drawn = 27;   // four chows... and the East pair
  if (!legalMask(s, 0)[BASE.win]) fail("a complete hand did not offer the win");
  act(s, 0, moveOf(s, 0, BASE.win)); used[BASE.win]++;
  if (s.result?.kind !== "win") fail("the win did not end the hand");
}
const unused = KINDS.filter(([k, c]) => { let u = 0; for (let i = 0; i < c; i++) u += used[BASE[k] + i]; return u === 0; }).map(([k]) => k);
console.log(`N=${N} D=${D}`, JSON.stringify(BREAKDOWN));
console.log(`${GAMES} hands: ${ended} ended (${wins} won), ${refused} refusals; ${plies} plies (${(plies / GAMES).toFixed(0)}/hand), ${singles}/${decisions} forced; ${sweeps} full-index sweeps, ${mismatches} mask/act mismatches; kinds never played: ${unused.join(",") || "none"}; ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (refused || mismatches || ended !== GAMES) process.exit(1);

// Checks hn-actions.mjs against the rules: random legal play must never be refused by act(), the mask must agree with act()
// on EVERY index (not just the ones it calls legal), offers must count 20 / 230 / 1,170, and every kind must come up.
// usage: node lab/hanse/hn-actions-test.mjs [quick]     (quick: 20 games, a few seconds; full: 200 games)
import { rules } from "./factor-rules.js";
import { seeded, mix } from "./seats.js";
import { N, BREAKDOWN, KINDS, BASE, legalMask, legalList, apply, describe, offerTable } from "./hn-actions.mjs";

const quick = process.argv[2] === "quick", GAMES = quick ? 20 : 200, PLY_CAP = 4000, SWEEP_EVERY = quick ? 250 : 40;
const fail = msg => { console.error("FAIL:", msg); process.exit(1); };
const clone = v => JSON.parse(JSON.stringify(v));

for (const [cap, want] of [[1, 20], [2, 230], [3, 1170]]) if (offerTable(cap).length !== want) fail(`offers at cap ${cap}: ${offerTable(cap).length}, want ${want}`);

let ended = 0, capped = 0, refused = 0, plies = 0, sweeps = 0, mismatches = 0;
const used = new Uint32Array(N), kindOf = i => KINDS.findIndex(([k, n]) => i >= BASE[k] && i < BASE[k] + n);
const t0 = Date.now();
for (let g = 0; g < GAMES; g++) {
  const seed = 1000 + g, pick = seeded(mix(seed, 77));
  let s = rules.deal({ seats: 4, options: {}, rng: seeded(seed) }), n = 0;
  while (!rules.over(s) && n < PLY_CAP) {
    const seat = rules.toMove(s), mask = legalMask(s, seat), legal = legalList(mask);
    if (!legal.length) fail(`game ${seed} ply ${n}: step ${s.step}, seat ${seat} has no legal action`);
    if (n % SWEEP_EVERY === 0) {                  // every index, legal or not, against act() on a copy
      sweeps++;
      for (let i = 0; i < N; i++) {
        const r = apply(clone(s), seat, i, { rng: seeded(1), now: 0 }, rules.act);
        if ((typeof r !== "string" && !!r) !== !!mask[i]) { mismatches++; console.error(`mask/act disagree: game ${seed} ply ${n} step ${s.step} ${describe(i)}: mask ${mask[i]}, act ${typeof r === "string" ? r : "ok"}`); }
      }
    }
    const i = legal[Math.floor(pick() * legal.length)];
    used[i]++;
    const r = apply(s, seat, i, { rng: seeded(s.step === "roll" ? mix(seed, 1e6 + s.turnNo) : mix(seed, 2e6 + n)), now: 0 }, rules.act);
    if (typeof r === "string" || !r) { refused++; console.error(`REFUSED game ${seed} ply ${n}: ${describe(i)}: ${r}`); break; }
    s = r; n++;
  }
  plies += n;
  if (rules.over(s)) ended++; else capped++;
}
const unused = KINDS.filter(([k, c]) => { let u = 0; for (let i = 0; i < c; i++) u += used[BASE[k] + i]; return u === 0; }).map(([k]) => k);
console.log(`N=${N}`, JSON.stringify(BREAKDOWN));
console.log(`offers by cap: ${[1, 2, 3].map(c => `${c}:${offerTable(c).length}`).join(" ")}`);
console.log(`${GAMES} games: ${ended} ended, ${capped} capped at ${PLY_CAP} plies; ${refused} refusals; ${plies} plies (${(plies / GAMES).toFixed(0)}/game); ${sweeps} full-index sweeps, ${mismatches} mask/act mismatches; kinds never played: ${unused.join(",") || "none"}; ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (refused || mismatches) process.exit(1);

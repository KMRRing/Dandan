// The live game's opponent and coach, with an Elo (Korbi, 7 Dec 2026: "put monte zero into the app as one of the coaches; allow
// the user to select what engine to play against and then have a slider to select the elo, and an auto button where the elo is
// automatically determined"). Pure: dandan.js draws the menu, dandan-worker.js plays the slips, tests/elo.mjs checks.
//
// Elo here is the lab's own ladder, anchored at tempo Medium = 1200 (Elo is only ever a difference: 400 × log10(p / (1 − p))).
// Every step is a measured match from dandan-engines.js's `expect` lines; "est." marks a step that was never played directly.
// A strong human sits near 1530: Korbi wins about 20% against g12r-C (23 Nov 2026), 241 below it.
//
// Below an engine's full strength it slips: at each of its decisions, with chance `slip`, it plays a legal move at random
// instead of searching. SLIP is what a slip costs, measured with tempo Medium against itself (lab/slip-calib.mjs, 7 Dec 2026,
// 400 deals played both ways a row); the same slip is taken to cost a searching engine as much, which is unmeasured.

const elo = p => 400 * Math.log10(p / (1 - p));
const step = (base, p) => Math.round(base + elo(p));

const TEMPO = 1200;
const HARD_OLD = step(TEMPO, 0.87);        // Hard beats Medium about 87%
const V14 = step(HARD_OLD, 0.537);         // 53.7% against the old judge, 1,200 games at Quick
const S4D = step(V14, 0.576);              // 57.6% against v14 at Deep
const S5 = step(S4D, 0.543);               // its Deep gate against S4 d: 54.3%
const BENCH = step(S5, 0.491);             // 49.1% against the live Hard (S5)
const G9X = step(BENCH, 0.617);            // 61.7% against the benchmark at Deep
const G12R = step(G9X, 0.575);             // est.: three warm generations at 2 to 3 points each over g9x
const ZL23 = step(G12R, 0.535);            // 53.5% against g12r-C over 951 deep games

/** The engines the live game offers, strongest first: id (dandan-engines.js), name, and full-strength Elo. */
export const OPPONENTS = [
  { id: "zero-wide", name: "Monte Zero", elo: ZL23, note: "level with zl23 against g12r-C" },
  { id: "zero-zl23", name: "Zero zl23", elo: ZL23 },
  { id: "zero-g12r", name: "Zero g12r", elo: G12R, note: "est." },
  { id: "zero-g9x", name: "Zero g9x", elo: G9X },
  { id: "hard-s5-knet", name: "Hard S5", elo: S5 },
  { id: "hard-s4d", name: "Hard S4d", elo: S4D },
  { id: "hard-v14", name: "Hard v14", elo: V14 },
  { id: "hard-today", name: "Hard old", elo: HARD_OLD },
];
export const DEFAULT_OPPONENT = "zero-wide";
/** The coaches the live game offers: Off, or an engine whose pick is ringed on the table at each of your decisions. */
export const COACHES = [["off", "Off"], ["zero-wide", "Monte Zero"], ["hard-s5-knet", "Hard S5"], ["medium-tempo", "Tempo"]];
export const ELO_MIN = 600;
export const opponentOf = id => OPPONENTS.find(o => o.id === id) || OPPONENTS.find(o => o.id === DEFAULT_OPPONENT);

/** Elo lost against slip (lab/slip-calib.mjs): [slip, Elo below full]. */
// 0.02: 40.5% ± 1.4; 0.05: 32.1%; 0.1: 22.1%; 0.2: 10.8%; 0.35: 3.5%; 0.5: 0.8% ± 0.3. Past 0.5 the slipping side all but
// never wins (0.75: 0.1%), so its Elo can't be read: half the moves at random is the floor.
export const SLIP = [[0, 0], [0.02, 67], [0.05, 130], [0.1, 219], [0.2, 368], [0.35, 576], [0.5, 849]];

/** The slip that brings an engine of `full` Elo down to `target` (0 at or above full; at most the table's last, the floor). */
export function slipFor(target, full) {
  const drop = full - target;
  if (drop <= 0) return 0;
  for (let i = 1; i < SLIP.length; i++) {
    const [s0, d0] = SLIP[i - 1], [s1, d1] = SLIP[i];
    if (drop <= d1) return s0 + (s1 - s0) * (drop - d0) / (d1 - d0);
  }
  return SLIP[SLIP.length - 1][0];
}
/** The lowest Elo an engine is played at: the table's last slip. */
export const floorOf = full => Math.max(ELO_MIN, full - SLIP[SLIP.length - 1][1]);

/** The chance the player beats an opponent of Elo `them`. */
export const expected = (me, them) => 1 / (1 + 10 ** ((them - me) / 400));
/**
 * The player's rating after a game (score 1 a win, 0.5 a draw, 0 a loss) against an opponent set at `them`. K is 40 for the
 * first ten games, so a new player's rating finds its level quickly, and 20 after.
 */
export function rated(r, them, score) {
  const k = r.games < 10 ? 40 : 20;
  return { elo: Math.round(r.elo + k * (score - expected(r.elo, them))), games: r.games + 1 };
}
export const START = { elo: 1400, games: 0 };
/** Auto: the opponent set level with the player's rating (an even game), within what the engine can play. */
export const autoElo = (r, full) => Math.round(Math.min(full, Math.max(floorOf(full), r.elo)));

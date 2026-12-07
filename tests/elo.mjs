// The live game's opponent, Elo and coach (dandan-elo.js, Korbi 7 Dec 2026): every engine offered is one the worker can seat,
// the default is the live engine, the slip grows as the Elo falls, the rating moves the right way, and Auto stays in range.
import { ENGINES, LIVE_ENGINE } from "../dandan-engines.js";
import { OPPONENTS, COACHES, DEFAULT_OPPONENT, SLIP, slipFor, floorOf, rated, START, autoElo, expected, opponentOf } from "../dandan-elo.js";
let bad = 0;
const check = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) bad++; };
const seatable = id => ENGINES.some(e => e.id === id && e.available && (e.kind === "hard" || e.kind === "zero"));
check(OPPONENTS.every(o => seatable(o.id)), "every opponent offered is an available look-ahead engine");
check(DEFAULT_OPPONENT === LIVE_ENGINE, "the default opponent is the live engine (the worker plays it with no engine named)");
check(COACHES.every(([id]) => id === "off" || ENGINES.some(e => e.id === id && e.available)) && COACHES.some(([id]) => id === LIVE_ENGINE), "every coach can be asked, Monte Zero among them");
check(OPPONENTS.every((o, i) => i === 0 || o.elo <= OPPONENTS[i - 1].elo), "opponents strongest first");
check(SLIP.every(([s, d], i) => i === 0 || (s > SLIP[i - 1][0] && d > SLIP[i - 1][1])), "the slip table rises");
const full = OPPONENTS[0].elo;
check(slipFor(full, full) === 0 && slipFor(full + 50, full) === 0 && slipFor(floorOf(full), full) === SLIP.at(-1)[0] && slipFor(0, full) === SLIP.at(-1)[0], "no slip at full strength, the table's last at the floor and below");
check(slipFor(full - 100, full) < slipFor(full - 300, full), "lower Elo, more slips");
check(opponentOf("gone").id === DEFAULT_OPPONENT, "an engine that is gone falls back to the live one");
const r = rated(START, START.elo, 1);
check(r.elo > START.elo && r.games === 1 && rated(START, START.elo, 0).elo < START.elo && rated(START, START.elo, 0.5).elo === START.elo, "a win raises the rating, a loss lowers it, an even draw leaves it");
check(Math.abs(expected(1500, 1500) - 0.5) < 1e-9, "level ratings: an even game");
check(autoElo({ elo: 5000, games: 9 }, full) === full && autoElo({ elo: 0, games: 9 }, full) === floorOf(full), "Auto stays between the floor and full strength");
if (bad) { console.log(`elo: ${bad} failed`); process.exit(1); }
console.log("elo: the live game's opponents, Elo slips, rating and Auto");

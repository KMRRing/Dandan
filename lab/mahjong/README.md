# Mahjong (lab)

Korbi, 7 Dec 2026 10:27 local: Mahjong is the lab's fourth project (with chess, Liar's Dice and Hold'em); medium term each
gets a quarter of the fleet. The game is Codex's Hong Kong mahjong: `hong-engine.js` (rules) and `hong-bot.js` (the
hand-built players: routes, chance, danger) are copied unchanged from KMRRing/Crates at afdf771. Nothing goes back into
Codex without Korbi. A learned bot sees only what its seat sees and learns by self-play, no human game logs.

- `mj-bench.mjs`: duplicate deals, a candidate in one seat against the baseline in three, edge = its payment minus the
  baseline's in the same seat on the same wall. First use: the hand-built bot's own knobs, to set the bar a learned bot
  must clear.

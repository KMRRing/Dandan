# Hanse (Codex's Catan-style trading game) in the lab

Korbi, 7 Dec 2026 12:56–13:09 local: an engine for Hanse, classic four-player play with trading, "let's get cracking". His
bar for trading: the bots understand bluffing and play for their own incentives, so they can't be talked into a bad trade.

`factor-rules.js`, `factor-board.js`, `factor-bot.js` and `seats.js` are copied unchanged from Crates (6fcde01; Codex calls
the game Hanse, its files factor). The lab never edits them: a rules change is made in Crates and copied again.

- `hn-bench.mjs`: phase 0's bench, duplicate deals (the board, the card deck and each turn's dice the same for every seating).
- `hn-b0-noise2`, `hn-b0-medium2`, `hn-b0-easy2`: the first reads (7 Dec 2026).

# Hanse league, v1 design (Fable's 7 Dec 2026 13:40Z recipe; numbers from the 8 Dec smoke test, 2 cores, Node 22 / CPU torch)

Pieces: `hn-rollout.mjs` (fleet job, `node lab/hn-rollout.mjs <shard> <shards> <out> <games> <seed> main=.. opp=..`),
`hn_ppo.py` (GitHub job, CPU), nets as JSON in `lab/hanse/nets/` (`hn-net.mjs` loads them). Own information only, return = own
win, one shared net for every seat.

## Measured
- Net-only self-play (all four seats the same net, all recorded): ~3,800 decisions/s/core, ~1,900 decisions (= recorded rows)
  and ~2,300 plies a game with a young net (games shorten as it learns), ~0.55 s a game, ~1.2 MB a game of JSONL (~620 bytes
  a row; the board's hexes and ports are stored once a game-seat, not per row).
- Against `bot:hard` the bot is the cost: ~14 s a game (a bot move deep-copies the state and plans, ~25 ms a ply). The
  gate is ~25x dearer than self-play.
- PPO: ~30-50 s per 100k decisions per epoch on 2 cores (torch, 763-256-256-489), so ~2 min per 100k rows at 3 epochs.
  Training, not rollouts, is the bottleneck: 100k rows is 52 games = 30 core-seconds of rollout.

## Schedule (per iteration; one iteration ~ 400k rows, ~210 games, ~250 MB of rollouts, ~8 min PPO)
1. Main: 16 shards x 14 games. `main=<current main> opp=main,main,<past>,<exploiter>,...`: the list is walked in turn
   over the three other seats, so ~half the opposing seats are main itself (those seats are recorded too, self-play), the rest
   a frozen past main (every 5th iteration kept, last 5) and the current exploiters (a quarter each). Seat 0..3 rotates.
2. Exploiter (each of 2, running in parallel): 16 shards x 14 games, `main=<exploiter> opp=<current main>,<past main>,...`,
   no `main` entries, so only the exploiter is recorded and it never plays itself; main's weights are never touched by it.
   It warm-starts from the current main on creation and is reset to that every ~10 iterations, so it keeps finding holes
   in the newest main instead of settling in one old one. Its own PPO job runs next to main's.
3. PPO on GitHub: main's job trains on step 1 rollouts from the main net that played them (ratios start at 1); the exploiters'
   jobs on theirs. Output `lab/hanse/nets/m<iter>.json` / `x<k>-<iter>.json`. Rollouts must come from the net the job warm-starts
   from; mixing generations gives off-policy ratios and the KL stop will trip.
4. Gate every ~5 iterations, not each: `main=<net> opp=bot:hard greedy=1 record=0`, 8 shards x 25 games (~1 h of core
   time per shard; 4 hours total is too slow for every iteration), 200 games; read win rate against 25% (4 seats). Add exploiters'
   win rate against current main as the league's own measure. Duplicate-deal benching (`hn-bench.mjs`) needs the net as a
   candidate there first; not built.

## Not in v1
Opponent-pool sampling weights are the fixed mix above (no PFSP); `random` as main only for the first iteration (its recorded
log-probs are uniform, so the first PPO is mostly imitation of whatever wins); seat count other than 4 runs but the
net has no input for it. Python reads all rows into memory (~1 KB a row: 400k rows is ~0.5 GB); beyond ~1M rows it needs to stream.

// Liar's Dice exact-cut floor for the fleet (lab/liars/ld-cut-continual.mjs), one starter a shard:
// node lab/ld-floor.mjs <shard> <shards> <out> <a> <b> [passes=50 inner=100 depth=2 …]
const [shard, , out, a, b, ...rest] = process.argv.slice(2);
process.argv = [process.argv[0], "ld-cut-continual.mjs", a, b, ...rest, `starter=${shard}`, `out=${out}`];
await import("./liars/ld-cut-continual.mjs");

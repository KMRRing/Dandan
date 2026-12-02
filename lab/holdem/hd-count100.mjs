// Hold'em at 100 big blinds: acting nodes in one street's tree for raise grids that stay the same or taper with the
// raise count (Exec 2 Dec: 16 every raise is about 10^8 a street; 16, 8, 4, then 2 is about 3,800). Counts only, builds nothing.
import { grid } from "./hd-river.mjs";
const BB = 100;
// count one street's acting nodes; pointsAt(k) is the grid count for the k-th raise of the street (k = 0 first)
function count(behind, pointsAt) {
  let acting = 0;
  const go = (bets, bet, raise, acted, p, k) => {
    acting++; if (acting > 5e8) throw new Error("over 5e8");
    const o = 1 - p, toCall = bet - bets[p];
    if (!(toCall > 0 || acted[o])) { const a = acted.slice(); a[p] = true; go(bets.map((x, i) => (i === p ? Math.min(bet, behind) : x)), bet, raise, a, o, k); }
    if (behind > bet && bets[o] < behind) for (const to of grid(Math.min(behind, bet + raise), behind, pointsAt(k))) {
      const b = bets.slice(); b[p] = to; const a = [false, false]; a[p] = true; go(b, to, Math.max(raise, to - bet), a, o, k + 1);
    }
  };
  go([0, 0], 0, BB, [false, false], 0, 0); return acting;
}
const plans = { "16 every raise": () => 16, "8 every raise": () => 8, "16, then 4, then 2": k => (k === 0 ? 16 : k === 1 ? 4 : 2), "16, then 8, then 4, then 2": k => [16, 8, 4][k] ?? 2, "8, then 4, then 2": k => [8, 4][k] ?? 2 };
for (const [name, behind] of [["flop", 9700], ["turn", 9400], ["river", 8800]])
  for (const [plan, f] of Object.entries(plans)) { try { console.log(`${name} (${behind} behind), ${plan}: ${count(behind, f).toLocaleString()} acting nodes`); } catch (e) { console.log(`${name}, ${plan}: ${e.message}`); } }

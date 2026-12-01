// How big heads-up no-limit is on holdem-rules.js terms (no raise cap, whole-chip sizes) with a raise-to grid of n log-spaced
// points from the least raise to all in: public betting nodes a street, times the 12-card deck's boards (Exec, 1 Dec).
// Betting sequences in heads-up no-limit on holdem-rules' terms, one street, for a raise-to grid of n log-spaced points.
const BB = 100;
function grid(minTo, maxTo, n) {
  if (minTo >= maxTo) return [maxTo];
  const out = new Set();
  for (let k = 0; k < n; k++) out.add(Math.round(minTo * (maxTo / minTo) ** (k / (n - 1))));
  return [...out].sort((a, b) => a - b);
}
// count sequences on one street; returns map: pot-at-street-end (both equal) -> number of sequences; plus terminal folds
function street(S, potIn, first, n, pre) {
  // state: bets [a,b] this street, bet, raise, acted, toAct; stacks S - potIn/2 each (equal entering)
  const left = S - potIn / 2, ends = new Map(); let nodes = 0, folds = 0;
  const go = (bets, bet, raise, acted, p) => {
    nodes++;
    const o = 1 - p, toCall = bet - bets[p], maxTo = bets[p] + (left - bets[p]);
    // fold
    if (toCall > 0) folds++;
    // call/check
    const nb = bets.slice(); nb[p] = Math.min(bet, maxTo);
    const na = acted.slice(); na[p] = true;
    if (na[o] && nb[0] === nb[1] || (toCall > 0 && na[o]) || nb[p] === maxTo && toCall > 0) {
      const k = potIn + nb[0] + nb[1]; ends.set(k, (ends.get(k) || 0) + 1);
    } else if (toCall === 0 && !na[o]) go(nb, bet, raise, na, o);
    else { const k = potIn + nb[0] + nb[1]; ends.set(k, (ends.get(k) || 0) + 1); }
    // raise
    if (maxTo > bet && !(bets[o] === left && bet >= left)) {
      for (const to of grid(Math.min(maxTo, bet + raise), maxTo, n)) {
        const b2 = bets.slice(); b2[p] = to; const a2 = [false, false]; a2[p] = true;
        go(b2, to, Math.max(raise, to - bet), a2, o);
      }
    }
  };
  if (pre) go([50, 100], 100, 100, [false, false], first); else go([0, 0], 0, BB, [false, false], first);
  return { nodes, folds, ends };
}
for (const S of [500, 1000]) for (const n of [16, 32, 64]) {
  // preflop: SB (button) first; postflop BB first. Count public betting nodes across all four streets (boards not multiplied).
  let level = new Map([[0, 1]]), total = 0, perStreet = [];
  for (let st = 0; st < 4; st++) {
    const next = new Map(); let nodes = 0;
    for (const [pot, cnt] of level) {
      if (pot >= 2 * S && st > 0) continue;
      const r = street(S, pot, st === 0 ? 0 : 1, n, st === 0);
      nodes += cnt * r.nodes;
      for (const [k, c] of r.ends) if (k < 2 * S) next.set(k, (next.get(k) || 0) + cnt * c);
    }
    perStreet.push(nodes); total += nodes; level = next;
  }
  const boards = [1, 220, 1980, 15840];
  const withBoards = perStreet.reduce((a, x, i) => a + x * boards[i], 0);
  console.log(`stack ${S / BB}bb grid ${n}: betting nodes by street ${perStreet.map(x => x.toExponential(2)).join(", ")}; x boards ${withBoards.toExponential(2)} public nodes, x66 hands ${(withBoards * 66).toExponential(2)} infoset-hands`);
}

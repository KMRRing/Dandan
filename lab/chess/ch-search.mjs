// Chess from zero: the search and one self-play game (Fable 28 Nov 2026 23:05Z). PUCT (AlphaZero's tree search): each
// simulation walks down by Q + c·P·√N/(1+n), expands the leaf with the net's priors and value, and backs the value up,
// turned over at each ply. Training data and targets come only from its own games: per position the visit counts (the
// policy's target) and the game's result (the value's). No book, no outside adjudication: a game ends in mate, stalemate,
// the fifty-move rule, threefold repetition, bare kings, the ply cap (a draw), or a resignation on its own value.
import { Board, uci } from "./ch-board.js";
import { evaluate, features, moveIndex } from "./ch-net.js";
import { seeded } from "../../seats.js";

export const DEFAULTS = { keep: 0, sims: 160, cpuct: 1.5, alpha: 0.3, noise: 0.25, temperatureFor: 30, cap: 300, resign: -0.9, resignAfter: 3, noResign: 0.1, gamma: 1 };

/** A position's key for repetition: placement, side, castling, en passant square. */
export const keyOf = b => { let k = ""; for (let s = 0; s < 120; s++) { if (s & 0x88) { s += 7; continue; } k += String.fromCharCode(48 + b.sq[s]); } return k + b.side + b.castle + b.ep; };

/** Whether the game is over here, from the side to move: null (it goes on), or its score (-1 mated, 0 a draw). */
export function ended(b, moves, history) {
  const k = endKind(b, moves, history);
  return k === null ? null : k === "mate" ? -1 : 0;
}

/** How the game ended here, or null: mate, stalemate, fifty (moves), bare (kings), repetition (third time). */
export function endKind(b, moves, history) {
  if (!moves.length) return b.inCheck() ? "mate" : "stalemate";
  if (b.half >= 100) return "fifty";
  if (b.bare()) return "bare";
  const k = keyOf(b);
  let seen = 0;
  for (const x of history) if (x === k) seen++;
  return seen >= 2 ? "repetition" : null;
}

class Node {
  constructor(prior) { this.P = prior; this.N = 0; this.W = 0; this.kids = null; }
  get Q() { return this.N ? this.W / this.N : 0; }
}

function gamma(rng, a) {                                // Marsaglia–Tsang, a < 1 by boosting
  if (a < 1) return gamma(rng, a + 1) * rng() ** (1 / a);
  const d = a - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x, v;
    do { const u1 = rng(), u2 = rng(); x = Math.sqrt(-2 * Math.log(u1 || 1e-12)) * Math.cos(2 * Math.PI * u2); v = 1 + c * x; } while (v <= 0);
    v = v ** 3;
    if (Math.log(rng() || 1e-12) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
  }
}

/** One search from the board's position: the root's moves, their visits, and the root's value for the side to move. */
export function search(b, net, history, opts = DEFAULTS, rng = Math.random, noise = true) {
  const root = new Node(1), path = [];
  const expand = (node, hist) => {
    const moves = b.moves(), end = ended(b, moves, hist);
    if (end !== null) { node.end = end; return end; }
    const { priors, value } = evaluate(net, b, moves, hist.includes(keyOf(b)));
    node.moves = moves;
    node.kids = priors.map(p => new Node(p));
    return value;
  };
  let rootValue = expand(root, history);
  if (root.end !== undefined) return { moves: [], visits: [], value: root.end, end: root.end };
  if (noise && opts.noise) {
    const g = root.kids.map(() => gamma(rng, opts.alpha)), t = g.reduce((a, x) => a + x, 0);
    root.kids.forEach((k, i) => { k.P = (1 - opts.noise) * k.P + opts.noise * g[i] / t; });
  }
  root.N = 1; root.W = rootValue;
  for (let s = 0; s < opts.sims; s++) {
    let node = root;
    const hist = history.slice();
    path.length = 0;
    path.push(node);
    let v;
    for (;;) {
      if (node.end !== undefined) { v = node.end; break; }
      if (!node.kids) { v = expand(node, hist); break; }
      const sq = Math.sqrt(node.N);
      let best = -Infinity, bi = 0;
      for (let i = 0; i < node.kids.length; i++) {
        const k = node.kids[i], u = (k.N ? -k.Q : 0) + opts.cpuct * k.P * sq / (1 + k.N);   // a child's Q is its mover's
        if (u > best) { best = u; bi = i; }
      }
      hist.push(keyOf(b));
      b.make(node.moves[bi]);
      node = node.kids[bi];
      path.push(node);
    }
    // back up: v is the value for the side to move at the leaf; each ply above turns it over and, with gamma under 1, shrinks
    // it a little, so a win sooner is worth more than the same win later (Fable 8 Dec 07:58Z: g29b at 1,600 played h3 over a
    // mate in one, both "a win"; generic, no chess in it). A terminal's value stays exact where it is found.
    const g = opts.gamma ?? 1;
    for (let i = path.length - 1; i >= 0; i--) { path[i].N++; path[i].W += v; v = -v * g; }
    for (let i = 1; i < path.length; i++) b.unmake();
  }
  return { moves: root.moves, visits: root.kids.map(k => k.N), value: root.Q };
}

/** One self-play game; returns its positions (inputs on, fifty count, legal moves' policy indices, visits), the result for
 *  white (1, 0, -1), how it ended, and whether a resignation would have been wrong (in games played out past it). */
export function selfPlay(net, seed, opts = DEFAULTS) {
  const rng = seeded(seed), b = new Board(), history = [], positions = [], played = [];
  const mayResign = rng() >= opts.noResign;
  let low = [0, 0], result = null, how = "cap", wouldResign = null;
  for (let ply = 0; ply < opts.cap; ply++) {
    const r = search(b, net, history, opts, rng);
    if (r.end !== undefined) { result = r.end === 0 ? 0 : (b.side === 0 ? -1 : 1); how = r.end === 0 ? "draw" : "mate"; break; }
    const me = b.side, f = features(b, history.includes(keyOf(b)));
    positions.push({ on: f.on, half: +f.half.toFixed(3), mv: r.moves.map(m => moveIndex(m, me)), n: r.visits, side: me, q: +r.value.toFixed(4) });   // q: the search's root value, the mover's
    low[me] = r.value < opts.resign ? low[me] + 1 : 0;
    if (low[me] >= opts.resignAfter) {
      if (mayResign) { result = me === 0 ? -1 : 1; how = "resign"; break; }
      if (wouldResign === null) wouldResign = me;
    }
    // the move: by visits early on (temperature 1), the most visited after
    let pick = 0;
    if (ply < opts.temperatureFor) {
      const tot = r.visits.reduce((a, x) => a + x, 0);
      let x = rng() * tot;
      for (pick = 0; pick < r.visits.length - 1 && (x -= r.visits[pick]) > 0; pick++);
    } else pick = r.visits.indexOf(Math.max(...r.visits));
    history.push(keyOf(b));
    played.push(uci(r.moves[pick]));
    b.make(r.moves[pick]);
  }
  if (result === null) result = 0;
  // keep: record only that many positions, drawn evenly at random over the game (they share one result, so more of one game
  // add little to the value's data; 0 keeps all)
  const kept = opts.keep && positions.length > opts.keep ? positions.map((p, i) => [rng(), i]).sort((x, y) => x[0] - y[0]).slice(0, opts.keep).sort((x, y) => x[1] - y[1]).map(([, i]) => ({ ply: i, ...positions[i] })) : positions;
  return { seed, result, how, plies: played.length, moves: played.join(" "), positions: kept, ...(wouldResign !== null ? { falseResign: (wouldResign === 0 ? -1 : 1) !== result } : {}) };
}

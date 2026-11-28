// Chess in the lab (Korbi 29 Nov 2026; lab/chess/codex, copied from Codex's gambit files unchanged): the rules replay a
// game, and Arasan (MIT, Codex's own opponent and the lab's yardstick, its eight levels rated about 700 to 3000) answers a
// search from the lab's copy of its WebAssembly and network, with a legal move.
import { arasanWorker } from "../lab/chess/codex/tests/gambit-uci-node.js";
import { replay } from "../lab/chess/codex/gambit-rules.js";

const game = { moves: "e2e4 e7e5 g1f3 b8c6 f1b5" }, r = replay(game);
if (!r.ok || r.history.length !== 5) { console.error("chess-codex: the rules didn't replay five moves"); process.exit(1); }
const w = arasanWorker(), t = Date.now();
const best = await new Promise((done, fail) => {
  setTimeout(() => fail(new Error("no answer in 20 s")), 20000).unref();
  w.onmessage = e => { const l = String(e.data); if (l.startsWith("bestmove")) done(l.split(" ")[1]); };
  w.onerror = e => fail(new Error(e.message));
  for (const c of ["uci", "isready", `position startpos moves ${game.moves}`, "go nodes 2000"]) w.postMessage(c);
}).catch(e => { console.error("chess-codex:", e.message); process.exit(1); });
w.terminate();
if (!replay({ moves: `${game.moves} ${best}` }).ok) { console.error(`chess-codex: Arasan's move ${best} isn't legal`); process.exit(1); }
console.log(`chess-codex: rules replay, Arasan answers ${best} in ${Date.now() - t} ms`);

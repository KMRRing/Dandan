// A move as rings on the table: the marks a coach's pick is drawn with, in the game lab (dandan-lab.js) and the live game's
// coach (dandan.js). Pure.
import { DECK } from "./dandan-cards.js";
import { nm } from "./dandan-core.js";

/**
 * The marks that show a move on the page (the keys its ring set is drawn from): "b:Label" a button, "c:id" a card in your hand,
 * "t:c:id" / "t:p:seat" / "t:s:sid" a permanent, a player, a spell on the stack, "o:…" a row of a question's sheet, "q:id" a card of
 * the order being chosen, "pile:yard" the graveyard. Pure: the tests read it.
 */
export function ringsOf(m, s, seat) {
  const out = [], hand = s.hand[seat] || [], sameName = id => hand.filter(h => DECK[h] === DECK[id]);
  const target = t => {
    if (t.k === "p") out.push(`t:p:${t.seat}`);
    else if (t.k === "s") out.push(`t:s:${t.sid}`);
    else if (t.k === "g") out.push("pile:yard");
    else out.push(`t:c:${t.id}`);
  };
  switch (m?.t) {
    case "pass": out.push("b:Pass"); break;
    case "land": case "cycle": for (const id of sameName(m.card)) out.push(`c:${id}`); break;
    case "cast":
      if (m.from === "yard") out.push("pile:yard"); else for (const id of sameName(m.card)) out.push(`c:${id}`);
      for (const t of m.targets || []) target(t);
      break;
    case "ability": out.push(`t:c:${m.id}`); break;
    case "keep": out.push("b:Keep"); break;
    case "mull": out.push("b:Mulligan"); break;
    case "bottom": case "discard": case "putback": for (const id of m.cards || []) out.push(`c:${id}`); break;
    case "attack": if (!(m.ids || []).length) out.push("b:No attack"); for (const id of m.ids || []) out.push(`t:c:${id}`); break;
    case "block": if (!(m.pairs || []).length) out.push("b:No blocks"); for (const [b, a] of m.pairs || []) out.push(`t:c:${b}`, `t:c:${a}`); break;
    case "order": for (const id of m.cards || []) out.push(`q:${id}`); break;
    case "surveil": out.push(m.yard ? "b:Graveyard" : "b:Keep on top"); break;
    case "owner": out.push(m.bottom ? "b:Bottom" : "b:Second from top"); break;
    case "search": out.push(m.card == null ? "o:none" : `o:${nm(m.card)}`); break;
    case "pick":
      if (s.pending?.for === "boil") out.push(`t:c:${m.card}`);
      else if (s.pending?.for === "drop") out.push(m.card == null ? "b:None" : `c:${m.card}`);
      else if (m.card != null) out.push("pile:yard");
      break;
    case "bend": out.push(`o:${m.from}`, `o:to:${m.to}`); break;
    case "name": out.push(`o:${m.name}`); break;
    case "retarget":
      if (!m.targets?.length) out.push("b:Keep the targets", "o:none");
      else { const t = m.targets[0], k = `${t.k}:${t.sid ?? t.id ?? t.seat}`; out.push(`t:${k}`, `o:t:${k}`); }
      break;
  }
  return out;
}

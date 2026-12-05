"""How much of the turn net's error is the river net's (Fable 5 Dec 11:00Z): turn targets made through the river net
(hd_turn_eval.py) against the same spots' targets by exact DCFR river solves (hd-turn-data.mjs exact), read the way
hd_river_net.py reads its error: pot-normalised, weighted by each hand's weight in its own seat's range, and on-range
(hands above 10^-3 of the seat's top weight); predict-zero beside each.
usage: python3 lab/holdem/hd_turn_compare.py <net-made turn records.jsonl> <exact records.jsonl> [...]"""
import json, sys
import numpy as np

made = {(tuple(r["board"]), r["pot"]): r for r in map(json.loads, open(sys.argv[1]))}
d = z = W = do = zo = O = 0.0; n = 0
for f in sys.argv[2:]:
    for l in open(f):
        if not l.startswith("{"): continue
        e = json.loads(l); m = made.get((tuple(e["board"]), e["pot"]))
        if not m: continue
        n += 1
        ex, mv, r = np.array(e["values"]) / e["pot"], np.array(m["values"]) / e["pot"], np.array(m["ranges"])
        w = r / r.max(1, keepdims=True); on = (w > 1e-3).astype(float)
        d += (np.abs(mv - ex) * w).sum(); z += (np.abs(ex) * w).sum(); W += w.sum()
        do += (np.abs(mv - ex) * on).sum(); zo += (np.abs(ex) * on).sum(); O += on.sum()
        print(f"  {e['board']} pot {e['pot']}: weighted {(np.abs(mv - ex) * w).sum() / w.sum():.4f} pot (exact solves within {e.get('worst')} bb)")
print(json.dumps({"spots": n, "targetWeightedPot": round(d / max(W, 1e-12), 5), "zeroWeightedPot": round(z / max(W, 1e-12), 5),
                  "targetOnRangePot": round(do / max(O, 1e-12), 5), "zeroOnRangePot": round(zo / max(O, 1e-12), 5)}))

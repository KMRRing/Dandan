"""Step 1's pass test (Fable 7 Dec 2026): the GPU solver (hd_solve_t.py) against the JS DCFR (hd-solve-ref.mjs) on the same
river spots, replaying each JS solve exactly (its tree, scores, ranges and pass count). Pass: every spot's root values for both
seats within 0.001 bb (0.1 chips) of the JS's, and the root player's chosen move (the average strategy's most likely action) the
same in at least 99% of its hands in range (weight over 1/1000 of the range's top). Also checks that hd_solve_t.py's own tree
builder makes the JS's tree, which the GPU's data runs will use. The GPU solve uses the reference's regret floor (hd-river.mjs). Runs on the card if there is one, else on the processor.
usage: python3 lab/holdem/gpu/hd_solve_check.py <ref.jsonl> [...] [--out verdict.json]"""
import argparse, json, sys, time
import torch
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from hd_solve_t import Boards, Solver, river_tree

ap = argparse.ArgumentParser(); ap.add_argument("refs", nargs="+"); ap.add_argument("--out", default=""); ap.add_argument("--detail", default="")
a = ap.parse_args()
dev = torch.device("cuda" if torch.cuda.is_available() else "cpu")

def same_tree(x, y):
    if ("acts" in x) != ("acts" in y):
        return False
    if "acts" not in x:
        return x["kind"] == y["kind"] and x.get("loser") == y.get("loser") and [float(v) for v in x["put"]] == [float(v) for v in y["put"]]
    return x["p"] == y["p"] and x["acts"] == y["acts"] and all(same_tree(p, q) for p, q in zip(x["kids"], y["kids"]))

spots = [json.loads(l) for f in a.refs for l in open(f) if l.strip()]
worst, moves, agree, ties, trees, secs, detail = 0.0, 0, 0, 0, 0, 0.0, []
for k, sp in enumerate(spots):
    tree_same = same_tree(river_tree(sp["pot"], sp["behind"]), sp["tree"]); trees += tree_same
    bd = Boards(torch.tensor([sp["scores"]], dtype=torch.int64), torch.tensor(sp["card"]), dev)
    rs = [torch.tensor([r], dtype=torch.float64, device=dev) for r in sp["ranges"]]
    s, t0 = Solver(sp["tree"], bd, dev, floor=sp.get("floor", 0)), time.time()
    s.run(rs, 1, sp["passes"])
    if dev.type == "cuda": torch.cuda.synchronize()
    secs += time.time() - t0
    vals = [s.values(me, rs[1 - me])[0].cpu() for me in (0, 1)]
    d = max(float((vals[me] - torch.tensor(sp["values"][me], dtype=torch.float64)).abs().max()) for me in (0, 1)) / 100
    worst = max(worst, d)
    mine = torch.tensor(sp["ranges"][0]); on = mine > mine.max() * 1e-3
    js = torch.tensor(sp["rootStrategy"], dtype=torch.float64).view(-1, bd.H)
    gpu = s.average()[:, 0].cpu()
    pj, pg = js.argmax(0), gpu.argmax(0)
    same = (pj == pg)[on]
    moves += int(on.sum()); agree += int(same.sum())
    tie = int(((js.max(0).values - js.gather(0, pg.unsqueeze(0)).squeeze(0)) < 1e-6)[on][~same].sum()); ties += tie
    detail.append({"pot": sp["pot"], "bb": d, "hands": int(on.sum()), "agree": int(same.sum()), "ties": tie, "tree_same": bool(tree_same)})
    print(f"spot {k}: pot {sp['pot']}, {sp['passes']} passes, values within {d:.2e} bb, move {int(same.sum())}/{int(on.sum())}", flush=True)
v = {"spots": len(spots), "device": str(dev), "worst_bb": worst, "move_agreement": agree / max(1, moves), "hands": moves,
     "differ_only_in_ties": ties, "trees_rebuilt_same": trees, "solve_seconds": round(secs, 1)}
v["pass"] = worst <= 0.001 and v["move_agreement"] >= 0.99
print(json.dumps(v), flush=True)
if a.out: open(a.out, "w").write(json.dumps(v) + "\n")
if a.detail: json.dump(detail, open(a.detail, "w"))

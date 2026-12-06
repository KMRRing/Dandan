"""Liar's Dice's value net (lab/liars/ld-value.mjs has the data and the forward): public state in (last bid, who moves, both
ranges), both seats' expected payoff per hand out. Trained on exact solves; held-out mean absolute error against the
exact values is the number that matters (in stakes a round).
--twopart (Fable 6 Dec 03:10Z): the net's error at the cuts split into each seat's range-weighted value (bias) and its
spread over hands, and both mattered, compounding. So the net puts out each seat's cut value V_s and per-hand deviations
forced to range-weighted mean zero (value = V_s + d - Σ q d, q the seat's range as in the input); V is fit by its own loss
weighted --head-weight times, the deviations by each hand's own range weight, so the spread is fit where play goes.
usage: python3 lab/liars/ld_value.py <data.jsonl> --out <net.json> [--h 128,128] [--epochs 400] [--lr 2e-3] [--twopart --head-weight 10]"""
import argparse, json, random
import numpy as np, torch, torch.nn as nn

ap = argparse.ArgumentParser(); ap.add_argument("data"); ap.add_argument("--out", required=True)
ap.add_argument("--init", default="", help="warm start from this net (same shape)"); ap.add_argument("--h", default="128,128"); ap.add_argument("--epochs", type=int, default=400); ap.add_argument("--lr", type=float, default=2e-3)
ap.add_argument("--twopart", action="store_true"); ap.add_argument("--head-weight", type=float, default=10.0)
a = ap.parse_args(); random.seed(1); torch.manual_seed(1)
lines = open(a.data).read().split("\n"); head = json.loads(lines[0]); rows = [json.loads(l) for l in lines[1:] if l]
random.shuffle(rows); cut = len(rows) // 10
# a row's w (default 1) weights its loss: ReBeL keeps every iteration's states with the newer weighted up (Fable 4 Dec 22:55Z)
W = lambda rs: torch.tensor([r.get("w", 1.0) for r in rs], dtype=torch.float32)
X = lambda rs: torch.tensor([r["x"] for r in rs], dtype=torch.float32); Y = lambda rs: torch.tensor([r["y"] for r in rs], dtype=torch.float32)
xh, yh, xt, yt, wt = X(rows[:cut]), Y(rows[:cut]), X(rows[cut:]), Y(rows[cut:]), W(rows[cut:])
NH = yt.shape[1]; n0 = head.get("n0", NH // 2); Q0 = xt.shape[1] - NH         # each seat's range sits in the input from Q0
dims = [xt.shape[1]] + [int(h) for h in a.h.split(",")] + [NH + (2 if a.twopart else 0)]
def split(x):
    """Each seat's range-weighted mean of per-hand numbers (the input's ranges are the weights, each summing to 1)."""
    q = x[:, Q0:]
    return q, lambda v: torch.stack([(q[:, :n0] * v[:, :n0]).sum(1), (q[:, n0:] * v[:, n0:]).sum(1)], 1)
def values(x, out):
    """The net's per-hand values; with --twopart also its seat values and the hands' deviations around them."""
    if not a.twopart: return out, None, None
    q, mean = split(x); d = out[:, 2:]; dev = d - torch.cat([mean(d)[:, :1].expand(-1, n0), mean(d)[:, 1:].expand(-1, NH - n0)], 1)
    V = out[:, :2]
    return torch.cat([V[:, :1] + dev[:, :n0], V[:, 1:] + dev[:, n0:]], 1), V, dev
def lossOf(x, y, w):
    v, V, dev = values(x, net(x))
    if not a.twopart: return ((v - y).abs().mean(1) * w).sum() / w.sum()
    q, mean = split(x); Vt = mean(y); devt = y - torch.cat([Vt[:, :1].expand(-1, n0), Vt[:, 1:].expand(-1, NH - n0)], 1)
    per = ((dev - devt).abs() * q).sum(1) / 2                         # each hand by its own range weight, both seats
    return (((V - Vt).abs().mean(1) * a.head_weight + per) * w).sum() / w.sum()
mods = []
for i in range(len(dims) - 1):
    mods.append(nn.Linear(dims[i], dims[i + 1]))
    if i < len(dims) - 2: mods.append(nn.ReLU())
net = nn.Sequential(*mods)
if a.init:
    j = json.load(open(a.init)); lin = [m for m in net if isinstance(m, nn.Linear)]
    with torch.no_grad():
        for m, l in zip(lin, j["layers"]): m.weight.copy_(torch.tensor(l["w"]).view(l["n"], l["k"])); m.bias.copy_(torch.tensor(l["b"]))
opt = torch.optim.Adam(net.parameters(), lr=a.lr)
sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, a.epochs)
print(f"ld_value: {len(rows)} states, held out {cut}; mean |value| {yh.abs().mean():.4f}")
for e in range(a.epochs):
    idx = torch.randperm(len(xt))
    for s in range(0, len(idx), 256):
        b = idx[s:s + 256]; loss = lossOf(xt[b], yt[b], wt[b]); opt.zero_grad(); loss.backward(); opt.step()
    sched.step()
    if (e + 1) % max(1, a.epochs // 8) == 0:
        with torch.no_grad():
            vh, Vh, _ = values(xh, net(xh)); extra = ""
            if a.twopart: extra = f", seat values {(Vh - split(xh)[1](yh)).abs().mean():.5f}"
            print(f"ld_value: epoch {e + 1}: held-out mean abs error {(vh - yh).abs().mean():.5f}{extra}, train {(values(xt, net(xt))[0] - yt).abs().mean():.5f}", flush=True)
layers = [m for m in net if isinstance(m, nn.Linear)]
json.dump({"bids": head["bids"], **({"kind": "twopart", "n0": n0} if a.twopart else {}), "layers": [{"n": l.out_features, "k": l.in_features, "w": l.weight.detach().flatten().tolist(), "b": l.bias.detach().tolist()} for l in layers]}, open(a.out, "w"))
print(f"ld_value: written {a.out}")

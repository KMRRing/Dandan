"""Liar's Dice's value net (lab/liars/ld-value.mjs has the data and the forward): public state in (last bid, who moves, both
ranges), both seats' expected payoff per hand out. Trained on exact solves; held-out mean absolute error against the
exact values is the number that matters (in stakes a round).
usage: python3 lab/liars/ld_value.py <data.jsonl> --out <net.json> [--h 128,128] [--epochs 400] [--lr 2e-3]"""
import argparse, json, random
import numpy as np, torch, torch.nn as nn

ap = argparse.ArgumentParser(); ap.add_argument("data"); ap.add_argument("--out", required=True)
ap.add_argument("--h", default="128,128"); ap.add_argument("--epochs", type=int, default=400); ap.add_argument("--lr", type=float, default=2e-3)
a = ap.parse_args(); random.seed(1); torch.manual_seed(1)
lines = open(a.data).read().split("\n"); head = json.loads(lines[0]); rows = [json.loads(l) for l in lines[1:] if l]
random.shuffle(rows); cut = len(rows) // 10
X = lambda rs: torch.tensor([r["x"] for r in rs], dtype=torch.float32); Y = lambda rs: torch.tensor([r["y"] for r in rs], dtype=torch.float32)
xh, yh, xt, yt = X(rows[:cut]), Y(rows[:cut]), X(rows[cut:]), Y(rows[cut:])
dims = [xt.shape[1]] + [int(h) for h in a.h.split(",")] + [yt.shape[1]]
mods = []
for i in range(len(dims) - 1):
    mods.append(nn.Linear(dims[i], dims[i + 1]))
    if i < len(dims) - 2: mods.append(nn.ReLU())
net = nn.Sequential(*mods); opt = torch.optim.Adam(net.parameters(), lr=a.lr)
sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, a.epochs)
print(f"ld_value: {len(rows)} states, held out {cut}; mean |value| {yh.abs().mean():.4f}")
for e in range(a.epochs):
    idx = torch.randperm(len(xt))
    for s in range(0, len(idx), 256):
        b = idx[s:s + 256]; loss = (net(xt[b]) - yt[b]).abs().mean(); opt.zero_grad(); loss.backward(); opt.step()
    sched.step()
    if (e + 1) % max(1, a.epochs // 8) == 0:
        with torch.no_grad(): print(f"ld_value: epoch {e + 1}: held-out mean abs error {(net(xh) - yh).abs().mean():.5f}, train {(net(xt) - yt).abs().mean():.5f}", flush=True)
layers = [m for m in net if isinstance(m, nn.Linear)]
json.dump({"bids": head["bids"], "layers": [{"n": l.out_features, "k": l.in_features, "w": l.weight.detach().flatten().tolist(), "b": l.bias.detach().tolist()} for l in layers]}, open(a.out, "w"))
print(f"ld_value: written {a.out}")

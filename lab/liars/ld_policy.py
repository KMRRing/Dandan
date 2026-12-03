"""Liar's Dice's policy net (lab/liars/ld-policy.mjs has the data and the forward): public state in, a distribution over the
round's actions per hand of the seat to move out (illegal actions masked), trained by cross-entropy on the engine's own
strategies, each hand weighted by its reach.
Several iterations of the loop are pooled, each weighted equally whatever its size: the net then learns the iterations'
average strategy, as fictitious play and CFR's average do (Fable 30 Nov 01:05Z, against the 2v1 loop's drift). An iteration
is one self-play job, fetched as many shard files named <job>-<shard>; --jobs names them so shards group by job (without it
each file is its own iteration). Shards with a header and no rows are skipped.
--history adds the bidding so far (each row's hx, ld-value.mjs's historyOf) to the input (Fable 3 Dec 18:30Z); rows recorded
before 3 Dec have none, so they can't train such a net.
usage: python3 lab/liars/ld_policy.py <data.jsonl> [...] --out <net.json> [--jobs ld-i1,ld-i2] [--h 128,128] [--epochs 300] [--lr 2e-3] [--history]"""
import argparse, base64, json, os, random
import torch, torch.nn as nn, torch.nn.functional as F

ap = argparse.ArgumentParser(); ap.add_argument("data", nargs="+"); ap.add_argument("--out", required=True); ap.add_argument("--jobs", default="")
ap.add_argument("--h", default="128,128"); ap.add_argument("--epochs", type=int, default=300); ap.add_argument("--lr", type=float, default=2e-3)
ap.add_argument("--history", action="store_true")
a = ap.parse_args(); random.seed(1); torch.manual_seed(1)
jobs = sorted(filter(None, a.jobs.split(",")), key=len, reverse=True)
def job_of(f):
    b = os.path.basename(f)
    return next((j for j in jobs if b.startswith(j + "-")), f)
rows, group = [], []
for f in a.data:
    lines = open(f).read().split("\n"); head = json.loads(lines[0]); rs = [json.loads(l) for l in lines[1:] if l]
    rows += rs; group += [job_of(f)] * len(rs)
size = {g: group.count(g) for g in set(group)}
share = torch.tensor([len(rows) / (len(size) * size[g]) for g in group])   # each iteration's rows together weigh the same
K, nh = len(head["actions"]), max(len(h) for h in head["hands"])
x = torch.tensor([r["x"] for r in rows], dtype=torch.float32)
if a.history:
    if any("hx" not in r for r in rows): raise SystemExit("ld_policy: --history needs rows with hx (self-play from 3 Dec on)")
    hx = torch.zeros(len(rows), 2 * len(head["bids"]))
    for i, r in enumerate(rows): hx[i, r["hx"]] = 1
    x = torch.cat([x, hx], 1)
mask = torch.zeros(len(rows), K, dtype=torch.bool); target = torch.zeros(len(rows), nh, K); w = torch.zeros(len(rows), nh)
for i, r in enumerate(rows):
    mask[i, r["legal"]] = True
    if isinstance(r["w"], dict):                    # self-play's sparse rows (ld-selfplay.mjs): hands the mover can hold, {action: prob}
        for h, wh in r["w"].items():
            w[i, int(h)] = wh
            for k, q in r["p"][h].items(): target[i, int(h), r["legal"][int(k)]] = q
    else:
        for h, (wh, ph) in enumerate(zip(r["w"], r["p"])): w[i, h] = wh; target[i, h, r["legal"]] = torch.tensor(ph)
dims = [x.shape[1]] + [int(h) for h in a.h.split(",")] + [nh * K]
mods = []
for i in range(len(dims) - 1):
    mods.append(nn.Linear(dims[i], dims[i + 1]))
    if i < len(dims) - 2: mods.append(nn.ReLU())
net = nn.Sequential(*mods); opt = torch.optim.Adam(net.parameters(), lr=a.lr); sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, a.epochs)
def loss_of(b):
    lp = F.log_softmax(net(x[b]).view(-1, nh, K).masked_fill(~mask[b].unsqueeze(1), -1e9), 2)
    ent = -(target[b] * torch.log(target[b].clamp_min(1e-12))).sum(2)
    return (((-(target[b] * lp).sum(2) - ent) * w[b]).sum(1) * share[b]).mean()   # reach-weighted KL to the engine's strategy
print(f"ld_policy: {len(rows)} public states from {len(a.data)} file(s) in {len(size)} iteration(s), {K} actions, {nh} hands")
for e in range(a.epochs):
    idx = torch.randperm(len(rows))
    for s in range(0, len(idx), 128):
        l = loss_of(idx[s:s + 128]); opt.zero_grad(); l.backward(); opt.step()
    sched.step()
    if (e + 1) % (a.epochs // 6) == 0:
        with torch.no_grad(): print(f"ld_policy: epoch {e + 1}: reach-weighted KL {loss_of(torch.arange(len(rows))):.5f}", flush=True)
layers = [m for m in net if isinstance(m, nn.Linear)]
packed = lambda t: base64.b64encode(t.detach().flatten().to(torch.float32).numpy().astype("<f4").tobytes()).decode()   # ld-policy.mjs's floats()
json.dump({"actions": head["actions"], "bids": head["bids"], **({"history": True} if a.history else {}), "layers": [{"n": l.out_features, "k": l.in_features, "w": packed(l.weight), "b": packed(l.bias)} for l in layers]}, open(a.out, "w"))
print(f"ld_policy: written {a.out}")

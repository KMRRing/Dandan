"""Chess from zero: one generation's training (Fable 28 Nov 2026 23:05Z). Reads self-play games (lab/chess/ch-selfplay.mjs
lines, fetched from the store), trains the net on them alone (the policy on the search's visit shares, the value on the
game's result for the side to move) and writes it in the lab's format (lab/chess/ch-net.js loadNet: base64 float32 rows).
Warm-starts from --init (the previous generation), as AlphaZero carries one net on.
usage: python3 lab/chess/ch_train.py <folder of *.jsonl> --out <net.json> [--init <net.json>] [--h 256,128] [--epochs 2]
       [--lr 1e-3] [--batch 512] [--name <name>] [--last <games>]"""
import argparse, base64, glob, json, os, random, sys
import numpy as np
import torch, torch.nn as nn, torch.nn.functional as F

N_IN, N_POLICY = 783, 4168

ap = argparse.ArgumentParser()
ap.add_argument("folder"); ap.add_argument("--out", required=True); ap.add_argument("--init")
ap.add_argument("--h", default="256,128"); ap.add_argument("--epochs", type=int, default=2); ap.add_argument("--lr", type=float, default=1e-3)
ap.add_argument("--batch", type=int, default=512); ap.add_argument("--name", default="net"); ap.add_argument("--last", type=int, default=0)
ap.add_argument("--hold", type=float, default=0.05, help="share of games held out for the losses")
ap.add_argument("--per-game", type=int, default=0, help="positions drawn from each game an epoch (0: all); a game's positions share one result, so all of them let the value learn the game, not the position")
ap.add_argument("--wd", type=float, default=1e-4)
ap.add_argument("--pw", type=float, default=1.0, help="the policy loss's weight against the value's")
a = ap.parse_args()
torch.manual_seed(1); random.seed(1)

games = []
for f in sorted(glob.glob(os.path.join(a.folder, "**", "*.jsonl"), recursive=True)):
    for line in open(f):
        if line.startswith("{"): games.append(json.loads(line))
games.sort(key=lambda g: g["seed"])
if a.last: games = games[-a.last:]
random.shuffle(games)
cut = max(1, int(len(games) * a.hold))
splits = {"held": games[:cut], "train": games[cut:]}
how = {}
for g in games: how[g["how"]] = how.get(g["how"], 0) + 1
print(f"ch_train: {len(games)} games, {sum(len(g['positions']) for g in games)} positions; ended by {how}; "
      f"white {sum(g['result'] == 1 for g in games)}, black {sum(g['result'] == -1 for g in games)}, draws {sum(g['result'] == 0 for g in games)}", flush=True)

def tensors(gs, per=0):
    on, half, mv, pi, z = [], [], [], [], []
    for g in gs:
        ps = g["positions"] if not per or len(g["positions"]) <= per else random.sample(g["positions"], per)
        for p in ps:
            on.append(p["on"]); half.append(p["half"]); mv.append(p["mv"])
            n = np.array(p["n"], dtype=np.float32); pi.append(n / max(1.0, n.sum()))
            z.append(float(g["result"]) * (1 if p["side"] == 0 else -1))
    return on, half, mv, pi, z

def batches(data, size, shuffle):
    on, half, mv, pi, z = data
    idx = list(range(len(z)))
    if shuffle: random.shuffle(idx)
    for s in range(0, len(idx), size):
        b = idx[s:s + size]
        x = torch.zeros(len(b), N_IN)
        for r, i in enumerate(b):
            x[r, on[i]] = 1.0; x[r, 780] = half[i]
        k = max(len(mv[i]) for i in b)
        moves = torch.full((len(b), k), 0, dtype=torch.long); mask = torch.zeros(len(b), k, dtype=torch.bool); target = torch.zeros(len(b), k)
        for r, i in enumerate(b):
            m = len(mv[i]); moves[r, :m] = torch.tensor(mv[i]); mask[r, :m] = True; target[r, :m] = torch.tensor(pi[i])
        yield x, moves, mask, target, torch.tensor([z[i] for i in b])

hs = [int(h) for h in a.h.split(",")]
class Net(nn.Module):
    def __init__(self):
        super().__init__()
        dims = [N_IN] + hs
        self.trunk = nn.ModuleList(nn.Linear(dims[i], dims[i + 1]) for i in range(len(hs)))
        self.policy = nn.Linear(hs[-1], N_POLICY)
        self.v1, self.v2 = nn.Linear(hs[-1], 64), nn.Linear(64, 1)
    def forward(self, x, moves):
        for l in self.trunk: x = F.relu(l(x))
        logits = torch.gather(self.policy(x), 1, moves)          # the legal moves' logits only
        return logits, torch.tanh(self.v2(F.relu(self.v1(x)))).squeeze(1)

net = Net()
def load(path):
    j = json.load(open(path))
    f = lambda s, shape: torch.tensor(np.frombuffer(base64.b64decode(s), dtype="<f4").reshape(shape).copy())
    with torch.no_grad():
        for l, d in zip(net.trunk, j["trunk"]): l.weight.copy_(f(d["w"], (d["n"], d["k"]))); l.bias.copy_(f(d["b"], (d["n"],)))
        net.policy.weight.copy_(f(j["policy"]["w"], (N_POLICY, hs[-1]))); net.policy.bias.copy_(f(j["policy"]["b"], (N_POLICY,)))
        for l, d in zip([net.v1, net.v2], j["value"]): l.weight.copy_(f(d["w"], (d["n"], d["k"]))); l.bias.copy_(f(d["b"], (d["n"],)))
if a.init:
    load(a.init); print(f"ch_train: warm start from {a.init}", flush=True)

held = tensors(splits["held"])
opt = torch.optim.AdamW(net.parameters(), lr=a.lr, weight_decay=a.wd)

def losses(d):
    net.eval(); tot = np.zeros(3); n = 0
    with torch.no_grad():
        for x, moves, mask, target, z in batches(d, 2048, False):
            logits, v = net(x, moves); logits = logits.masked_fill(~mask, -1e9)
            lp = F.log_softmax(logits, 1)
            pl = -(target * lp).sum(1).mean().item(); vl = F.mse_loss(v, z).item()
            agree = (logits.argmax(1) == target.argmax(1)).float().mean().item()
            tot += np.array([pl, vl, agree]) * len(z); n += len(z)
    net.train(); return tot / max(1, n)

zs = np.array(held[4]); ent = np.mean([-(np.array(q)[np.array(q) > 0] * np.log(np.array(q)[np.array(q) > 0])).sum() for q in held[3]])
pl0, vl0, _ = losses(held)
print(f"ch_train: held out {len(zs)} positions; floors: the targets' own entropy {ent:.4f} (policy CE can't go below it), value MSE of always a draw {np.mean(zs ** 2):.4f}, "
      f"of the mean result {np.var(zs):.4f}; before: policy CE {pl0:.4f}, value MSE {vl0:.4f}", flush=True)
best, kept = pl0 + vl0, {k: v.clone() for k, v in net.state_dict().items()}
for e in range(a.epochs):
    for x, moves, mask, target, z in batches(tensors(splits["train"], a.per_game), a.batch, True):
        logits, v = net(x, moves); logits = logits.masked_fill(~mask, -1e9)
        loss = a.pw * -(target * F.log_softmax(logits, 1)).sum(1).mean() + F.mse_loss(v, z)
        opt.zero_grad(); loss.backward(); opt.step()
    pl, vl, ag = losses(held)
    print(f"ch_train: epoch {e + 1}: held-out policy CE {pl:.4f}, value MSE {vl:.4f}, agrees with the search's top move {ag:.3f}", flush=True)
    if pl + vl < best: best, kept = pl + vl, {k: v.clone() for k, v in net.state_dict().items()}
net.load_state_dict(kept)                                         # the epoch with the lowest held-out loss (the start if none beat it)
print(f"ch_train: kept held-out loss {best:.4f} (start {pl0 + vl0:.4f})", flush=True)

def b64(t): return base64.b64encode(t.detach().numpy().astype("<f4").tobytes()).decode()
layer = lambda l: {"n": l.weight.shape[0], "k": l.weight.shape[1], "w": b64(l.weight), "b": b64(l.bias)}
json.dump({"name": a.name, "h": hs, "games": len(games), "trunk": [layer(l) for l in net.trunk], "policy": layer(net.policy),
           "value": [layer(net.v1), layer(net.v2)]}, open(a.out, "w"))
print(f"ch_train: written {a.out} ({os.path.getsize(a.out) / 1e6:.1f} MB)")

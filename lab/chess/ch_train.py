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
ap.add_argument("--held-dir", default="", help="a fixed held-out set instead (Fable 8 Dec 00:00Z): games from this folder, never trained on; --hold is then unused")
ap.add_argument("--held-n", type=int, default=2000, help="with --held-dir: its games with the lowest seeds, this many")
ap.add_argument("--per-game", type=int, default=0, help="positions drawn from each game an epoch (0: all); a game's positions share one result, so all of them let the value learn the game, not the position")
ap.add_argument("--wd", type=float, default=1e-4)
ap.add_argument("--pw", type=float, default=1.0, help="the policy loss's weight against the value's")
ap.add_argument("--arch", default="mlp", choices=["mlp", "conv"], help="mlp: --h dense layers; conv: --ch channels, --blocks residual blocks of 3x3 (weights shared across squares; Fable 29 Nov 04:45Z, 16x2)")
ap.add_argument("--ch", type=int, default=16); ap.add_argument("--blocks", type=int, default=2)
ap.add_argument("--q-blend", type=float, default=0.0, help="the value's target: (1-x) the game's result + x the search's root value (Fable 29 Nov 17:00Z, g4q); held-out losses stay against the result")
ap.add_argument("--q-dir", default="", help="root values for games that didn't record them (lab/chess/ch-reanalyse.mjs lines: seed, q per kept position)")
ap.add_argument("--cap-value", action="store_true", help="count games stopped at the ply cap in the value's targets (off: Fable 29 Nov 19:00Z, a capped game isn't a result; its positions stay in the policy's)")
ap.add_argument("--aux", action="store_true", help="auxiliary outputs (g4w): win/draw/loss as three outcomes and the plies left; the value the search uses is unchanged")
a = ap.parse_args()
torch.manual_seed(1); random.seed(1)

def read_games(folder):
    out = []
    for f in sorted(glob.glob(os.path.join(folder, "**", "*.jsonl"), recursive=True)):
        for line in open(f):
            if line.startswith("{"): out.append(json.loads(line))
    return out
games = read_games(a.folder)
if a.q_dir:
    qs = {}
    for f in glob.glob(os.path.join(a.q_dir, "**", "*.jsonl"), recursive=True):
        for line in open(f):
            if line.startswith("{"): r = json.loads(line); qs[r["seed"]] = r["q"]
    for g in games:
        for p, q in zip(g["positions"], qs.get(g["seed"], [])): p["q"] = q
    print(f"ch_train: root values for {sum(g['seed'] in qs for g in games)} of {len(games)} games from {a.q_dir}", flush=True)
games.sort(key=lambda g: g["seed"])
if a.last: games = games[-a.last:]
random.shuffle(games)
if a.held_dir:
    fixed = sorted(read_games(a.held_dir), key=lambda g: g["seed"])[:a.held_n]
    ids = {g["seed"] for g in fixed}
    splits = {"held": fixed, "train": [g for g in games if g["seed"] not in ids]}
    print(f"ch_train: fixed held-out set, {len(fixed)} games from {a.held_dir}, seeds {fixed[0]['seed']} to {fixed[-1]['seed']}", flush=True)
else:
    cut = max(1, int(len(games) * a.hold))
    splits = {"held": games[:cut], "train": games[cut:]}
how = {}
for g in games: how[g["how"]] = how.get(g["how"], 0) + 1
print(f"ch_train: {len(games)} games, {sum(len(g['positions']) for g in games)} positions; ended by {how}; "
      f"white {sum(g['result'] == 1 for g in games)}, black {sum(g['result'] == -1 for g in games)}, draws {sum(g['result'] == 0 for g in games)}", flush=True)

def tensors(gs, per=0):
    on, half, mv, pi, z, t, left, vm = [], [], [], [], [], [], [], []
    for g in gs:
        ps = g["positions"] if not per or len(g["positions"]) <= per else random.sample(g["positions"], per)
        for p in ps:
            on.append(p["on"]); half.append(p["half"]); mv.append(p["mv"])
            n = np.array(p["n"], dtype=np.float32); pi.append(n / max(1.0, n.sum()))
            r = float(g["result"]) * (1 if p["side"] == 0 else -1)
            z.append(r)                                               # the result, the mover's: what held-out losses are against
            t.append((1 - a.q_blend) * r + a.q_blend * p.get("q", r) if a.q_blend else r)   # no root value: the result alone
            left.append((g["plies"] - p.get("ply", 0)) / 100)
            vm.append(0.0 if g["how"] == "cap" and not a.cap_value else 1.0)
    return on, half, mv, pi, z, t, left, vm

def batches(data, size, shuffle):
    on, half, mv, pi, z, t, left, vm = data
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
        yield x, moves, mask, target, torch.tensor([z[i] for i in b]), torch.tensor([t[i] for i in b]), torch.tensor([left[i] for i in b]), torch.tensor([vm[i] for i in b])

hs = [int(h) for h in a.h.split(",")]
class Net(nn.Module):
    def __init__(self):
        super().__init__()
        dims = [N_IN] + hs
        self.trunk = nn.ModuleList(nn.Linear(dims[i], dims[i + 1]) for i in range(len(hs)))
        self.policy = nn.Linear(hs[-1], N_POLICY)
        self.v1, self.v2 = nn.Linear(hs[-1], 64), nn.Linear(64, 1)
        if a.aux: self.wdl, self.left = nn.Linear(hs[-1], 3), nn.Linear(hs[-1], 1)
    def forward(self, x, moves, aux=False):
        for l in self.trunk: x = F.relu(l(x))
        logits = torch.gather(self.policy(x), 1, moves)          # the legal moves' logits only
        v = torch.tanh(self.v2(F.relu(self.v1(x)))).squeeze(1)
        return (logits, v, self.wdl(x), self.left(x).squeeze(1)) if aux else (logits, v)

class Conv(nn.Module):
    """The same inputs as 19 planes of the 8x8 board (ch-net.js convPlanes): the 12 piece planes, the four castling rights,
    the en passant file and the fifty-move count and repetition as constant planes. Heads as AlphaZero's: a 1x1 conv to 2
    planes then the legal moves' logits, a 1x1 conv to 1 plane then 64 then the value."""
    def __init__(self, ch, blocks):
        super().__init__()
        self.stem = nn.Conv2d(19, ch, 3, padding=1)
        self.res = nn.ModuleList(nn.Conv2d(ch, ch, 3, padding=1) for _ in range(2 * blocks))
        self.ph, self.policy = nn.Conv2d(ch, 2, 1), nn.Linear(128, N_POLICY)
        self.vh, self.v1, self.v2 = nn.Conv2d(ch, 1, 1), nn.Linear(64, 64), nn.Linear(64, 1)
    @staticmethod
    def planes(x):
        B = x.shape[0]
        pieces = x[:, :768].view(B, 12, 8, 8)
        const = lambda c: c.view(B, -1, 1, 1).expand(B, c.shape[1] if c.dim() > 1 else 1, 8, 8)
        ep = x[:, 772:780].view(B, 1, 1, 8).expand(B, 1, 8, 8)
        return torch.cat([pieces, const(x[:, 768:772]), ep, const(x[:, 780:781]), const(x[:, 781:782])], 1)
    def forward(self, x, moves):
        h = F.relu(self.stem(self.planes(x)))
        for i in range(0, len(self.res), 2): h = F.relu(h + self.res[i + 1](F.relu(self.res[i](h))))
        logits = torch.gather(self.policy(F.relu(self.ph(h)).flatten(1)), 1, moves)
        v = torch.tanh(self.v2(F.relu(self.v1(F.relu(self.vh(h)).flatten(1))))).squeeze(1)
        return logits, v

net = Net() if a.arch == "mlp" else Conv(a.ch, a.blocks)
def load(path):
    j = json.load(open(path))
    if j.get("kind") == "conv":
        with torch.no_grad():
            for k, t in net.state_dict().items(): t.copy_(torch.tensor(np.frombuffer(base64.b64decode(j["params"][k]), dtype="<f4").reshape(t.shape).copy()))
        return
    f = lambda s, shape: torch.tensor(np.frombuffer(base64.b64decode(s), dtype="<f4").reshape(shape).copy())
    # a narrower net goes into the top-left corner (Fable 5 Dec 23:10Z, 512x256 warm-started from g25 where shapes allow):
    # its units keep their weights, the new units keep their fresh incoming weights, and every weight out of a new unit
    # starts at zero, so the wide net begins as exactly the narrow one and the new units learn from there
    def put(w, t):
        if w.shape == t.shape: w.copy_(t); return
        if w.dim() == 2: w[:, t.shape[1]:] = 0
        w[tuple(slice(0, n) for n in t.shape)] = t
    with torch.no_grad():
        for l, d in zip(net.trunk, j["trunk"]): put(l.weight, f(d["w"], (d["n"], d["k"]))); put(l.bias, f(d["b"], (d["n"],)))
        put(net.policy.weight, f(j["policy"]["w"], (N_POLICY, j["policy"].get("k", len(base64.b64decode(j["policy"]["w"])) // 4 // N_POLICY)))); put(net.policy.bias, f(j["policy"]["b"], (N_POLICY,)))
        for l, d in zip([net.v1, net.v2], j["value"]): put(l.weight, f(d["w"], (d["n"], d["k"]))); put(l.bias, f(d["b"], (d["n"],)))
if a.init:
    load(a.init); print(f"ch_train: warm start from {a.init}", flush=True)

held = tensors(splits["held"])
opt = torch.optim.AdamW(net.parameters(), lr=a.lr, weight_decay=a.wd)

def losses(d):
    net.eval(); tot = np.zeros(3); n = 0
    with torch.no_grad():
        for x, moves, mask, target, z, _, _, vm in batches(d, 2048, False):
            logits, v = net(x, moves); logits = logits.masked_fill(~mask, -1e9)
            lp = F.log_softmax(logits, 1)
            pl = -(target * lp).sum(1).mean().item(); vl = (((v - z) ** 2 * vm).sum() / vm.sum().clamp_min(1)).item()
            agree = (logits.argmax(1) == target.argmax(1)).float().mean().item()
            tot += np.array([pl, vl, agree]) * len(z); n += len(z)
    net.train(); return tot / max(1, n)

zs = np.array(held[4])[np.array(held[7]) > 0]; ent = np.mean([-(np.array(q)[np.array(q) > 0] * np.log(np.array(q)[np.array(q) > 0])).sum() for q in held[3]])
pl0, vl0, _ = losses(held)
print(f"ch_train: held out {len(zs)} positions; floors: the targets' own entropy {ent:.4f} (policy CE can't go below it), value MSE of always a draw {np.mean(zs ** 2):.4f}, "
      f"of the mean result {np.var(zs):.4f}; before: policy CE {pl0:.4f}, value MSE {vl0:.4f}", flush=True)
best, kept = pl0 + vl0, {k: v.clone() for k, v in net.state_dict().items()}
for e in range(a.epochs):
    for x, moves, mask, target, z, tz, left, vm in batches(tensors(splits["train"], a.per_game), a.batch, True):
        if a.aux:
            logits, v, wdl, ml = net(x, moves, aux=True)
            n = vm.sum().clamp_min(1)
            extra = (F.cross_entropy(wdl, (z.round().long() + 1), reduction="none") * vm).sum() / n + 0.5 * ((ml - left) ** 2 * vm).sum() / n   # loss 0, draw 1, win 2
        else: (logits, v), extra = net(x, moves), 0
        logits = logits.masked_fill(~mask, -1e9)
        loss = a.pw * -(target * F.log_softmax(logits, 1)).sum(1).mean() + ((v - tz) ** 2 * vm).sum() / vm.sum().clamp_min(1) + extra
        opt.zero_grad(); loss.backward(); opt.step()
    pl, vl, ag = losses(held)
    print(f"ch_train: epoch {e + 1}: held-out policy CE {pl:.4f}, value MSE {vl:.4f}, agrees with the search's top move {ag:.3f}", flush=True)
    if pl + vl < best: best, kept = pl + vl, {k: v.clone() for k, v in net.state_dict().items()}
net.load_state_dict(kept)                                         # the epoch with the lowest held-out loss (the start if none beat it)
print(f"ch_train: kept held-out loss {best:.4f} (start {pl0 + vl0:.4f})", flush=True)

def b64(t): return base64.b64encode(t.detach().numpy().astype("<f4").tobytes()).decode()
layer = lambda l: {"n": l.weight.shape[0], "k": l.weight.shape[1], "w": b64(l.weight), "b": b64(l.bias)}
if a.arch == "conv":
    json.dump({"kind": "conv", "name": a.name, "ch": a.ch, "blocks": a.blocks, "games": len(games),
               "params": {k: b64(t) for k, t in net.state_dict().items()}}, open(a.out, "w"))
else: json.dump({"name": a.name, "h": hs, "games": len(games), "trunk": [layer(l) for l in net.trunk], "policy": layer(net.policy),
           "value": [layer(net.v1), layer(net.v2)]}, open(a.out, "w"))
print(f"ch_train: written {a.out} ({os.path.getsize(a.out) / 1e6:.1f} MB)")

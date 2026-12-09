"""Mahjong PPO, one iteration (planner Fable's recipe, as Hanse's hn_ppo.py). Reads rollout lines (lab/mahjong/mj-rollout.mjs, {t:"traj"}),
turns each learner seat's game into advantages (or takes the ADV/RET columns a `keep=` rollout already computed on the whole
hand before thinning its rows), and trains the policy/value net on them with the clipped PPO objective.
Warm-starts from --init (the net that played the rollouts, so the ratios start at 1), or a fresh net when none is given
(then the rollouts should come from `main=random`, whose recorded log-probs are uniform). Writes the net in the layout
lab/mahjong/mj-pnet.mjs loadNet reads.
usage: python3 lab/mahjong/mj_ppo.py <folder of *.jsonl> --out <net.json> [--init <net.json>] [--h 256,256] [--epochs 3]
       [--lr 3e-4] [--batch 2048] [--clip 0.2] [--ent 0.01] [--vf 0.5] [--lam 0.95] [--gamma 1] [--kl 0.03] [--name <name>]

Why these choices. The only reward is the hand's end, the seat's own payment over VALUE_SCALE (32; zero-sum, 0 for a drawn
hand), so a decision's advantage is the lambda-weighted sum of value differences along that seat's own decisions (other seats'
moves in between are the environment): GAE with gamma 1. The value is the seat's expected payment (linear head, no sigmoid:
it is signed and runs past 1), trained by mean-squared error against the return clipped to +-8 (a 256-point hand would
otherwise dominate the loss; the policy's advantages are not clipped). Advantages are standardised over the batch. Minibatches
stop early past --kl: the rollouts came from the old net on the fleet and a net that has drifted far from them gives
ratios nobody should trust."""
import argparse, base64, glob, json, os, sys, time
import numpy as np
import torch, torch.nn as nn, torch.nn.functional as F

N_IN, N_OUT = 599, 76   # mj-features.mjs D, mj-actions.mjs N; mj-pnet.mjs refuses a net that disagrees

ap = argparse.ArgumentParser()
ap.add_argument("folder"); ap.add_argument("--out", required=True); ap.add_argument("--init")
ap.add_argument("--h", default="256,256"); ap.add_argument("--epochs", type=int, default=3); ap.add_argument("--lr", type=float, default=3e-4)
ap.add_argument("--retnorm", action="store_true", help="value targets scaled by a running std of returns instead of clipped at +-8 (Fable 9 Dec 22:26Z)")
ap.add_argument("--batch", type=int, default=2048); ap.add_argument("--clip", type=float, default=0.2)
ap.add_argument("--ent", type=float, default=0.01); ap.add_argument("--vf", type=float, default=0.5)
ap.add_argument("--lam", type=float, default=0.95); ap.add_argument("--gamma", type=float, default=1.0)
ap.add_argument("--kl", type=float, default=0.03); ap.add_argument("--name", default="")
ap.add_argument("--seed", type=int, default=1); ap.add_argument("--threads", type=int, default=0)
a = ap.parse_args()
torch.manual_seed(a.seed); np.random.seed(a.seed)
if a.threads: torch.set_num_threads(a.threads)

def col(s, dt): return np.frombuffer(base64.b64decode(s), dtype=dt)  # little-endian on every host this runs on

def read(folder):
    """All learner trajectories as flat per-decision arrays; also the hand count and the learner payments, for the log."""
    feats, legal, act, lp, val, adv, ret = [], [], [], [], [], [], []
    games = trajs = 0
    global rets; rets = []
    for f in sorted(glob.glob(os.path.join(folder, "**", "*.jsonl"), recursive=True)):
        for line in open(f):
            if not line.startswith("{"): continue
            j = json.loads(line)
            if j["t"] == "game": games += 1; continue
            if j["t"] != "traj" or j["n"] == 0: continue
            trajs += 1; rets.append(j["r"])
            n = j["n"]
            fk = col(j["FK"], "<u2").astype(np.int64); fi = col(j["FI"], "<u2"); fv = col(j["FV"], "<f4")
            si = col(j["SI"], "<u2"); sv = col(j["SV"], "<f4")
            lk = col(j["LK"], "<u2").astype(np.int64); l = col(j["L"], "<u2")
            fo, lo = np.concatenate([[0], np.cumsum(fk)]), np.concatenate([[0], np.cumsum(lk)])
            for r in range(n):
                feats.append((si, sv, fi[fo[r]:fo[r+1]], fv[fo[r]:fo[r+1]]))
                legal.append(l[lo[r]:lo[r+1]])
            act.append(col(j["A"], "<u2")); lp.append(col(j["LP"], "<f4"))
            v = col(j["V"], "<f4").astype(np.float64); val.append(v)
            if "ADV" in j:   # mj-rollout.mjs keep=: GAE already done on the unthinned hand, which is the only place it is valid
                adv.append(col(j["ADV"], "<f4").astype(np.float64)); ret.append(col(j["RET"], "<f4").astype(np.float64)); continue
            # GAE: the return arrives after the last decision (V of the terminal state is 0)
            d = np.zeros(n); d[:-1] = a.gamma * v[1:] - v[:-1]; d[-1] = j["r"] - v[-1]
            g = np.zeros(n); run = 0.0
            for t in range(n - 1, -1, -1):
                run = d[t] + a.gamma * a.lam * run; g[t] = run
            adv.append(g); ret.append(g + v)
    cat = lambda xs, dt: np.concatenate(xs).astype(dt)
    return feats, legal, cat(act, np.int64), cat(lp, np.float32), cat(val, np.float32), cat(adv, np.float32), cat(ret, np.float32), games, trajs

def dense(rows, idx):
    x = np.zeros((len(idx), N_IN), np.float32)
    for o, r in enumerate(idx):
        si, sv, fi, fv = rows[r]; x[o, si] = sv; x[o, fi] = fv
    return torch.from_numpy(x)

def masks(legal, idx):
    m = np.zeros((len(idx), N_OUT), np.bool_)
    for o, r in enumerate(idx): m[o, legal[r]] = True
    return torch.from_numpy(m)

class Net(nn.Module):
    def __init__(s, h):
        super().__init__()
        sizes = [N_IN] + h
        s.trunk = nn.ModuleList(nn.Linear(sizes[i], sizes[i+1]) for i in range(len(h)))
        s.policy = nn.Linear(h[-1], N_OUT); s.value = nn.Linear(h[-1], 1)
        nn.init.orthogonal_(s.policy.weight, 0.01); nn.init.zeros_(s.policy.bias)   # near-uniform start: a fresh net explores
        nn.init.orthogonal_(s.value.weight, 1.0); nn.init.zeros_(s.value.bias)
    def forward(s, x):
        for l in s.trunk: x = F.relu(l(x))
        return s.policy(x), s.value(x).squeeze(-1)

enc = lambda t: base64.b64encode(t.detach().cpu().numpy().astype("<f4").tobytes()).decode()
def dump(l): return {"k": l.in_features, "n": l.out_features, "w": enc(l.weight.T.contiguous()), "b": enc(l.bias)}
def load(path):
    j = json.load(open(path))
    assert j.get("kind") == "mj-mlp" and j["in"] == N_IN and j["out"] == N_OUT, f"{path} is not a net for this code"
    net = Net(j["h"])
    def put(l, d): l.weight.data = torch.from_numpy(col(d["w"], "<f4").reshape(d["k"], d["n"]).T.copy()); l.bias.data = torch.from_numpy(col(d["b"], "<f4").copy())
    for l, d in zip(net.trunk, j["trunk"]): put(l, d)
    put(net.policy, j["policy"]); put(net.value, j["value"])
    return net, j

t0 = time.time()
feats, legal, act, lp_old, v_old, adv, ret, games, trajs = read(a.folder)
n = len(act)
if n == 0: sys.exit("mj_ppo: no recorded decisions in " + a.folder)
print(f"mj_ppo: {n} decisions from {trajs} learner seat-hands ({games} hands), mean learner payment {float(np.mean(rets)):+.3f} x32, read in {time.time()-t0:.1f}s", flush=True)
if a.init: net, prev = load(a.init)
else: net, prev = Net([int(x) for x in a.h.split(",")]), {}
# --retnorm (Fable 9 Dec 22:26Z): the value head learns the return divided by a running std (EMA of the variance, kept in the
# net as "retstd"), not the return clipped at +-8. The saved value layer is scaled back by that std, so the JS side still reads
# payments in its own units and nothing else changes; on load the scale is divided out again.
retstd = float(prev.get("retstd", 0)) if a.retnorm else 0.0
if a.retnorm:
    var = float(np.var(ret)); retstd = float(np.sqrt(0.9 * retstd ** 2 + 0.1 * var)) if retstd else float(np.sqrt(var)) or 1.0
    if prev.get("retstd"):
        with torch.no_grad(): net.value.weight /= prev["retstd"]; net.value.bias /= prev["retstd"]
    elif a.init:
        with torch.no_grad(): net.value.weight /= retstd; net.value.bias /= retstd
adv_n = (adv - adv.mean()) / (adv.std() + 1e-8)
opt = torch.optim.Adam(net.parameters(), lr=a.lr, eps=1e-5)
A, LP0, RET = torch.from_numpy(act), torch.from_numpy(lp_old), torch.from_numpy(ret); ADV = torch.from_numpy(adv_n.astype(np.float32))
t1 = time.time(); stop = False; passes = 0; total = {"v": 0.0, "ent": 0.0, "kl": 0.0, "clipfrac": 0.0, "k": 0}
for ep in range(a.epochs):
    order = np.random.permutation(n); st = {"pi": 0, "v": 0, "ent": 0, "kl": 0, "clipfrac": 0, "k": 0}
    for b in range(0, n, a.batch):
        idx = order[b:b+a.batch]; ti = torch.from_numpy(idx)
        x, m = dense(feats, idx), masks(legal, idx)
        logits, v = net(x)
        logp_all = F.log_softmax(logits.masked_fill(~m, -1e9), dim=-1)
        lp = logp_all.gather(1, A[ti].unsqueeze(1)).squeeze(1)
        ratio = torch.exp(lp - LP0[ti]); adv_b = ADV[ti]
        pi = -torch.min(ratio * adv_b, torch.clamp(ratio, 1 - a.clip, 1 + a.clip) * adv_b).mean()
        ent = -(logp_all.exp() * logp_all.masked_fill(~m, 0)).sum(-1).mean()
        vl = F.mse_loss(v, RET[ti] / retstd) if a.retnorm else F.mse_loss(v, RET[ti].clamp(-8, 8))
        loss = pi + a.vf * vl - a.ent * ent
        opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(), 0.5); opt.step()
        with torch.no_grad():
            kl = (LP0[ti] - lp).mean().item()
            for k, x_ in (("pi", pi), ("v", vl), ("ent", ent)): st[k] += x_.item()
            st["kl"] += kl; st["clipfrac"] += ((ratio - 1).abs() > a.clip).float().mean().item(); st["k"] += 1
        if kl > a.kl: stop = True; break
    passes += 1
    for q in total: total[q] += st[q]
    k = st.pop("k"); print(f"epoch {ep}: " + " ".join(f"{q} {x_/k:.4f}" for q, x_ in st.items()) + f" ({k} minibatches{', stopped on KL' if stop else ''})", flush=True)
    if stop: break
secs = time.time() - t1
print(f"mj_ppo: {secs:.1f}s of training on {n} decisions ({secs/n/passes*1e5:.1f} s per 100k decisions per epoch)", flush=True)
name = a.name or os.path.splitext(os.path.basename(a.out))[0]
# One table row an iteration (mj-ppo.yml appends it to lab/mahjong/loop-log.md), the columns of hn_ppo.py's: means over every
# minibatch of every epoch run. Entropy falling fast or clip fraction past ~0.2 says the step was too big; KL is the drift from the rollout net.
# explained variance of the value head over the whole batch, in payment units: 1 is perfect, 0 no better than the mean
with torch.no_grad():
    vs = torch.cat([net(dense(feats, idx))[1] for idx in np.array_split(np.arange(n), max(1, n // 8192))]) * (retstd or 1.0)
ev = 1 - float(torch.var(RET - vs) / (torch.var(RET) + 1e-12))
print(f"mj_ppo: value explained variance {ev:.3f}" + (f", return std {retstd:.3f}" if a.retnorm else ""), flush=True)
k = total["k"]
print(f"| {name} | {time.strftime('%Y-%m-%d %H:%MZ', time.gmtime())} | {n} | {games} | {total['ent']/k:.3f} | {total['clipfrac']/k:.3f} | {total['kl']/k:.4f} | {total['v']/k:.4f} | {passes}{' (KL stop)' if stop else ''} | {ev:.3f} |")
if a.retnorm:
    with torch.no_grad(): net.value.weight *= retstd; net.value.bias *= retstd
h = [l.out_features for l in net.trunk]
json.dump({"name": name, "kind": "mj-mlp", "in": N_IN, "out": N_OUT, "h": h, "parent": prev.get("name"), "iter": prev.get("iter", 0) + 1,
           "decisions": prev.get("decisions", 0) + n, **({"retstd": retstd} if a.retnorm else {}), "trunk": [dump(l) for l in net.trunk], "policy": dump(net.policy), "value": dump(net.value)},
          open(a.out, "w"))
print(f"mj_ppo: wrote {a.out} ({os.path.getsize(a.out)} bytes)")

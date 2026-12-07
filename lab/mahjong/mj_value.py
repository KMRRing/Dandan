"""Mahjong afterstate value net (mj-data.mjs says what it is for): rows {d: 340 count digits, n: numbers, y: payment} from
one or more directories; an MLP with PReLU, Huber loss on payments in units of 64; 1/20 of rows held out (by hand seed is
not kept, so rows of one hand may straddle; the held-out read is for trend, the bench decides). Saves what mj-net.mjs reads.
usage: python3 lab/mahjong/mj_value.py <dir> [<dir>...] --out net.json [--h 256,256] [--epochs 8] [--init net.json]"""
import argparse, base64, json, os, sys, time
import numpy as np, torch, torch.nn as nn

ap = argparse.ArgumentParser()
ap.add_argument("dirs", nargs="+"); ap.add_argument("--out", required=True); ap.add_argument("--h", default="256,256")
ap.add_argument("--epochs", type=int, default=8); ap.add_argument("--lr", type=float, default=1e-3); ap.add_argument("--init", default="")
a = ap.parse_args()
torch.manual_seed(1); np.random.seed(1)
D, X, Y = [], [], []
for d in a.dirs:
    for root, _, files in os.walk(d):
        for f in files:
            if not f.endswith(".jsonl"): continue
            for l in open(os.path.join(root, f)):
                if not l.startswith('{"d"'): continue
                r = json.loads(l); D.append(r["d"]); X.append(r["n"]); Y.append(r["y"])
n = len(Y)
if not n: sys.exit("mj_value: no rows")
# digits stay bytes (a million rows of floats would not fit a GitHub runner); batches are widened as they are drawn
digits = torch.from_numpy(np.frombuffer("".join(D).encode(), dtype=np.uint8).reshape(n, -1) - 48); del D
nums = np.array(X, dtype=np.float32); mean, scale = nums.mean(0), nums.std(0) + 1e-6; del X
nums = torch.from_numpy((nums - mean) / scale); y = torch.tensor(Y, dtype=torch.float32)[:, None] / 64
width = digits.shape[1] + nums.shape[1]
x = lambda b: torch.cat([digits[b].float() / 4, nums[b]], 1)
perm = torch.randperm(n); held = perm[: n // 20]; train = perm[n // 20:]
dims = [width] + [int(h) for h in a.h.split(",")] + [1]
mods = []
for i in range(len(dims) - 1):
    mods.append(nn.Linear(dims[i], dims[i + 1]))
    if i < len(dims) - 2: mods.append(nn.PReLU())
net = nn.Sequential(*mods)
if a.init:
    j = json.load(open(a.init)); lin = [m for m in net if isinstance(m, nn.Linear)]
    with torch.no_grad():
        for m, l in zip(lin, j["layers"]):
            m.weight.copy_(torch.from_numpy(np.frombuffer(base64.b64decode(l["w"]), "<f4").copy()).view(l["out"], l["in"])); m.bias.copy_(torch.from_numpy(np.frombuffer(base64.b64decode(l["b"]), "<f4").copy()))
        for m, v in zip([m for m in net if isinstance(m, nn.PReLU)], j["prelu"]): m.weight.fill_(v)
opt = torch.optim.Adam(net.parameters(), lr=a.lr); loss = nn.HuberLoss(delta=1.0)
zero = (y[held] - y[train].mean()).abs().mean().item() * 64
print(f"mj_value: {n} rows, {width} inputs; held-out predict-the-mean error {zero:.2f} points", flush=True)
t0 = time.time()
for e in range(a.epochs):
    idx = train[torch.randperm(len(train))]
    for s in range(0, len(idx), 512):
        b = idx[s:s + 512]; l = loss(net(x(b)), y[b]); opt.zero_grad(); l.backward(); opt.step()
    with torch.no_grad(): err = (net(x(held)) - y[held]).abs().mean().item() * 64
    print(f"mj_value: epoch {e + 1}: held-out mean abs error {err:.2f} points ({time.time() - t0:.0f} s)", flush=True)
enc = lambda t: base64.b64encode(t.detach().numpy().astype("<f4").tobytes()).decode()
lin = [m for m in net if isinstance(m, nn.Linear)]
json.dump({"layers": [{"in": m.in_features, "out": m.out_features, "w": enc(m.weight), "b": enc(m.bias)} for m in lin],
           "prelu": [m.weight.item() for m in net if isinstance(m, nn.PReLU)], "mean": mean.tolist(), "scale": scale.tolist(), "rows": n}, open(a.out, "w"))

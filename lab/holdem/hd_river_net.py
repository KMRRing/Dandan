"""Hold'em's river net (Fable 2 Dec 20:05Z): a river spot in (board, pot, the stacks behind, both seats' ranges over the
1,326 hands), both seats' counterfactual values per hand out, pot-normalised. Trained on lab/holdem/hd-river-data.mjs
spots (exact DCFR solves); held-out error is the number that decides how much more data to make: mean absolute error,
pot-normalised and in big blinds, on 10% of spots held out.
Zero-sum as DeepStack did it, in the output layer: half the range-weighted sum of both seats' values is taken off both,
so r0.v0 + r1.v1 = 0 exactly. Suit symmetry: a spot with its suits permuted is the same spot under the rules (no human
knowledge), so each training spot is seen under a random one of the 24 permutations each epoch.
usage: python3 lab/holdem/hd_river_net.py <data.jsonl> [...] [--out net.json] [--h 512,512] [--epochs 200] [--lr 1e-3]"""
import argparse, base64, hashlib, itertools, json, os, random
import numpy as np, torch, torch.nn as nn

ap = argparse.ArgumentParser(); ap.add_argument("data", nargs="+"); ap.add_argument("--out", default="")
ap.add_argument("--h", default="512,512"); ap.add_argument("--epochs", type=int, default=200); ap.add_argument("--lr", type=float, default=1e-3)
ap.add_argument("--batch", type=int, default=64)
ap.add_argument("--frac", type=float, default=1.0, help="train on this share of the training spots (the data curve)")
ap.add_argument("--arch", default="flat", choices=["flat", "perhand"], help="flat: one MLP over everything; perhand: a context "
                "from board, pot and both ranges, then one small net shared by every hand (its cards, its range weights, the context)")
ap.add_argument("--ctx", type=int, default=256)
ap.add_argument("--teacher", default="", help="Fable 6 Dec 07:15Z: distil this perhand net (same inputs): train on its outputs instead of the targets, and read the error against both")
ap.add_argument("--held", type=int, default=0, help="hold out every spot whose board and pot hash to 0 mod this (Fable 4 Dec "
                "16:50Z: one fixed held-out set, the same across runs, never trained on); 0: a random 10%%")
ap.add_argument("--train-jobs", default="", help="comma list: train only on spots from these jobs' files (named <job>-part-…); "
                "held-out spots come from every file, so runs on less data are read on the same set")
ap.add_argument("--on-range", action="store_true", help="leave hands at or below 10^-3 of their seat's top range weight out of "
                "the loss (Fable 5 Dec 00:55Z: their equilibrium values are free, so fitting them may be fitting noise)")
ap.add_argument("--equity", action="store_true", help="add each hand's showdown equity against the other seat's range, "
                "for both seats (records' equity, hd-ranks.mjs; Fable 5 Dec 04:55Z): flat 2,652 more inputs, perhand 2 more a hand")
ap.add_argument("--hist", type=int, default=0, help="Fable 5 Dec 21:10Z: add to the context each seat's range mass in this many equal equity bins (needs --equity): the value of betting depends on the shape of both ranges, which per-hand equity alone doesn't carry")
ap.add_argument("--rank", action="store_true", help="add each hand's showdown rank on the board (records' rank, hd-ranks.mjs; "
                "Korbi 4 Dec) to the input: flat, as 1,326 more inputs; perhand, as one more input a hand")
a = ap.parse_args(); random.seed(1); np.random.seed(1); torch.manual_seed(1)

STACK, BB, N = 10000, 100, 1326
HANDS = [(i, j) for i in range(52) for j in range(i + 1, 52)]           # hd-river.mjs's order: deck pairs, i < j
INDEX = {h: k for k, h in enumerate(HANDS)}
# under a suit permutation p, card c -> (c & ~3) | p[c & 3]; hands map to hands (sorted)
PERMS = []
for p in itertools.permutations(range(4)):
    card = np.array([(c & ~3) | p[c & 3] for c in range(52)])
    hand = np.array([INDEX[tuple(sorted((card[i], card[j])))] for i, j in HANDS])
    PERMS.append((card, hand))

rows = [dict(json.loads(l), _file=os.path.basename(f)) for f in a.data for l in open(f) if l.startswith("{")]
random.shuffle(rows)
if a.held:
    fixed = lambda r: int(hashlib.md5(f"{r['board']}|{r['pot']}".encode()).hexdigest(), 16) % a.held == 0
    jobs = [j for j in a.train_jobs.split(",") if j]
    held = [r for r in rows if fixed(r)]
    rest = [r for r in rows if not fixed(r) and (not jobs or any(r["_file"].startswith(j + "-") for j in jobs))]
    rows = held + rest; cut = len(held)
else:
    cut = max(1, len(rows) // 10)

def tensors(rs, perm=None):
    """Inputs, targets (pot-normalised values) and masks (hands the board leaves), under suit permutation `perm`."""
    X, Y, R, M, P = [], [], [], [], []
    for r in rs:
        card, hand = PERMS[random.randrange(24)] if perm == "random" else PERMS[0]
        board = np.zeros(52, np.float32); board[card[r["board"]]] = 1
        rng = np.zeros((2, N), np.float32); val = np.zeros((2, N), np.float32)
        for s in (0, 1):
            rng[s, hand] = r["ranges"][s]; val[s, hand] = np.array(r["values"][s]) / r["pot"]
        live = np.ones(N, np.float32); live[[k for k, (i, j) in enumerate(HANDS) if board[i] or board[j]]] = 0
        own = []                                                        # per-hand derived inputs, blocks of N, permuted with the hands
        if a.rank: rk = np.zeros(N, np.float32); rk[hand] = r["rank"]; own.append(rk)
        if a.equity:
            for s in (0, 1): eq = np.zeros(N, np.float32); eq[hand] = r["equity"][s]; own.append(eq)
        hist = [np.histogram(own[-2 + s], bins=a.hist, range=(0, 1), weights=rng[s])[0].astype(np.float32) for s in (0, 1)] if a.hist else []
        X.append(np.concatenate([board, [r["pot"] / STACK, r["behind"] / STACK], rng.ravel()] + own + hist))
        Y.append(val.ravel()); R.append(rng.ravel()); M.append(np.concatenate([live, live])); P.append(r["pot"])
    t = lambda v: torch.tensor(np.array(v), dtype=torch.float32)
    return t(X), t(Y), t(R), t(M), t(P)

OWN = (1 if a.rank else 0) + (2 if a.equity else 0)               # per-hand derived inputs: rank, the two equities
assert not a.hist or a.equity, "--hist bins the equities: give --equity"
SPOT = 52 + 2 + 2 * N + OWN * N + 2 * a.hist                    # the context's input: board, pot, behind, ranges, per-hand blocks, histograms

class Net(nn.Module):
    def __init__(self, dims):
        super().__init__()
        mods = []
        for i in range(len(dims) - 1):
            mods.append(nn.Linear(dims[i], dims[i + 1]))
            if i < len(dims) - 2: mods.append(nn.PReLU())
        self.body = nn.Sequential(*mods)
    def forward(self, x, r):
        v = self.body(x)
        e = 0.5 * (r * v).sum(1, keepdim=True)                       # the zero-sum violation, taken off both seats
        return v - e

class PerHand(nn.Module):
    """Fable 3 Dec 00:15Z: weights shared across hands, so 1,326 hands teach one small net. Context c from the spot; each
    hand's value for both seats from its own two cards (52 multi-hot), its weight in each range, and c."""
    def __init__(self, ctx, hid):
        super().__init__()
        self.ctx = nn.Sequential(nn.Linear(SPOT, hid), nn.PReLU(), nn.Linear(hid, ctx), nn.PReLU())
        self.hand = nn.Sequential(nn.Linear(52 + 2 + OWN + ctx, hid), nn.PReLU(), nn.Linear(hid, hid), nn.PReLU(), nn.Linear(hid, 2))
        cards = torch.zeros(N, 52)
        for k, (i, j) in enumerate(HANDS): cards[k, i] = cards[k, j] = 1
        self.register_buffer("cards", cards)
    def forward(self, x, r):
        B, c = x.shape[0], self.ctx(x)
        rr = x[:, 54:54 + 2 * N].view(B, 2, N).transpose(1, 2)        # each hand's weight in each range
        own = [x[:, 54 + 2 * N:54 + (2 + OWN) * N].view(B, OWN, N).transpose(1, 2)] if OWN else []   # its rank and equities
        h = torch.cat([self.cards.expand(B, N, 52), rr, *own, c[:, None, :].expand(B, N, c.shape[1])], 2)
        v = self.hand(h).transpose(1, 2).reshape(B, 2 * N)
        return v - 0.5 * (r * v).sum(1, keepdim=True)

hx, hy, hr, hm, hp = tensors(rows[:cut])
dims = [SPOT] + [int(h) for h in a.h.split(",")] + [2 * N]
net = Net(dims) if a.arch == "flat" else PerHand(a.ctx, int(a.h.split(",")[0])); opt = torch.optim.Adam(net.parameters(), lr=a.lr); sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, a.epochs)
train = rows[cut:][: max(1, round(len(rows[cut:]) * a.frac))]
teacher = None
if a.teacher:
    j = json.load(open(a.teacher)); assert j["arch"] == "perhand" and j["dims"][0] == SPOT, "the teacher must be a perhand net on the same inputs"
    teacher = PerHand(j["layers"][1]["out"], j["layers"][0]["out"]).eval()
    unpack = lambda b, *shape: torch.from_numpy(np.frombuffer(base64.b64decode(b), "<f4").copy()).view(*shape)
    with torch.no_grad():
        for m, l in zip([m for m in teacher.modules() if isinstance(m, nn.Linear)], j["layers"]): m.weight.copy_(unpack(l["w"], l["out"], l["in"])); m.bias.copy_(unpack(l["b"], l["out"]))
        for m, v in zip([m for m in teacher.modules() if isinstance(m, nn.PReLU)], j["prelu"]): m.weight.fill_(v)
zero = ((hy.abs() * hm).sum() / hm.sum()).item(), ((hy.abs() * hm * hp[:, None] / BB).sum() / hm.sum()).item()
print(f"hd_river_net: {len(rows)} spots, {len(train)} to train (x24 suit permutations), {cut} held out; {a.arch} net, {sum(p.numel() for p in net.parameters()):,} weights; "
      f"predicting zero would be off by {zero[0]:.4f} pot ({zero[1]:.3f} bb) on the held-out spots", flush=True)

def err(x, y, r, m, p):
    """Mean absolute error over live hands: pot-normalised, and in big blinds."""
    with torch.no_grad():
        d = (net(x, r) - y).abs() * m
        pn = d.sum() / m.sum()
        bb = ((d * p[:, None] / BB).sum() / m.sum())
    return pn.item(), bb.item()

for e in range(a.epochs):
    random.shuffle(train)
    for s in range(0, len(train), a.batch):
        x, y, r, m, _ = tensors(train[s:s + a.batch], "random")
        if a.on_range:
            w = r.view(-1, 2, N); m = m * ((w / w.amax(2, keepdim=True).clamp_min(1e-30)).reshape(-1, 2 * N) > 1e-3).float()
        if teacher is not None:
            with torch.no_grad(): y = teacher(x, r)
        loss = ((net(x, r) - y).abs() * m).sum() / m.sum().clamp_min(1)
        opt.zero_grad(); loss.backward(); opt.step()
    sched.step()
    if (e + 1) % max(1, a.epochs // 10) == 0:
        h = err(hx, hy, hr, hm, hp); tr = err(*tensors(train[:cut * 2]))
        print(f"hd_river_net: epoch {e + 1}: held out {h[0]:.4f} pot ({h[1]:.3f} bb), train {tr[0]:.4f} pot ({tr[1]:.3f} bb)", flush=True)

h = err(hx, hy, hr, hm, hp)
# where the error sits (Fable 4 Dec 20:55Z): a hand the seat almost never holds has a free equilibrium value, as at Liar's
# Dice's cuts, so the error is also read weighted by each hand's weight in its own seat's range, and only on hands with
# weight above 10^-3 of the seat's top hand; zero's error the same ways beside it
with torch.no_grad():
    w = hr.view(-1, 2, N) / hr.view(-1, 2, N).amax(2, keepdim=True).clamp_min(1e-30); w = w.reshape(-1, 2 * N) * hm
    on = (w > 1e-3).float()
    d, z = (net(hx, hr) - hy).abs(), hy.abs()
    split = {"weightedPot": (d * w).sum() / w.sum(), "zeroWeightedPot": (z * w).sum() / w.sum(),
             "onRangePot": (d * on).sum() / on.sum(), "zeroOnRangePot": (z * on).sum() / on.sum(), "onRangeShare": on.sum() / hm.sum(),
             "offRangePot": (d * (hm - on)).sum() / (hm - on).sum().clamp_min(1)}
    if teacher is not None:                                             # the student against its teacher, and the teacher against the targets
        t = teacher(hx, hr); split["vsTeacherWeightedPot"] = ((net(hx, hr) - t).abs() * w).sum() / w.sum(); split["teacherWeightedPot"] = ((t - hy).abs() * w).sum() / w.sum()
    split = {k: round(v.item(), 5) for k, v in split.items()}
    # by pot (Fable 5 Dec 21:10Z: where the bias sits). Every spot starts 100 bb deep, so stack-to-pot is (100 - pot/2) / pot,
    # a function of the pot: one breakdown serves both
    bins = {"2-6bb": (2, 6), "6-16bb": (6, 16), "16-45bb": (16, 45), "45-100bb": (45, 101)}
    split["byPot"] = {k: [round(((d * w)[sel].sum() / w[sel].sum()).item(), 5), round(((z * w)[sel].sum() / w[sel].sum()).item(), 5), int(sel.sum())]
                      for k, (lo, hi) in bins.items() for sel in [(hp / BB >= lo) & (hp / BB < hi)] if sel.any()}
print(json.dumps({"spots": len(rows), "trained": len(train), "heldOut": cut, "heldOutPot": round(h[0], 5), "heldOutBB": round(h[1], 4), "zeroPot": round(zero[0], 5), "zeroBB": round(zero[1], 4), **split}))
if a.out:
    packed = lambda t: base64.b64encode(t.detach().flatten().numpy().astype("<f4").tobytes()).decode()
    layers = [m for m in net.modules() if isinstance(m, nn.Linear)]
    json.dump({"kind": "hd-river", "dims": dims, "layers": [{"w": packed(l.weight), "b": packed(l.bias), "in": l.in_features, "out": l.out_features} for l in layers],
               "arch": a.arch, "hist": a.hist, "prelu": [m.weight.item() for m in net.modules() if isinstance(m, nn.PReLU)], "heldOut": h}, open(a.out, "w"))

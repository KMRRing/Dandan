"""Hold'em leaf server for depth-limited re-solves (hd-turn-solve.mjs; Fable 6 Dec 07:15Z, the CPU route): values a batch of
a street's cut leaves with a pre-card net saved by hd_river_net.py (flat or perhand). Lines on stdin, a line back for each:
  {"kind": "board", "board": [4 cards], "rank": [1326], "scores": [[1326] a river card, -1 for a dead hand], "hist": bins}
      sets the board: each hand's turn rank, and the river's summed win-minus-loss and count matrices over the river cards,
      so a leaf's exact over-the-river equity against any range is two matrix products
  {"kind": "eval", "n": L, "x": base64 float32 [L][2 + 2 * 1326]: pot, behind, both ranges}
      -> base64 float32 [L][2][1326]: each seat's values per hand, a fraction of the pot, for the other's range normalised.
      An all-in leaf (nothing behind) is valued exactly: the mean showdown over the river cards.
usage: python3 lab/holdem/hd_leaf.py <net.json>"""
import base64, json, sys
import numpy as np, torch, torch.nn as nn

torch.set_num_threads(1)
N, STACK = 1326, 10000
HANDS = [(i, j) for i in range(52) for j in range(i + 1, 52)]
CARDS = torch.zeros(N, 52)
for k, (i, j) in enumerate(HANDS): CARDS[k, i] = CARDS[k, j] = 1
APART = (CARDS @ CARDS.T == 0).float()                                  # pairs of hands sharing no card

def load(path):
    """A net from hd_river_net.py's JSON: flat (one MLP over the spot) or perhand (context, then a net per hand)."""
    j = json.load(open(path))
    unpack = lambda b, *shape: torch.from_numpy(np.frombuffer(base64.b64decode(b), "<f4").copy()).view(*shape)
    lin = []
    for l in j["layers"]:
        m = nn.Linear(l["in"], l["out"]); m.weight.data = unpack(l["w"], l["out"], l["in"]); m.bias.data = unpack(l["b"], l["out"]); lin.append(m)
    act = []
    for v in j["prelu"]:
        p = nn.PReLU(); p.weight.data.fill_(v); act.append(p)
    hist = j.get("hist", 0); own = (j["dims"][0] - 54 - 2 * N - 2 * hist) // N
    if j["arch"] == "flat":
        body = nn.Sequential(*[m for pair in zip(lin, act + [None]) for m in pair if m is not None])
        f = lambda x: body(x)
    else:
        ctx, hand = nn.Sequential(lin[0], act[0], lin[1], act[1]), nn.Sequential(lin[2], act[2], lin[3], act[3], lin[4])
        def f(x):
            B, c = x.shape[0], ctx(x)
            rr = x[:, 54:54 + 2 * N].view(B, 2, N).transpose(1, 2)
            o = [x[:, 54 + 2 * N:54 + (2 + own) * N].view(B, own, N).transpose(1, 2)] if own else []
            return hand(torch.cat([CARDS.expand(B, N, 52), rr, *o, c[:, None, :].expand(B, N, c.shape[1])], 2)).transpose(1, 2).reshape(B, 2 * N)
    def forward(x):
        r = x[:, 54:54 + 2 * N]; v = f(x)
        return v - 0.5 * (r * v).sum(1, keepdim=True)
    return forward, own, hist

net, own, HB = load(sys.argv[1])
board = None
for line in sys.stdin:
    m = json.loads(line)
    if m["kind"] == "board":
        board = torch.zeros(52); board[m["board"]] = 1
        rank = torch.tensor(m["rank"], dtype=torch.float32)
        Wn, Wa = torch.zeros(N, N), torch.zeros(N, N)
        for sc in m["scores"]:
            s = torch.tensor(sc, dtype=torch.float32); ok = (s >= 0).float()
            pair = APART * ok[:, None] * ok[None, :]
            Wn += torch.sign(s[:, None] - s[None, :]) * pair; Wa += pair
        live = torch.tensor([0.0 if board[i] or board[j] else 1.0 for i, j in HANDS])
        continue
    L = m["n"]
    x = torch.from_numpy(np.frombuffer(base64.b64decode(m["x"]), "<f4").copy()).view(L, 2 + 2 * N)
    pot, behind, r = x[:, 0], x[:, 1], x[:, 2:].view(L, 2, N)
    r = r / r.sum(2, keepdim=True).clamp_min(1e-30)
    with torch.no_grad():
        net_w = [r[:, 1 - s] @ Wn.T for s in (0, 1)]                    # Σ over the river cards, against the other seat's range
        all_w = [r[:, 1 - s] @ Wa.T for s in (0, 1)]
        eq = [torch.where(all_w[s] > 0, 0.5 + 0.5 * net_w[s] / all_w[s].clamp_min(1e-30), torch.full_like(all_w[s], 0.5)) * live for s in (0, 1)]
        blocks = ([rank.expand(L, N)] if own in (1, 3) else []) + (eq if own >= 2 else [])
        hist = [torch.stack([torch.bincount(torch.clamp((eq[s][i] * HB).long(), max=HB - 1), weights=r[i, s], minlength=HB) for i in range(L)]) for s in (0, 1)] if HB else []
        inp = torch.cat([board.expand(L, 52), (pot / STACK)[:, None], (behind / STACK)[:, None], r.reshape(L, 2 * N), *blocks, *hist], 1)
        v = net(inp).view(L, 2, N)
        allin = behind <= 0                                             # no betting left: the mean showdown over the river, exactly
        if allin.any():
            for s in (0, 1): v[allin, s] = net_w[s][allin] / 88     # a pair of hands meets 44 river cards; a fraction of the pot (2 x put)
    sys.stdout.write(base64.b64encode(v.numpy().astype("<f4").tobytes()).decode() + "\n"); sys.stdout.flush()

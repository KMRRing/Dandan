"""Hold'em turn targets through the river net (Fable 5 Dec 11:00Z; hd-turn-data.mjs says how): reads hd-turn-data.mjs's
spots from stdin, runs a river net saved by hd_river_net.py (perhand) over each spot's river cards in one batch, and writes
turn records in hd-river-data.mjs's format (board, pot, behind, ranges, values in chips) with rank and equity, so
hd_river_net.py trains the turn net unchanged.
usage: node lab/holdem/hd-turn-data.mjs <shard> <spots> <seed> | python3 lab/holdem/hd_turn_eval.py <river net.json> <out.jsonl>"""
import base64, json, sys, time
import numpy as np, torch, torch.nn as nn

torch.set_num_threads(1)
N, STACK = 1326, 10000
HANDS = [(i, j) for i in range(52) for j in range(i + 1, 52)]
CARDS = torch.zeros(N, 52)
for k, (i, j) in enumerate(HANDS): CARDS[k, i] = CARDS[k, j] = 1
HOLDS = CARDS.T.bool()                                                  # [52][1326]: the hands holding each card

def river_net(path):
    """The perhand river net from its JSON: context from the spot, then one small net per hand."""
    j = json.load(open(path))
    assert j.get("arch") == "perhand", "hd_turn_eval.py reads perhand river nets"
    unpack = lambda s, *shape: torch.from_numpy(np.frombuffer(base64.b64decode(s), "<f4").copy()).view(*shape)
    lin = []
    for l in j["layers"]:
        m = nn.Linear(l["in"], l["out"]); m.weight.data = unpack(l["w"], l["out"], l["in"]); m.bias.data = unpack(l["b"], l["out"]); lin.append(m)
    act = []
    for a in j["prelu"]:
        p = nn.PReLU(); p.weight.data.fill_(a); act.append(p)
    ctx = nn.Sequential(lin[0], act[0], lin[1], act[1]); hand = nn.Sequential(lin[2], act[2], lin[3], act[3], lin[4])
    own = (j["dims"][0] - 54 - 2 * N - 2 * j.get("hist", 0)) // N      # derived per-hand blocks: rank, then both equities
    def forward(x, r):
        B, c = x.shape[0], ctx(x)
        rr = x[:, 54:54 + 2 * N].view(B, 2, N).transpose(1, 2)
        o = [x[:, 54 + 2 * N:54 + (2 + own) * N].view(B, own, N).transpose(1, 2)] if own else []
        h = torch.cat([CARDS.expand(B, N, 52), rr, *o, c[:, None, :].expand(B, N, c.shape[1])], 2)
        v = hand(h).transpose(1, 2).reshape(B, 2 * N)
        return v - 0.5 * (r * v).sum(1, keepdim=True)
    return forward, own, j.get("hist", 0)

net, own, HB = river_net(sys.argv[1])
blocks = {3: [2, 3, 4], 2: [3, 4], 1: [2], 0: []}[own]                  # which of the [rank, eq0, eq1] inputs the net takes
out = open(sys.argv[2], "w")
lines = iter(sys.stdin)
for head in lines:
    t0 = time.time()
    spot = json.loads(head)
    buf = torch.from_numpy(np.frombuffer(base64.b64decode(next(lines).strip()), "<f4").copy()).view(-1, 5, N)
    cards, C = spot["cards"], buf.shape[0]
    board = torch.zeros(C, 52)
    board[:, spot["board"]] = 1; board[torch.arange(C), cards] = 1
    pb = torch.tensor([[spot["pot"] / STACK, spot["behind"] / STACK]]).expand(C, 2)
    r = buf[:, :2].reshape(C, 2 * N)
    # each seat's range mass in HB equity bins on that river card (hd_river_net.py --hist), from the same inputs
    hist = [torch.stack([torch.bincount(torch.clamp((buf[c, 3 + s] * HB).long(), max=HB - 1), weights=buf[c, s], minlength=HB) for c in range(C)]) for s in (0, 1)] if HB else []
    x = torch.cat([board, pb, r, buf[:, blocks].reshape(C, len(blocks) * N), *hist], 1)
    with torch.no_grad(): v = net(x, r).view(C, 2, N)                    # pot-normalised, at the renormalised ranges
    m = torch.tensor(spot["m"]).T                                       # [C][2]: each seat's mass the card leaves
    keep = ~HOLDS[cards]                                                # [C][N]: hands that don't hold the card
    turn = torch.stack([(v[:, s] * m[:, 1 - s, None] * keep).sum(0) / 44 for s in (0, 1)])
    values = (turn * spot["pot"]).numpy()
    onboard = [k for k, (i, j) in enumerate(HANDS) if i in spot["board"] or j in spot["board"]]
    values[:, onboard] = 0
    out.write(json.dumps({"board": spot["board"], "pot": spot["pot"], "behind": spot["behind"], "ranges": spot["ranges"],
                          "values": [[float(f"{x:.6g}") for x in values[s]] for s in (0, 1)], "rank": spot["rank"], "equity": spot["equity"],
                          "s": round(time.time() - t0, 2)}) + "\n")
    out.flush()

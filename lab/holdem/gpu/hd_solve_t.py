"""Hold'em's river solver on the graphics card (Fable 7 Dec 2026, step 1 of Hold'em on the A30): hd-river.mjs's DCFR with the
same tree and the same updates, as tensor maths, so a whole tree level, and a batch of boards, moves at once. hd_solve_check.py
checks it against the JS solver (values within 0.001 bb, the chosen move in at least 99% of hands) before it makes any data.

The tree is flattened by depth: acting nodes, and edges (one per action) each leading to an acting node or a terminal. A pass
for traverser `me` is the JS's recursive pass done level by level, which gives the same numbers because every strategy in a
pass is read before any regret of that pass is written (the JS updates a node only after visiting its children, whose
strategies don't depend on it):
  1. every node's strategy from its regrets (regret matching);
  2. both seats' reaches, root to leaves;
  3. every terminal's value for `me` at once, against the other seat's reach there;
  4. values back up, leaves to root; then `me`'s nodes take their regret and average updates (DCFR, as hd-river.mjs).
Per-hand rows are [.., B, H]: B boards sharing one tree (one pot), H = the 1,081 hands a board leaves, in hd-river.mjs's order.
Fold values are hd-river.mjs's meet() (totals less the two cards each hand blocks); a showdown is a product with each board's
win-minus-loss matrix, which is what a card does fastest. Regrets and strategy sums are kept in float32, as the JS keeps them; the rest is float64.
"""
import torch

F64, F32 = torch.float64, torch.float32


def grid(lo, hi, points):
    """hd-river.mjs's grid(): `points` log-spaced whole-chip raise-tos from lo to hi, both ends kept (JS rounding)."""
    if lo >= hi:
        return [hi]
    out = {lo, hi}
    for k in range(1, points - 1):
        out.add(int(lo * (hi / lo) ** (k / (points - 1)) + 0.5))
    return sorted(out)


def taper(k):
    return [16, 8, 4][k] if k < 3 else 2


def river_tree(pot, behind, big=100):
    """hd-river.mjs's riverTree() from the river's opening, raises on hd-river-data.mjs's grid (16, 8, 4, then 2 sizes)."""
    base = pot / 2

    def node(bets, bet, raise_, acted, p, k):
        o, to_call = 1 - p, bet - bets[p]
        n = {"p": p, "acts": [], "kids": []}
        put = [base + bets[0], base + bets[1]]
        if to_call > 0:
            n["acts"].append("fold"); n["kids"].append({"kind": "fold", "loser": p, "put": put})
        nb = list(bets); nb[p] = min(bet, behind)
        if to_call > 0 or acted[o]:
            n["acts"].append("call" if to_call else "check"); n["kids"].append({"kind": "show", "put": [base + nb[0], base + nb[1]]})
        else:
            a = list(acted); a[p] = True
            n["acts"].append("check"); n["kids"].append(node(nb, bet, raise_, a, o, k))
        if behind > bet and bets[o] < behind:
            for to in grid(min(behind, bet + raise_), behind, taper(k)):
                b = list(bets); b[p] = to; a = [False, False]; a[p] = True
                n["acts"].append(to); n["kids"].append(node(b, to, max(raise_, to - bet), a, o, k + 1))
        return n

    return node([0, 0], 0, big, [False, False], 0, 0)


class Boards:
    """What B boards fix for fold and showdown values: scores [B, H] (higher wins) and card [H, 2], each hand's two cards among
    the 47 unseen (the same for every board). A showdown is one batched product with W [B, H, H], +1 where my hand beats
    yours, -1 where it loses, 0 for a tie or hands sharing a card (8 MB a board, float64); a fold sums by card, as meet() does."""

    def __init__(self, scores, card, device):
        self.B, self.H = scores.shape
        self.dev, self.card = device, card.to(device)
        c = self.card
        meets = ~((c[:, None, 0] == c[None, :, 0]) | (c[:, None, 0] == c[None, :, 1]) | (c[:, None, 1] == c[None, :, 0]) | (c[:, None, 1] == c[None, :, 1]))
        sc = scores.to(device)
        self.W = (torch.sign(sc[:, :, None] - sc[:, None, :]).to(F64) * meets.to(F64))      # [B, H(mine), H(yours)]

    def fold(self, r):
        """r [X, B, H] -> Σ of r over the other's hands that can meet each of mine, [X, B, H]."""
        X = r.shape[0]
        cs = torch.zeros(X, self.B, 47, dtype=F64, device=self.dev)
        cs.scatter_add_(2, self.card[:, 0].expand(X, self.B, -1), r)
        cs.scatter_add_(2, self.card[:, 1].expand(X, self.B, -1), r)
        return r.sum(2, keepdim=True) - cs[..., self.card[:, 0]] - cs[..., self.card[:, 1]] + r

    def show(self, r):
        """r [X, B, H] -> Σ over the other's hands that can meet mine, +r where mine wins, -r where it loses, [X, B, H]."""
        return torch.einsum("xby,bhy->xbh", r, self.W)


class Solver:
    """DCFR over one tree for B boards. run(rs, t0, t1); values(me, r) at the root on the average strategies; average();
    exploitability(rs); converge(rs, bar). `floor`: hd-river.mjs's regret floor (a regret at or under it counts as none)."""

    def __init__(self, tree, boards, device, floor=0.0, store=F32):
        self.bd, self.dev, self.floor, self.store = boards, device, floor, store
        nodes, terms, edges = [], [], []                                 # edges: (parent, kid kind, kid index, depth)

        def walk(n, depth):
            i = len(nodes); nodes.append((n["p"], depth))
            for kid in n["kids"]:
                if "acts" in kid:
                    edges.append((i, 0, walk(kid, depth + 1), depth))
                else:
                    terms.append(kid); edges.append((i, 1, len(terms) - 1, depth))
            return i
        walk(tree, 0)
        # edges in node order, each node's edges together (the order of its acts)
        edges.sort(key=lambda e: e[0])
        t = lambda xs: torch.tensor(xs, device=device)
        self.N, self.E = len(nodes), len(edges)
        self.p = t([p for p, _ in nodes])
        self.parent = t([e[0] for e in edges])
        self.isterm = t([e[1] == 1 for e in edges])
        self.kid = t([e[2] for e in edges])
        self.acts = torch.zeros(self.N, dtype=torch.long, device=device).index_add_(0, self.parent, torch.ones(self.E, dtype=torch.long, device=device))
        depth = [e[3] for e in edges]
        self.levels = [t([k for k in range(self.E) if depth[k] == d]) for d in range(max(depth) + 1)]
        self.term_edge = t([k for k in range(self.E) if edges[k][1] == 1])
        tk = [terms[edges[k][2]] for k in range(self.E) if edges[k][1] == 1]
        self.fold_at = t([j for j, x in enumerate(tk) if x["kind"] == "fold"])
        self.show_at = t([j for j, x in enumerate(tk) if x["kind"] == "show"])
        # each terminal's stake for each traverser: fold, ± the loser's put; showdown, the other's put
        self.amt = torch.tensor([[(-1 if x["loser"] == me else 1) * x["put"][x["loser"]] if x["kind"] == "fold" else x["put"][1 - me]
                                  for x in tk] for me in (0, 1)], dtype=F64, device=device)
        self.edge_node = torch.where(self.isterm, torch.zeros_like(self.kid), self.kid)   # an acting kid's node index
        B, H = boards.B, boards.H
        self.reg = torch.zeros(self.E, B, H, dtype=store, device=device)     # float32 as the JS keeps them; float64 to check
        self.sum = torch.zeros(self.E, B, H, dtype=store, device=device)

    def strategy(self, src):
        """Regret matching per node, [E, B, H] float64 (from the regrets, or the average from the sums)."""
        x = src.to(F64)
        pos = torch.where(x > self.floor, x, torch.zeros_like(x))                    # floor 0: max(0, x), as the JS
        tot = torch.zeros(self.N, *pos.shape[1:], dtype=F64, device=self.dev).index_add_(0, self.parent, pos)[self.parent]
        uni = (1.0 / self.acts[self.parent].to(F64)).view(-1, 1, 1)
        return torch.where(tot > 0, pos / torch.where(tot > 0, tot, torch.ones_like(tot)), uni.expand_as(pos))

    def pass_values(self, s, me, rs):
        """Reaches down and values up for traverser `me` under strategy s. Returns (edge values, node values, node reaches)."""
        B, H = self.bd.B, self.bd.H
        R = torch.zeros(2, self.N, B, H, dtype=F64, device=self.dev)    # each seat's reach at each acting node
        R[0, 0], R[1, 0] = rs[0], rs[1]
        Re = torch.zeros(2, self.E, B, H, dtype=F64, device=self.dev)   # ... at each edge's kid
        for lv in self.levels:
            par = self.parent[lv]
            actor = self.p[par].view(-1, 1, 1)
            for seat in (0, 1):
                r = R[seat, par]
                Re[seat, lv] = torch.where(actor == seat, r * s[lv], r)
            act = lv[~self.isterm[lv]]
            if len(act):
                R[:, self.edge_node[act]] = Re[:, act]
        Ve = torch.zeros(self.E, B, H, dtype=F64, device=self.dev)
        opp = Re[1 - me, self.term_edge]
        tv = torch.empty_like(opp)
        if len(self.fold_at): tv[self.fold_at] = self.bd.fold(opp[self.fold_at])
        if len(self.show_at): tv[self.show_at] = self.bd.show(opp[self.show_at])
        Ve[self.term_edge] = tv * self.amt[me].view(-1, 1, 1)
        Vn = torch.zeros(self.N, B, H, dtype=F64, device=self.dev)
        for lv in reversed(self.levels):
            act = lv[~self.isterm[lv]]
            if len(act):
                Ve[act] = Vn[self.edge_node[act]]
            par = self.parent[lv]
            mine = (self.p[par] == me).view(-1, 1, 1)
            Vn.index_add_(0, par, torch.where(mine, s[lv] * Ve[lv], Ve[lv]))
        return Ve, Vn, R

    def best_response(self, me, r):
        """`me`'s best-response values at the root against the other's average strategy and reach r: [B, H]."""
        s = self.strategy(self.sum)
        B, H = self.bd.B, self.bd.H
        Ro = torch.zeros(self.N, B, H, dtype=F64, device=self.dev); Ro[0] = r
        Re = torch.zeros(self.E, B, H, dtype=F64, device=self.dev)
        for lv in self.levels:
            par = self.parent[lv]
            Re[lv] = torch.where((self.p[par] != me).view(-1, 1, 1), Ro[par] * s[lv], Ro[par])
            act = lv[~self.isterm[lv]]
            if len(act):
                Ro[self.edge_node[act]] = Re[act]
        Ve = torch.zeros(self.E, B, H, dtype=F64, device=self.dev)
        opp = Re[self.term_edge]
        tv = torch.empty_like(opp)
        if len(self.fold_at): tv[self.fold_at] = self.bd.fold(opp[self.fold_at])
        if len(self.show_at): tv[self.show_at] = self.bd.show(opp[self.show_at])
        Ve[self.term_edge] = tv * self.amt[me].view(-1, 1, 1)
        Vn = torch.zeros(self.N, B, H, dtype=F64, device=self.dev)
        best = torch.full((self.N, B, H), -float("inf"), dtype=F64, device=self.dev)
        for lv in reversed(self.levels):
            act = lv[~self.isterm[lv]]
            if len(act):
                Ve[act] = torch.where((self.p[self.edge_node[act]] == me).view(-1, 1, 1), best[self.edge_node[act]], Vn[self.edge_node[act]])
            par = self.parent[lv]
            mine = self.p[par] == me
            if mine.any():
                best.index_reduce_(0, par[mine], Ve[lv[mine]], "amax", include_self=True)
            if (~mine).any():
                Vn.index_add_(0, par[~mine], Ve[lv[~mine]])
        return best[0] if int(self.p[0]) == me else Vn[0]

    def exploitability(self, rs):
        """Each seat's best-response gain, chips a hand per pair of hands that can meet, and their mean (as hd-river.mjs)."""
        out = []
        for me in (0, 1):
            v = self.best_response(me, rs[1 - me])
            num = (rs[me] * v).sum(1)
            den = (rs[me] * self.bd.fold(rs[1 - me].unsqueeze(0))[0]).sum(1)
            out.append(num / den)
        return out, (out[0] + out[1]) / 2

    def converge(self, rs, bar, step=50, most=3000):
        """Passes in steps of `step` until every board's exploitability is under `bar` chips (as hd-river.mjs's converge)."""
        t = 0
        while True:
            self.run(rs, t + 1, t + step); t += step
            _, e = self.exploitability(rs)
            if bool((e < bar).all()) or t >= most:
                return t, e

    def run(self, rs, t0, t1):
        for t in range(t0, t1 + 1):
            for me in (0, 1):
                s = self.strategy(self.reg)
                Ve, Vn, R = self.pass_values(s, me, rs)
                e = (self.p[self.parent] == me).nonzero().squeeze(1)
                par = self.parent[e]
                up, avg = t ** 1.5 / (t ** 1.5 + 1), (t / (t + 1)) ** 2
                reg = self.reg[e].to(F64)
                self.reg[e] = (reg * torch.where(reg > 0, torch.full_like(reg, up), torch.full_like(reg, 0.5)) + Ve[e] - Vn[par]).to(self.store)
                self.sum[e] = (self.sum[e].to(F64) * avg + R[me, par] * s[e]).to(self.store)

    def values(self, me, r):
        """Values for `me` at the root with both on their average strategies, against the other's reach r: [B, H]."""
        rs = [r, r]                                                         # `me`'s own reach doesn't enter its values
        return self.pass_values(self.strategy(self.sum), me, rs)[1][0]

    def average(self):
        """The root's average strategy, [A, B, H]."""
        return self.strategy(self.sum)[self.parent == 0]

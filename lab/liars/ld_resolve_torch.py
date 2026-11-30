"""Liar's Dice's depth-2 re-solve in torch (Fable 30 Nov 01:05Z): the same CFR+ as ld-engine.mjs solveSubgame with the
gadget and Modicum's leaves, written as batched products so 5×5 (252 hands a seat, about 4,600 cut nodes at the opening)
runs on the GPU runner, and on CPU for checks. Matrices are stored once per public state (a cut's four continuations
are shared by every history reaching it). This version is the reference port: it still walks the cut nodes one by one,
and matches the JS solver to the dump's rounding (1.6e-7 at 2v1, 30 Nov). The batched form, one product per public state
over all of its cut nodes' ranges a pass, is the next step for 5×5.
Input: ld-dump.mjs's file. Checked against the JS answers in it.
usage: python3 lab/liars/ld_resolve_torch.py <dump.json> [--device cuda] [--passes 30] [--repeat 1]"""
import argparse, json, time
import torch

ap = argparse.ArgumentParser(); ap.add_argument("dump"); ap.add_argument("--device", default="cpu")
ap.add_argument("--passes", type=int, default=0); ap.add_argument("--repeat", type=int, default=1)
a = ap.parse_args(); dev = torch.device(a.device); D = torch.float64 if a.device == "cpu" else torch.float32
J = json.load(open(a.dump)); n0, n1 = J["n"]; p = [torch.tensor(x, dtype=D, device=dev) for x in J["p"]]; C = J["choices"]

def resolve(d, passes):
    me, opp = d["me"], 1 - d["me"]; nm, no = (n0, n1) if me == 0 else (n1, n0)
    sign = 1.0 if me == 0 else -1.0
    # matrices as the searcher's payoff [its hand, the opponent's hand]
    def mine(M): M = torch.tensor(M, dtype=D, device=dev).view(n0, n1); return sign * (M if me == 0 else M.t())
    L = torch.stack([mine(M) for M in d["leaves"]]) if d["leaves"] else torch.zeros(0, nm, no, dtype=D, device=dev)
    S = torch.stack([torch.stack([mine(M) for M in st]) for st in d["states"]]) if d["states"] else torch.zeros(0, C, nm, no, dtype=D, device=dev)
    pm, po = p[me], p[opp]
    rm0 = torch.tensor(d["ranges"][me], dtype=D, device=dev); ro0 = torch.tensor(d["ranges"][opp], dtype=D, device=dev)
    shape = d["shape"]; A = len(shape)
    # the opponent's nodes (root children that aren't leaves), their actions, and which are leaves or cuts
    kids = [(i, s["node"]) for i, s in enumerate(shape) if "node" in s]
    Rr, Sr = torch.zeros(nm, A, dtype=D, device=dev), torch.zeros(nm, A, dtype=D, device=dev)                 # root: searcher
    Ro = [torch.zeros(no, len(acts), dtype=D, device=dev) for _, acts in kids]; So = [torch.zeros_like(x) for x in Ro]   # opponent
    cuts = [(k, b, g["cut"]) for k, (_, acts) in enumerate(kids) for b, g in enumerate(acts) if "cut" in g]
    Rc = torch.zeros(len(cuts), no, C, dtype=D, device=dev); Sc = torch.zeros_like(Rc)                       # Modicum's choice
    cut_state = torch.tensor([s for _, _, s in cuts], dtype=torch.long, device=dev)
    G = torch.zeros(no, 2, dtype=D, device=dev) if d["protect"] is not None else None                          # the gadget
    protect = torch.tensor(d["protect"], dtype=D, device=dev) if G is not None else None
    rm_ = lambda R: torch.where(R.sum(-1, keepdim=True) > 0, R / R.sum(-1, keepdim=True).clamp_min(1e-300), torch.full_like(R, 1.0 / R.shape[-1]))

    def walk(t, average):
        """One pass: every node's counterfactual values; regrets updated when t > 0 (CFR+, linear averaging)."""
        sr = rm_(Sr if average else Rr)                                         # [nm, A]
        if G is not None and not average:
            f = torch.where(G.sum(1) > 0, G[:, 0] / G.sum(1).clamp_min(1e-300), torch.full_like(G[:, 0], 0.5))
            ro = ro0 * f
        else: ro = ro0
        rm = rm0
        vm_child = torch.zeros(A, nm, dtype=D, device=dev)                     # the searcher's value under each root action
        vo_total = torch.zeros(no, dtype=D, device=dev)                         # the opponent's value at the root
        wo = po * ro                                                             # the opponent's chance-weighted reach
        # cut values first, batched by public state: the opponent's choice q per cut node and hand
        if cuts:
            q = rm_(Sc if average else Rc)                                       # [cuts, no, C]
        for i, s in enumerate(shape):
            rmi = rm * sr[:, i]                                                  # the searcher's reach through action i
            if "leaf" in s:
                U = L[s["leaf"]]
                vm_child[i] = U @ wo; vo_total += -(pm * rmi) @ U
        # the opponent's nodes
        cut_iter = 0
        for k, (i, acts) in enumerate(kids):
            rmi = rm * sr[:, i]
            so = rm_(So[k] if average else Ro[k])                                # [no, B]
            B = len(acts); vo_b = torch.zeros(B, no, dtype=D, device=dev); vm = torch.zeros(nm, dtype=D, device=dev)
            for b, g in enumerate(acts):
                wob = po * ro * so[:, b]                                          # the opponent's reach through b
                if "leaf" in g:
                    U = L[g["leaf"]]; vm += U @ wob; vo_b[b] = -(pm * rmi) @ U
                else:
                    c = cut_iter; cut_iter += 1
                    Ms = S[g["cut"]]                                              # [C, nm, no]
                    qc = q[c]                                                     # [no, C]
                    # the searcher's value against the opponent's range thinned per choice; the opponent's per choice
                    vm += torch.einsum("cij,jc->i", Ms, wob[:, None] * qc)
                    voc = -torch.einsum("cij,i->jc", Ms, pm * rmi)               # [no, C]
                    vo_b[b] = (qc * voc).sum(1)
                    if t:
                        Rc[c] = (Rc[c] + voc - vo_b[b][:, None]).clamp_min(0)
                        Sc[c] += t * (ro * so[:, b])[:, None] * qc
            vo = (so * vo_b.t()).sum(1)                                           # the opponent's value at its node
            if t:
                Ro[k] = (Ro[k] + vo_b.t() - vo[:, None]).clamp_min(0)
                So[k] += t * ro[:, None] * so
            vm_child[i] = vm; vo_total += vo
        vm_root = (sr * vm_child.t()).sum(1)
        if t:
            Rr.copy_((Rr + vm_child.t() - vm_root[:, None]).clamp_min(0))
            Sr.add_(t * rm[:, None] * sr)
        return vm_root, vo_total, vm_child

    for t in range(1, passes + 1):
        if G is None: walk(t, False); continue
        f = torch.where(G.sum(1) > 0, G[:, 0] / G.sum(1).clamp_min(1e-300), torch.full_like(G[:, 0], 0.5))
        _, vo, _ = walk(t, False)
        mean = f * vo + (1 - f) * protect
        G[:, 0] = (G[:, 0] + vo - mean).clamp_min(0); G[:, 1] = (G[:, 1] + protect - mean).clamp_min(0)
    strategy = rm_(Sr)
    _, _, vm_child = walk(0, True)                                               # the mover's values at each child, under the average
    return strategy, vm_child

worst = [0.0, 0.0]
for d in J["dumps"]:
    passes = a.passes or J["passes"]
    if dev.type == "cuda": torch.cuda.synchronize()
    t0 = time.time()
    for _ in range(a.repeat): s, nxt = resolve(d, passes)
    if dev.type == "cuda": torch.cuda.synchronize()
    ms = (time.time() - t0) / a.repeat * 1000
    es, en = torch.tensor(d["expect"]["strategy"], dtype=D, device=dev), torch.tensor(d["expect"]["next"], dtype=D, device=dev)
    ds, dn = (s - es).abs().max().item(), (nxt - en).abs().max().item()
    worst = [max(worst[0], ds), max(worst[1], dn)]
    print(f"re-solve at '{d['hist'].strip() or 'the opening'}': {len(d['shape'])} actions, {len(d['states'])} cut states; {ms:.0f} ms; strategy differs from JS by {ds:.2e}, next values by {dn:.2e}")
print(f"ld_resolve_torch: largest difference from JS, strategy {worst[0]:.2e}, next values {worst[1]:.2e}")

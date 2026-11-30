"""Liar's Dice's depth-2 re-solve in torch (Fable 30 Nov 01:05Z): the same CFR+ as ld-engine.mjs solveSubgame with the
gadget and Modicum's leaves, as batched products, so 5×5 (252 hands a seat, about 4,600 cut nodes at the opening) can run on
the GPU runner; on CPU for checks. Two forms:
  reference  walks the opponent's nodes and their cut nodes one by one, as the JS does;
  batched    one pass is a handful of tensor products: the depth-2 leaves in one batch, and the cut nodes grouped by
             public state (a cut's four continuation matrices are shared by every history reaching it), one product per
             state over all of its cut nodes' ranges.
Both are checked against the JS answers in the dump (lab/liars/ld-dump.mjs, matrices in <dump>.bin as float32).
usage: python3 lab/liars/ld_resolve_torch.py <dump.json> [--form batched|reference|both] [--device cpu|cuda] [--passes N] [--dtype float32|float64]"""
import argparse, json, time
import numpy as np, torch

ap = argparse.ArgumentParser(); ap.add_argument("dump"); ap.add_argument("--form", default="both")
ap.add_argument("--device", default="cpu"); ap.add_argument("--passes", type=int, default=0); ap.add_argument("--dtype", default=""); ap.add_argument("--save", default="", help="write each re-solve's strategy and next values (JSON), to check other ports against")
a = ap.parse_args(); dev = torch.device(a.device); D = {"float32": torch.float32, "float64": torch.float64}.get(a.dtype, torch.float64 if a.device == "cpu" else torch.float32)
J = json.load(open(a.dump)); n0, n1 = J["n"]; C = J["choices"]
P = [torch.tensor(x, dtype=D, device=dev) for x in J["p"]]
BIN = np.fromfile(J["bin"], dtype="<f4")


def matrices(d):
    """The dump's matrices as the searcher's payoff [its hand, the opponent's hand]."""
    me = d["me"]; sign = 1.0 if me == 0 else -1.0
    def mine(off):
        M = torch.from_numpy(BIN[off:off + n0 * n1].astype(np.float64)).to(dev, D).view(n0, n1)
        return sign * (M if me == 0 else M.t())
    nm, no = (n0, n1) if me == 0 else (n1, n0)
    L = torch.stack([mine(o) for o in d["leaves"]]) if d["leaves"] else torch.zeros(0, nm, no, dtype=D, device=dev)
    S = torch.stack([torch.stack([mine(o) for o in st]) for st in d["states"]]) if d["states"] else torch.zeros(0, C, nm, no, dtype=D, device=dev)
    return L, S


def rm(R):
    """Regret matching (or the average's normalisation) over the last axis; uniform where nothing is positive."""
    t = R.sum(-1, keepdim=True)
    return torch.where(t > 0, R / t.clamp_min(1e-300), torch.full_like(R, 1.0 / R.shape[-1]))


def reference(d, passes):
    me, opp = d["me"], 1 - d["me"]; L, S = matrices(d); nm, no = L.shape[1:] if len(L) else S.shape[2:]
    pm, po = P[me], P[opp]
    rm0 = torch.tensor(d["ranges"][me], dtype=D, device=dev); ro0 = torch.tensor(d["ranges"][opp], dtype=D, device=dev)
    shape = d["shape"]; A = len(shape)
    kids = [(i, s["node"]) for i, s in enumerate(shape) if "node" in s]
    Rr, Sr = torch.zeros(nm, A, dtype=D, device=dev), torch.zeros(nm, A, dtype=D, device=dev)
    Ro = [torch.zeros(no, len(acts), dtype=D, device=dev) for _, acts in kids]; So = [torch.zeros_like(x) for x in Ro]
    ncut = sum("cut" in g for _, acts in kids for g in acts)
    Rc = torch.zeros(ncut, no, C, dtype=D, device=dev); Sc = torch.zeros_like(Rc)
    G = torch.zeros(no, 2, dtype=D, device=dev) if d["protect"] is not None else None
    protect = torch.tensor(d["protect"], dtype=D, device=dev) if G is not None else None

    def walk(t, average, ro):
        sr = rm(Sr if average else Rr); q = rm(Sc if average else Rc)
        vm_child = torch.zeros(A, nm, dtype=D, device=dev); vo_total = torch.zeros(no, dtype=D, device=dev); wo = po * ro
        for i, s in enumerate(shape):
            if "leaf" in s:
                U = L[s["leaf"]]; vm_child[i] = U @ wo; vo_total += -(pm * rm0 * sr[:, i]) @ U
        c = 0
        for k, (i, acts) in enumerate(kids):
            rmi = rm0 * sr[:, i]; so = rm(So[k] if average else Ro[k]); vo_b = torch.zeros(len(acts), no, dtype=D, device=dev)
            vm = torch.zeros(nm, dtype=D, device=dev)
            for b, g in enumerate(acts):
                wob = po * ro * so[:, b]
                if "leaf" in g:
                    U = L[g["leaf"]]; vm += U @ wob; vo_b[b] = -(pm * rmi) @ U
                else:
                    Ms, qc = S[g["cut"]], q[c]
                    vm += torch.einsum("cij,jc->i", Ms, wob[:, None] * qc)
                    voc = -torch.einsum("cij,i->jc", Ms, pm * rmi); vo_b[b] = (qc * voc).sum(1)
                    if t:
                        Rc[c] = (Rc[c] + voc - vo_b[b][:, None]).clamp_min(0); Sc[c] += t * (ro * so[:, b])[:, None] * qc
                    c += 1
            vo = (so * vo_b.t()).sum(1)
            if t:
                Ro[k] = (Ro[k] + vo_b.t() - vo[:, None]).clamp_min(0); So[k] += t * ro[:, None] * so
            vm_child[i] = vm; vo_total += vo
        vm_root = (sr * vm_child.t()).sum(1)
        if t:
            Rr.copy_((Rr + vm_child.t() - vm_root[:, None]).clamp_min(0)); Sr.add_(t * rm0[:, None] * sr)
        return vo_total, vm_child

    return run(passes, walk, G, protect, ro0, rm, Sr)


def batched(d, passes):
    me, opp = d["me"], 1 - d["me"]; L, S = matrices(d); nm, no = L.shape[1:] if len(L) else S.shape[2:]
    pm, po = P[me], P[opp]
    rm0 = torch.tensor(d["ranges"][me], dtype=D, device=dev); ro0 = torch.tensor(d["ranges"][opp], dtype=D, device=dev)
    shape = d["shape"]; A = len(shape)
    root_leaf = [(i, s["leaf"]) for i, s in enumerate(shape) if "leaf" in s]
    kids = [(i, s["node"]) for i, s in enumerate(shape) if "node" in s]; K = len(kids); B = max((len(x) for _, x in kids), default=1)
    ki = torch.tensor([i for i, _ in kids], dtype=torch.long, device=dev)                      # the root action of each node
    valid = torch.zeros(K, B, dtype=torch.bool, device=dev)
    lk, lb, lidx, ck, cb, cst = [], [], [], [], [], []
    for k, (_, acts) in enumerate(kids):
        for b, g in enumerate(acts):
            valid[k, b] = True
            if "leaf" in g: lk.append(k); lb.append(b); lidx.append(g["leaf"])
            else: ck.append(k); cb.append(b); cst.append(g["cut"])
    T = lambda x: torch.tensor(x, dtype=torch.long, device=dev)
    lk, lb, lidx, ck, cb = T(lk), T(lb), T(lidx), T(ck), T(cb)
    groups = [(s, T([e for e, x in enumerate(cst) if x == s])) for s in sorted(set(cst))]      # cut nodes by public state
    Lleaf = L[lidx] if len(lidx) else None                                                      # [E_leaf, nm, no]
    Rr, Sr = torch.zeros(nm, A, dtype=D, device=dev), torch.zeros(nm, A, dtype=D, device=dev)
    Ro, So = torch.zeros(K, no, B, dtype=D, device=dev), torch.zeros(K, no, B, dtype=D, device=dev)
    Rc, Sc = torch.zeros(len(cst), no, C, dtype=D, device=dev), torch.zeros(len(cst), no, C, dtype=D, device=dev)
    G = torch.zeros(no, 2, dtype=D, device=dev) if d["protect"] is not None else None
    protect = torch.tensor(d["protect"], dtype=D, device=dev) if G is not None else None
    mask = valid[:, None, :]

    def rm_masked(R):
        R = R.masked_fill(~mask, 0); t = R.sum(-1, keepdim=True); n = mask.sum(-1, keepdim=True).to(D)
        return torch.where(t > 0, R / t.clamp_min(1e-300), mask.to(D) / n)

    def walk(t, average, ro):
        sr = rm(Sr if average else Rr)                                                          # [nm, A]
        so = rm_masked(So if average else Ro)                                                   # [K, no, B]
        q = rm(Sc if average else Rc)                                                           # [E_cut, no, C]
        wo = po * ro
        rmK = rm0[None, :] * sr[:, ki].t()                                                      # [K, nm]: searcher's reach
        wob = (wo[None, :, None] * so)                                                          # [K, no, B]
        vm_e = torch.zeros(K, B, nm, dtype=D, device=dev); vo_e = torch.zeros(K, B, no, dtype=D, device=dev)
        if Lleaf is not None:
            vm_e[lk, lb] = torch.bmm(Lleaf, wob[lk, :, lb].unsqueeze(2)).squeeze(2)
            vo_e[lk, lb] = -torch.bmm((pm[None] * rmK[lk]).unsqueeze(1), Lleaf).squeeze(1)
        voc_all = torch.zeros(len(cst), no, C, dtype=D, device=dev)
        for s, e in groups:                                                                     # one product per state
            Ms = S[s]                                                                           # [C, nm, no]
            W = wob[ck[e], :, cb[e]][:, :, None] * q[e]                                         # [m, no, C]
            vm_e[ck[e], cb[e]] = torch.einsum("cij,mjc->mi", Ms, W)
            voc = -torch.einsum("cij,mi->mjc", Ms, pm[None] * rmK[ck[e]])                        # [m, no, C]
            voc_all[e] = voc; vo_e[ck[e], cb[e]] = (q[e] * voc).sum(2)
        vm_node = vm_e.sum(1)                                                                   # [K, nm]
        vo_node = (so * vo_e.transpose(1, 2)).sum(2)                                            # [K, no]
        vm_child = torch.zeros(A, nm, dtype=D, device=dev); vm_child[ki] = vm_node
        vo_total = vo_node.sum(0)
        for i, l in root_leaf:
            U = L[l]; vm_child[i] = U @ wo; vo_total = vo_total - (pm * rm0 * sr[:, i]) @ U
        if t:
            if len(cst):
                Rc.copy_((Rc + voc_all - vo_e[ck, cb][:, :, None]).clamp_min(0))
                Sc.add_(t * (ro[None, :] * so[ck, :, cb])[:, :, None] * q)
            Ro.copy_((Ro + vo_e.transpose(1, 2) - vo_node[:, :, None]).clamp_min(0).masked_fill(~mask, 0))
            So.add_(t * ro[None, :, None] * so)
            vm_root = (sr * vm_child.t()).sum(1)
            Rr.copy_((Rr + vm_child.t() - vm_root[:, None]).clamp_min(0)); Sr.add_(t * rm0[:, None] * sr)
        return vo_total, vm_child

    return run(passes, walk, G, protect, ro0, rm, Sr)


def run(passes, walk, G, protect, ro0, rm_, Sr):
    for t in range(1, passes + 1):
        if G is None: walk(t, False, ro0); continue
        f = torch.where(G.sum(1) > 0, G[:, 0] / G.sum(1).clamp_min(1e-300), torch.full_like(G[:, 0], 0.5))
        vo, _ = walk(t, False, ro0 * f)
        mean = f * vo + (1 - f) * protect
        G[:, 0] = (G[:, 0] + vo - mean).clamp_min(0); G[:, 1] = (G[:, 1] + protect - mean).clamp_min(0)
    _, vm_child = walk(0, True, ro0)                                  # the mover's values at each child, under the average
    return rm_(Sr), vm_child


forms = {"reference": reference, "batched": batched}
chosen = list(forms) if a.form == "both" else [a.form]
worst = {f: [0.0, 0.0] for f in chosen}; saved = []
for d in J["dumps"]:
    passes = a.passes or J["passes"]
    for f in chosen:
        if dev.type == "cuda": torch.cuda.synchronize()
        t0 = time.time(); s, nxt = forms[f](d, passes)
        if dev.type == "cuda": torch.cuda.synchronize()
        ms = (time.time() - t0) * 1000
        line = f"{f:9} at '{d['hist'].strip() or 'the opening'}': {len(d['shape'])} actions, {len(d['states'])} cut states; {passes} passes {ms:.0f} ms ({ms / passes:.1f} a pass)"
        if d["expect"]:
            es = torch.tensor(d["expect"]["strategy"], dtype=D, device=dev); en = torch.tensor(d["expect"]["next"], dtype=D, device=dev)
            ds, dn = (s - es).abs().max().item(), (nxt - en).abs().max().item()
            worst[f] = [max(worst[f][0], ds), max(worst[f][1], dn)]; line += f"; differs from JS: strategy {ds:.2e}, next values {dn:.2e}"
        print(line, flush=True)
        if a.save and f == chosen[-1]: saved.append({"strategy": s.tolist(), "next": nxt.tolist()})
for f in chosen:
    if any(d["expect"] for d in J["dumps"]): print(f"ld_resolve_torch {f}: largest difference from JS, strategy {worst[f][0]:.2e}, next values {worst[f][1]:.2e}")
if a.save: json.dump(saved, open(a.save, "w"))

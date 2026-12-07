"""The A30's first job (Korbi 7 Dec 2026: "we're bidding on the a30, make sure things are set up for it"): proves the GPU
machine runs a lab GPU job end to end, and measures what Hold'em's solver on a GPU would run on. One line out:
  the card (name, memory), PyTorch and CUDA versions;
  dense fp32 and tf32 matrix multiply, in TFLOP/s (8192 x 8192);
  Hold'em's core step, a batch of river spots' showdown: B ranges over the 1,326 hands times a 1,326 x 1,326 win-minus-loss
  matrix, in spots a second (B = 1,024 to 16,384). A river DCFR iteration is a few of these per betting node.
usage (gpu-runner.mjs, lab/queue-gpu/hd-gpu-check.json): python3 lab/holdem/gpu/hd_gpu_check.py <shard> <shards> <out>"""
import json, sys, time
import torch

out = sys.argv[3]
cuda = torch.cuda.is_available()
dev = torch.device("cuda" if cuda else "cpu")
r = {"torch": torch.__version__, "cuda": torch.version.cuda, "device": torch.cuda.get_device_name(0) if cuda else "cpu",
     "memoryGB": round(torch.cuda.get_device_properties(0).total_memory / 2**30, 1) if cuda else None}

def timed(f, reps):
    f()
    if cuda: torch.cuda.synchronize()
    t = time.perf_counter()
    for _ in range(reps): f()
    if cuda: torch.cuda.synchronize()
    return (time.perf_counter() - t) / reps

n = 8192 if cuda else 1024
a, b = torch.randn(n, n, device=dev), torch.randn(n, n, device=dev)
for tf32 in (False, True):
    torch.backends.cuda.matmul.allow_tf32 = tf32
    s = timed(lambda: a @ b, 10)
    r["tflops_tf32" if tf32 else "tflops_fp32"] = round(2 * n**3 / s / 1e12, 2)
torch.backends.cuda.matmul.allow_tf32 = False
M = torch.randn(1326, 1326, device=dev)
r["showdown_spots_per_s"] = {}
for B in ((1024, 4096, 16384) if cuda else (256,)):
    R = torch.rand(B, 1326, device=dev)
    s = timed(lambda: R @ M, 20)
    r["showdown_spots_per_s"][B] = round(B / s)
print(json.dumps(r), flush=True)
open(out, "w").write(json.dumps(r) + "\n")

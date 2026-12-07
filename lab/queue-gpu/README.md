# GPU jobs: how a shard knows where to run

A job's folder decides it, nothing else:

- `lab/queue/<id>.json` → the bucket's `jobs/` → **CPU fleet** (`lab/worker.mjs`, Node scripts `lab/<name>.mjs`). The CPU
  workers list `jobs/` alone and never see a GPU job.
- `lab/queue-gpu/<id>.json` → the bucket's `gpujobs/` → **GPU machine** (`lab/gpu-runner.mjs`, Python scripts in a game's
  `gpu/` folder, `lab/<game>/gpu/<name>.py`). The GPU runner lists `gpujobs/` alone, checks for a CUDA card before every shard,
  and refuses any other script.

Same spec fields as a CPU job (`id`, `script`, `args` with `{shard} {shards} {out}`, `shards`, `timeoutMin`, `purpose`); the
script is the repo path of the `.py`. Queued by the same push (`queue.yml`), create-only; an id is a CPU job's or a GPU job's,
never both. Retire as a CPU job (`lab/queue/retire.txt`). With no GPU machine up, GPU jobs simply wait.

The GPU machine itself (Kubernetes, one pod with one GPU, PyTorch's CUDA image) is `lab/k8s/gpu-setup.py`, applied by
`.github/workflows/k8s-apply.yml` to the A30's cloudspace (kmr-ring1-sjc) once its kubeconfig is in its RS_KUBECONFIG secret.

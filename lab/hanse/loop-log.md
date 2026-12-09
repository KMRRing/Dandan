One row an iteration, appended by hn-train.yml with the net it commits (means over every minibatch of every epoch; hn_ppo.py). Entropy falling fast, or a clip fraction past ~0.2, says the step was too big; KL is the drift from the net that played the rollouts.

| net | at | rows | games | entropy | clip fraction | approx KL | value loss | epochs |
|---|---|---|---|---|---|---|---|---|
| m52 | 2026-12-09 04:21Z | 517293 | 2000 | 2.005 | 0.085 | 0.0067 | 0.0057 | 3 |

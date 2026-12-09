One row an iteration, appended by mj-ppo.yml with the net it commits (means over every minibatch of every epoch; mj_ppo.py). Entropy falling fast, or a clip fraction past ~0.2, says the step was too big; KL is the drift from the net that played the rollouts.

| net | at | rows | hands | entropy | clip fraction | approx KL | value loss | epochs |
|---|---|---|---|---|---|---|---|---|

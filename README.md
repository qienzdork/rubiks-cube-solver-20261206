![Competition](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)
![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/qienzdork/rubiks-cube-solver-20261206/rank.svg)
![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/qienzdork/rubiks-cube-solver-20261206/reward.svg)

# Rubik's Cube Solver — Two-Phase, 6 December 2026

An original two-phase Rubik's Cube solver written from scratch in a single
`main.ts` (Node 22, no dependencies, no network).

Phase 1 drives the cube into the subgroup G1 (all corners and edges oriented,
E-slice edges in the E slice); phase 2 finishes it with quarter turns of U/D
and half turns of R/L/F/B. Both phases are IDA* over coordinate pruning
tables (twist, flip, slice, corner/edge permutations) that the program builds
itself at startup by breadth-first search. The search budget is a fixed node
count per cube — never wall time — so two executions write byte-identical
output. Solutions are typically well under 20 moves in the half-turn metric.

Run: `node main.ts` reads `/input/<id>/cube.txt` and writes
`/output/<id>/solution.txt` for every instance in one run.

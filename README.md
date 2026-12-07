# Cube solver for the make.fun Rubik's Cube bounty

`main.ts` answers every instance of a set: it reads `/input/<id>/cube.txt` and writes
`/output/<id>/solution.txt` as a space-separated move string in the half-turn metric.

## How it solves

The solver is an original implementation of the two-phase (Kociemba) method plus an
inverse-direction search, written from scratch against the cubie model the task defines.

1. **Coordinates and pruning tables.** The cube state is kept as corner/edge permutation
   and orientation arrays. Four exact distance tables are built at startup by breadth-first
   search over projections of the state space:

   | table | coordinates | entries |
   | --- | --- | --- |
   | phase 1 | twist × slice | 2187 × 495 |
   | phase 1 | flip × slice | 2048 × 495 |
   | phase 2 | corner perm × slice-edge perm | 40320 × 24 |
   | phase 2 | U/D-edge perm × slice-edge perm | 40320 × 24 |

   Every table is admissible, so it prunes without ever discarding a shorter solution.

2. **Phase 1** searches, by iterative deepening up to 12 moves, every sequence that brings
   the cube into the G1 subgroup (twist 0, flip 0, the four middle-slice edges in their
   slice). **Phase 2** then solves each such state optimally inside G1 with the ten moves
   that keep it there. Once any solution is known, both searches are pruned by its length,
   so each later pass can only shorten the answer.

3. **Inverse direction.** Two-phase pins the entry into G1 near the end of the solution.
   Solving the inverse cube and inverting the result back gives the complementary family
   (solutions whose *first* moves stay in G1), which is often shorter on short scrambles.
   The better of the two answers is kept.

4. **Clean-up.** Consecutive turns of one face are merged, and `X Y X` is replaced by `Y`
   when `Y` is on the opposite face (opposite faces commute), so the written answer is
   never longer than the sequence found.

## Budget and determinism

All work is budgeted in search nodes, never by the clock: 20M nodes per search. The same
input therefore produces the same output on every run, and a 10-cube set stays well inside
the 60-second wall on one core. Nothing is read from the environment except the input and
output directories.

## Local run

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Licence

MIT, see `LICENSE`.

# Rubik's Cube Solver in TypeScript — Kociemba Two-Phase Algorithm

A **3×3×3 Rubik's Cube solver written from scratch in TypeScript**. It reads a cube state,
searches with the **two-phase (Kociemba) algorithm** plus an inverse-direction search, and
writes a short, valid solution in the **half-turn metric (HTM)**. No dependencies, no
network, no randomness — the same cube always produces the same answer.

Built for the [make.fun](https://make.fun) Rubik's Cube solver bounty (6 December 2026),
where it scored **702,992 / 1,000,000** with every one of the ten test cubes solved.

- **Language:** TypeScript (Node 22+, type stripping — no build step)
- **Dependencies:** none
- **Method:** two-phase / Kociemba, IDA\* with exact pruning tables
- **Typical output:** 16–20 moves per scramble
- **Deterministic:** identical input → byte-identical output, every run

---

## What it does

`main.ts` answers a whole set of cubes at once. For each instance it reads
`/input/<id>/cube.txt` and writes `/output/<id>/solution.txt` as a space-separated move
string (`U R2 F' ...`) in the half-turn metric, where a face turn and a double turn each
cost one move.

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

To solve a single cube, drop one folder with a `cube.txt` into the input directory.

---

## How the solver works

The solver is an original implementation of the **two-phase (Kociemba) method** with an
inverse-direction search, written against the standard cubie model: corner permutation and
orientation, edge permutation and orientation.

### 1. Coordinates and exact pruning tables

Four distance tables are built at startup by breadth-first search over projections of the
state space. Every table is **admissible** — it never overestimates the true distance — so
it prunes the search without ever discarding a shorter solution.

| Table | Coordinates | Entries |
| --- | --- | --- |
| Phase 1 | twist × slice | 2187 × 495 |
| Phase 1 | flip × slice | 2048 × 495 |
| Phase 2 | corner permutation × slice-edge permutation | 40,320 × 24 |
| Phase 2 | U/D-edge permutation × slice-edge permutation | 40,320 × 24 |

### 2. Two phases, both pruned by the best answer so far

- **Phase 1** searches, by iterative deepening up to 12 moves, every sequence that brings
  the cube into the G1 subgroup (twist 0, flip 0, the four middle-slice edges in their
  slice).
- **Phase 2** solves each such state **optimally inside G1** using only the ten moves that
  keep the cube in G1 (`U`, `U2`, `U'`, `D`, `D2`, `D'`, `R2`, `L2`, `F2`, `B2`).

Once any solution is known, both searches are bounded by its length, so every later pass
can only shorten the answer.

### 3. Inverse-direction search

Two-phase always pins the entry into G1 near the *end* of the solution. Solving the
**inverse cube** and inverting the result back explores the complementary family —
solutions whose first moves already stay in G1 — which is often shorter on short scrambles.
The better of the two answers is kept. This single addition produced most of the solver's
gains on the benchmark set.

### 4. Clean-up pass

Consecutive turns of the same face are merged, and `X Y X` is rewritten as `Y` when `Y` is
on the opposite face (opposite faces commute). The written answer is therefore never longer
than the sequence the search found.

---

## Determinism and budget

All work is budgeted in **search nodes, never by the clock**: 20M nodes per search. The
same input therefore produces the same output on every run, and a ten-cube set finishes
well inside a 60-second wall clock on one core. Nothing is read from the environment except
the input and output directories.

---

## Benchmark

Practice set of the make.fun bounty, single core, Node 22:

| Cube | Moves | Points |
| --- | --- | --- |
| i001 | 19 | 767,313 |
| i002 | 20 | 592,000 |
| i003 | 20 | 650,000 |
| i004 | 20 | 592,000 |
| i005 | 19 | 767,313 |
| i006 | 20 | 592,000 |
| i007 | 20 | 712,000 |
| i008 | 18 | 755,556 |
| i009 | 19 | 698,615 |
| i010 | 16 | 903,125 |
| **Mean** | **19.1** | **702,992** |

Two full runs on the same input produced byte-identical output.

---

## FAQ

**How many moves does a Rubik's Cube need to be solved?**
God's number for the 3×3×3 cube is **20** in the half-turn metric: every reachable state
can be solved in at most 20 moves, and some states need exactly 20. This solver finds
solutions of 16–20 moves on random 15–18 move scrambles, which is at or within a few moves
of the two-phase optimum for those positions.

**What is the two-phase (Kociemba) algorithm?**
A two-stage search. Phase 1 drives the cube into the subgroup G1, where corner and edge
orientations are solved and the four middle-slice edges sit in the middle slice. Phase 2
then solves the remaining state using only moves that stay inside G1. Splitting the search
this way makes near-optimal solving fast enough to run on a laptop.

**Is this solver optimal?**
No — it is *near*-optimal. Two-phase gives no optimality guarantee, and on this benchmark
it matches the reference two-phase implementation's lengths. Solving every position
optimally within 20 moves needs a much larger search than two-phase allows.

**Why is the search budget counted in nodes instead of seconds?**
A wall-clock budget makes the answer depend on machine speed and load, so two runs could
disagree. A node budget makes the same cube always yield the same solution — required for
reproducible, verifiable results.

**Which move notation and metric does it use?**
Standard face-turn notation (`U D L R F B`, with `'` for counter-clockwise and `2` for a
double turn) in the half-turn metric (HTM), where `R` and `R2` both cost one move.

**Does it need any dependencies or a build step?**
No. It is a single TypeScript file run directly by Node 22+ with type stripping. It uses no
packages, no network access, and no shared state between cubes.

**Can it solve any valid 3×3×3 scramble?**
Yes — any reachable cube state, including WCA-style random-move scrambles. Invalid or
physically impossible states (for example a single flipped edge) are not solvable by any
algorithm and are out of scope.

---

## Repository layout

```
main.ts      the solver (single file, no dependencies)
README.md    this file
LICENSE      MIT
.makefun/    competition anchor metadata
```

## Topics

`rubiks-cube` · `rubiks-cube-solver` · `kociemba` · `two-phase-algorithm` · `speedcubing` ·
`god-algorithm` · `puzzle-solver` · `typescript` · `nodejs` · `algorithm` · `deterministic`

## Licence

MIT — see [`LICENSE`](LICENSE).

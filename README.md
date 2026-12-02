# Nonogram Solver

![bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)
![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/vedreal/nonogram-solver-01-run-20261202/rank.svg)
![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/vedreal/nonogram-solver-01-run-20261202/reward.svg)

A deterministic nonogram (paint-by-numbers) solver for the make.fun bounty
`nonogram-solver-01-run-20261202`. One program answers all 10 instances of a
set within a single 60-second wall budget, on Node 22, with no network and no
dependencies.

## How it works

`main.ts` (plain JavaScript, runs as-is under Node 22 type-stripping) reads
`/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt` for every
instance, smallest puzzle first.

1. **Exact line solving.** Each row and column is solved exactly by dynamic
   programming (forward/backward feasibility), which fixes every cell that
   all clue-consistent placements agree on. Nearly-settled lines take a
   fast path: enumerate their few placements and intersect them.
2. **Probing.** At every search node, cells on the most constrained lines
   are tried both ways with seeded propagation; a value that contradicts is
   ruled out, and cells both trials agree on are set. The root gets a
   larger probe; deeper nodes get a small focused probe.
3. **Placement-branch search.** When propagation and probing stall, the
   search branches on the whole placements of the most constrained line
   (fewest consistent placements), falling back to a single-cell branch
   when no line has a small placement set. Propagation runs at every node.

## Determinism and the wall budget

The program never reads the wall clock. The search is bounded by fixed,
deterministic budgets per puzzle (search nodes and line solves), so two
runs on the same set write byte-identical outputs. If a puzzle exhausts
its budget unsolved, the most-determined partial grid found so far is still
written, so every instance is always answered in format.

## Local results

See [BENCHMARKS.md](BENCHMARKS.md). Practice set: 6 of 10 solved
(1,000,000 is the maximum), 600,000 points. The house baseline
`line-guess 1.0.0` scores 200,000 on the same practice set.

## Run locally

```sh
MAKEFUN_INPUT_DIR=path/to/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT. See [LICENSE](LICENSE).

# Benchmarks (practice set, kit scorer)

Run: `MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts`,
scored with the kit scorer (`program/scorer/score.ts`).

## Full-set result (current build)

| Instance | Size | Solved | Nodes | Line solves | Notes |
|----------|------|--------|-------|-------------|-------|
| i001 | 22x17 | yes | 1 | 128 | propagation only |
| i002 | 23x20 | yes | 2 | 636 | |
| i003 | 30x24 | yes | 1 | 265 | propagation only |
| i004 | 26x21 | yes | 2 | 233 | |
| i005 | 44x43 | yes | 7 | 65,120 | probing + 7 nodes |
| i006 | 49x40 | yes | 5 | 8,674 | |
| i007 | 61x66 | no | 376 | 250,001 | work budget exhausted (also unsolved at 2,000,000 work / 3,407 nodes in a 63 s standalone run) |
| i008 | 60x67 | no | 366 | 250,001 | work budget exhausted (also unsolved at 2,000,000 work / 3,738 nodes in a 65 s standalone run) |
| i009 | 65x69 | no | 422 | 250,001 | work budget exhausted (also unsolved at 2,000,000 work / 3,606 nodes in a 64 s standalone run) |
| i010 | 65x68 | no | 186 | 250,001 | work budget exhausted (also unsolved at 2,000,000 work / 1,064 nodes in a 67 s standalone run) |

**Practice score: 600,000 / 1,000,000** (6 of 10 solved, all 10 answered in
format when the run completes within its budgets). Full-set runtime ~32 s,
inside the 60 s wall.

House baseline `line-guess 1.0.0` on the same practice set: **200,000**
(solves i001 and i003 only), in ~5 s.

## Runtime

Small and medium puzzles (i001–i006) solve in ~3 s total. The four 60–70
puzzles are the hard ones: random grids at ~50% density where line solving
alone stalls, and the search tree is large. Per-puzzle deterministic work
budgets (line solves) keep the whole set inside the 60 s wall: small
puzzles get small budgets, the big ones get the largest share, and every
puzzle always writes an answer.

## Determinism

The solver never reads the wall clock; budgets are counted in search nodes
and line solves, so two runs on the same set produce byte-identical
`solution.txt` files. Verified by running the full set twice and diffing
the outputs (see run log; re-verify after any solver change).

## What was tried

- Plain line solving + placement-branch DFS: solves i001–i004 and i006,
  thrashes on i005 (60 s timeout).
- Adding full cell probing at every node (kit reference style): solves
  i005 in ~1.5 s, but a full probe pass over a 70x70 grid is thousands of
  trials, too slow per node on the big puzzles (the kit's own reference
  search also does not finish i007 in 4+ minutes).
- Current build: targeted probing (cells on the tightest lines, capped
  per node) + placement branching. Solves i005/i006 fast; i007/i008 still
  exhaust their work budgets. The 60–70 puzzles remain open work: the
  most promising next step is a faster line solver (bitmask/placement
  caching) to raise the nodes-per-second rate, which directly raises how
  much of the big-puzzle search tree fits in the wall.

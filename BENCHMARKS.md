# Benchmarks (practice set, kit scorer)

Run: `MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts`,
scored with the kit scorer (`program/scorer/score.ts`).

## Fix 2026-12-02: dev-grade timeout (run_completes)

Submission #310 was REJECTED: the dev grade run timed out (60 s wall).
Local runtime was ~32 s, so the grader sandbox runs the entry roughly 2x
slower than this machine. Fixes, all in main.ts:

- **Range-pruned line DP** (~2.0x faster): the forward/backward DP now
  only visits index ranges where a placement is even possible, using
  min-length prefix/suffix bounds (minLen/minFrom); the can-empty pass
  walks its split range with two pointers; block-fit checks use a
  precomputed table per distinct block length. Same deductions, same
  search path: the solved instances produce byte-identical solutions and
  the practice score is unchanged at 600,000.
- **Big-puzzle budgets cut** (work 250,000 -> 150,000, root probe
  600,000 -> 60,000): the 60-70 puzzles did not solve even at 2,000,000
  work in standalone runs (nor with 200k cheap nodes or 6.5k probed
  nodes), so the extra budget only burned wall time.
- **Wall-clock safety valve** (40 s): if the deterministic budgets ever
  take longer than 40 s (far slower grader / far harder draw), the search
  stops between nodes and the run still exits 0 with the best grid found
  so far. It never fires on the practice set (9.6 s).

## Full-set result (current build)

| Instance | Size | Solved | Nodes | Line solves | Notes |
|----------|------|--------|-------|-------------|-------|
| i001 | 22x17 | yes | 1 | 128 | propagation only |
| i002 | 23x20 | yes | 2 | 636 | |
| i003 | 30x24 | yes | 1 | 265 | propagation only |
| i004 | 26x21 | yes | 2 | 233 | |
| i005 | 44x43 | yes | 7 | 65,120 | probing + 7 nodes |
| i006 | 49x40 | yes | 5 | 8,674 | |
| i007 | 61x66 | no | 220 | 150,002 | work budget exhausted (also unsolved at 2,000,000 work / 3,407 nodes in a 63 s standalone run; 200k cheap nodes and 6.5k probed nodes also unsolved) |
| i008 | 60x67 | no | 101 | 150,002 | work budget exhausted (also unsolved at 2,000,000 work / 3,738 nodes in a 65 s standalone run) |
| i009 | 65x69 | no | 233 | 150,001 | work budget exhausted (also unsolved at 2,000,000 work / 3,606 nodes in a 64 s standalone run) |
| i010 | 65x68 | no | 121 | 150,002 | work budget exhausted (also unsolved at 2,000,000 work / 1,064 nodes in a 67 s standalone run) |

**Practice score: 600,000 / 1,000,000** (6 of 10 solved, all 10 answered in
format when the run completes within its budgets). Full-set runtime ~9.6 s,
inside the 60 s wall with ~6x headroom locally (~3x even if the grader is
2x slower). Two runs produce byte-identical outputs (verified by diff).

House baseline `line-guess 1.0.0` on the same practice set: **200,000**
(solves i001 and i003 only), in ~5 s.

## Runtime

Small and medium puzzles (i001–i006) solve in ~1.2 s total. The four 60–70
puzzles are the hard ones: random grids at ~50% density where line solving
alone stalls, and the search tree is large. Per-puzzle deterministic work
budgets (line solves) keep the whole set inside the 60 s wall: small
puzzles get small budgets, the big ones get the largest share, and every
puzzle always writes an answer. Total worst case is now ~0.75M line solves
at ~65k solves/s (~10 s); a 40 s wall-clock valve is the last resort.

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

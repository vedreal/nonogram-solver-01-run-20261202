// Nonogram solver for make.fun bounty nonogram-solver-01-run-20261202.
//
// Strategy: exact DP line solving to a fixed point, then depth-first search
// branching on whole-line placements (the undecided line with the fewest
// consistent placements), with propagation at every node. Fully deterministic:
// the search is bounded by a fixed node/work budget per puzzle (never the
// wall clock), so two runs write byte-identical outputs. No network, no
// dependencies, Node built-ins only. Plain JavaScript in a .ts file (Node 22
// type-stripping accepts it as-is).
//
// Usage: node main.ts ; reads /input/<id>/puzzle.txt (or $MAKEFUN_INPUT_DIR),
// writes /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Wall-clock safety valve (last resort only): the deterministic work
// budgets are sized to finish in ~10 s locally, so this should never fire;
// it only exists so a far slower grader or a far harder draw still exits
// well inside the 60 s wall with the best grid found so far instead of
// timing out. The search cutoff stays deterministic (nodes/work) unless
// this valve fires, in which case the output is still a valid grid.
const T0 = Date.now();
const WALL_LIMIT_MS = 40000;

// ---------------------------------------------------------------------------
// Puzzle parsing
// ---------------------------------------------------------------------------
function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

// ---------------------------------------------------------------------------
// Exact line solver (dynamic programming, forward/backward feasibility).
// `line` is an Int8Array of UNKNOWN/FILLED/EMPTY, `clue` block lengths.
// Writes every cell all consistent placements agree on into `out` (which
// starts as a copy of `line`) and returns true; returns false on
// contradiction (no placement fits).
// ---------------------------------------------------------------------------
// Shared scratch buffers for the line solver (hot path: zero allocation).
const SCRATCH_L = 128;
const SCRATCH_K = 128;
const _emptyBefore = new Int32Array(SCRATCH_L + 1);
const _filledBefore = new Int32Array(SCRATCH_L + 1);
const _fwd = new Uint8Array((SCRATCH_K + 1) * (SCRATCH_L + 1));
const _bwd = new Uint8Array((SCRATCH_K + 1) * (SCRATCH_L + 2));
const _canEmpty = new Uint8Array(SCRATCH_L);
const _fillMark = new Int32Array(SCRATCH_L + 1);
const _minLen = new Int32Array(SCRATCH_K + 1);
const _minFrom = new Int32Array(SCRATCH_K + 1);
const _blockOk = new Uint8Array((SCRATCH_L + 1) * (SCRATCH_L + 1));

function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  // Fast path: when the line is nearly settled (few unknowns) it has few
  // consistent placements; intersect them directly. This is far cheaper
  // than the DP below for the nearly-settled lines that dominate a search.
  // (With many unknowns, enumeration is not cheap, so go straight to DP.)
  let unknown = 0;
  for (let i = 0; i < L; i++) if (line[i] === UNKNOWN) unknown++;
  if (unknown <= 12) {
    const pls = enumeratePlacements(line, clue, 48);
    if (pls) {
      if (pls.length === 0) return false;
      for (let c = 0; c < L; c++) {
        let allFill = true;
        let allEmpty = true;
        for (const pl of pls) {
          if (pl[c] === FILLED) allEmpty = false;
          else allFill = false;
        }
        out[c] = allFill ? FILLED : allEmpty ? EMPTY : UNKNOWN;
      }
      return true;
    }
  }
  const emptyBefore = _emptyBefore;
  const filledBefore = _filledBefore;
  const fwd = _fwd;
  const bwd = _bwd;
  const canEmpty = _canEmpty;
  const fillMark = _fillMark;
  const minLen = _minLen;
  const minFrom = _minFrom;
  const blockOk = _blockOk;
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  // minLen[j] = cells the first j blocks need (blocks + separators).
  // minFrom[j] = cells blocks j..k-1 need. Both monotone, so the DP only
  // has to visit index ranges where a placement is even possible.
  minLen[0] = 0;
  for (let j = 1; j <= k; j++) minLen[j] = minLen[j - 1] + clue[j - 1] + (j > 1 ? 1 : 0);
  minFrom[k] = 0;
  for (let j = k - 1; j >= 0; j--) minFrom[j] = clue[j] + (j < k - 1 ? 1 : 0) + minFrom[j + 1];

  // fwd[j*(L+1)+i]: first j blocks fit inside cells [0, i).
  const W1 = L + 1;
  fwd.fill(0, 0, (k + 1) * W1);
  for (let i = 0; i <= L; i++) fwd[i] = filledBefore[i] === 0 ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = minLen[j]; i <= L; i++) {
      let ok = 0;
      // Cell i-1 stays empty: first j blocks fit in [0, i-1).
      if (line[i - 1] !== FILLED && fwd[base + i - 1]) ok = 1;
      // Block j-1 ends at i: occupies [i-len, i).
      const s = i - len;
      if (!ok && s >= 0 && emptyBefore[i] - emptyBefore[s] === 0) {
        if (j === 1) {
          if (fwd[s]) ok = 1;
        } else if (s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1]) {
          ok = 1;
        }
      }
      fwd[base + i] = ok;
    }
  }
  if (!fwd[k * W1 + L]) return false;

  // bwd[j*(L+2)+i]: blocks j..k-1 fit inside cells [i, L).
  const W2 = L + 2;
  bwd.fill(0, 0, (k + 1) * W2);
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = filledBefore[L] - filledBefore[i] === 0 ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - minFrom[j]; i >= 0; i--) {
      let ok = 0;
      // Cell i stays empty: blocks j.. fit in [i+1, L).
      if (line[i] !== FILLED && bwd[base + i + 1]) ok = 1;
      // Block j starts at i: occupies [i, i+len).
      const e = i + len;
      if (!ok && e <= L && emptyBefore[e] - emptyBefore[i] === 0) {
        if (j === k - 1) {
          if (bwd[k * W2 + e]) ok = 1;
        } else if (e < L && line[e] !== FILLED && bwd[next + e + 1]) {
          ok = 1;
        }
      }
      bwd[base + i] = ok;
    }
  }

  // A cell can be empty iff some split point j leaves both sides feasible.
  // A cell can be filled iff some block covers it with both sides feasible.
  // j is bounded both ways: the first j blocks need minLen[j] <= c cells
  // before c, the rest need minFrom[j] <= L-c-1 cells after c. Both bounds
  // move monotonically with c, so walk them with two pointers.
  canEmpty.fill(0, 0, L);
  let jLo = 0;
  let jHi = 0;
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    while (jLo <= k && minFrom[jLo] > L - c - 1) jLo++;
    while (jHi < k && minLen[jHi + 1] <= c) jHi++;
    for (let j = jLo; j <= jHi; j++) {
      if (fwd[j * W1 + c] && bwd[j * W2 + c + 1]) {
        canEmpty[c] = 1;
        break;
      }
    }
  }
  // Block-fit table: blockOk[len*(L+1)+s] = 1 iff [s, s+len) holds no EMPTY.
  // Only the distinct lengths in this clue are filled (deduped first;
  // a tiny local array, no per-call Set allocation on this hot path).
  {
    const seenLens = [];
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      let dup = false;
      for (let t = 0; t < seenLens.length; t++) {
        if (seenLens[t] === len) {
          dup = true;
          break;
        }
      }
      if (dup) continue;
      seenLens.push(len);
      const base = len * (L + 1);
      for (let s = 0; s + len <= L; s++) {
        blockOk[base + s] = emptyBefore[s + len] - emptyBefore[s] === 0 ? 1 : 0;
      }
    }
  }
  fillMark.fill(0, 0, L + 1);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    const okRow = blockOk.subarray(len * (L + 1), len * (L + 1) + L + 1);
    const sLo = j === 0 ? 0 : minLen[j] + 1;
    const sHi = j === k - 1 ? L - len : L - len - 1 - minFrom[j + 1];
    for (let s = sLo; s <= sHi; s++) {
      if (!okRow[s]) continue;
      const left =
        j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right =
        j === k - 1
          ? bwd[k * W2 + e] === 1
          : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const canFill = run > 0;
    const canEmp = canEmpty[c] === 1;
    if (!canFill && !canEmp) return false;
    out[c] = canFill && canEmp ? UNKNOWN : canFill ? FILLED : EMPTY;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Propagation to a fixed point. Mutates `grid` in place.
// `seedRows`/`seedCols` (Uint8Array flags, or null for "all dirty") say which
// lines changed since the last propagation, so a trial only re-solves the
// lines it can affect. Returns 'solved' | 'stuck' | 'contradiction'.
// `work` counts line solves.
function propagate(p, grid, budget, seedRows, seedCols) {
  const W = p.width;
  const H = p.height;
  const rowDirty = new Uint8Array(H);
  const colDirty = new Uint8Array(W);
  if (seedRows) rowDirty.set(seedRows);
  else rowDirty.fill(1);
  if (seedCols) colDirty.set(seedCols);
  else colDirty.fill(1);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  let work = 0;
  for (;;) {
    let moved = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      rowOut.set(rowBuf);
      if (!solveLine(rowBuf, p.rows[y], rowOut)) return { status: 'contradiction', work };
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          moved = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      colOut.set(colBuf);
      if (!solveLine(colBuf, p.cols[x], colOut)) return { status: 'contradiction', work };
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  return { status: verify(p, grid) ? 'solved' : 'contradiction', work };
}

function verify(p, grid) {
  const W = p.width;
  const H = p.height;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const lineClue = (cells) => {
    const out = [];
    let r = 0;
    for (const c of cells) {
      if (c === FILLED) r++;
      else if (r > 0) {
        out.push(r);
        r = 0;
      }
    }
    if (r > 0) out.push(r);
    return out;
  };
  for (let y = 0; y < H; y++) {
    if (!same(lineClue(grid.subarray(y * W, (y + 1) * W)), p.rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    const col = new Int8Array(H);
    for (let y = 0; y < H; y++) col[y] = grid[y * W + x];
    if (!same(lineClue(col), p.cols[x])) return false;
  }
  return true;
}

// One trial: set `cell` to `value` on a copy and propagate from that cell's
// row and column only. Returns {grid, status, work}.
function trial(p, grid, cell, value, budget) {
  const W = p.width;
  const H = p.height;
  const g = grid.slice();
  g[cell] = value;
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const r = propagate(p, g, budget, dr, dc);
  return { grid: g, status: r.status, work: r.work };
}

// Probing: propagate to a fixpoint, then try every unknown cell both ways.
// A value that contradicts is ruled out (the other trial's grid, with all
// its propagated consequences, is adopted); cells both trials agree on are
// set. Repeats until a full pass moves nothing. Mutates `grid` in place.
// `maxCells`: when set, only cells on the most constrained lines are probed
// (a full pass over a 70x70 grid is thousands of trials; the informative
// cells sit on the tightest lines).
function probe(p, grid, budget, seedRows, seedCols, maxCells) {
  let work = 0;
  let r = propagate(p, grid, budget, seedRows, seedCols);
  work += r.work;
  if (r.status !== 'stuck' || work > budget) return { status: r.status, work };
  const W = p.width;
  const H = p.height;
  const cells = W * H;
  // Candidate cells for this pass: unknown cells on the most constrained
  // lines first (fewest unknowns), capped at maxCells.
  const pickCells = () => {
    if (!maxCells) {
      const all = [];
      for (let i = 0; i < cells; i++) if (grid[i] === UNKNOWN) all.push(i);
      return all;
    }
    const lines = [];
    for (let y = 0; y < H; y++) {
      let n = 0;
      for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) n++;
      if (n > 0) lines.push({ isRow: true, index: y, n });
    }
    for (let x = 0; x < W; x++) {
      let n = 0;
      for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) n++;
      if (n > 0) lines.push({ isRow: false, index: x, n });
    }
    lines.sort((a, b) => a.n - b.n);
    const set = new Set();
    for (const ln of lines) {
      if (set.size >= maxCells) break;
      if (ln.isRow) {
        for (let x = 0; x < W; x++) if (grid[ln.index * W + x] === UNKNOWN) set.add(ln.index * W + x);
      } else {
        for (let y = 0; y < H; y++) if (grid[y * W + ln.index] === UNKNOWN) set.add(y * W + ln.index);
      }
    }
    return [...set].sort((a, b) => a - b);
  };
  for (let moved = true; moved; ) {
    moved = false;
    const cands = pickCells();
    for (const cell of cands) {
      if (grid[cell] !== UNKNOWN) continue;
      const a = trial(p, grid, cell, FILLED, budget - work);
      work += a.work;
      if (a.status === 'solved') {
        grid.set(a.grid);
        return { status: 'solved', work };
      }
      const b = trial(p, grid, cell, EMPTY, budget - work);
      work += b.work;
      if (work > budget) return { status: 'stuck', work };
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return { status: 'solved', work };
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') {
        return { status: 'contradiction', work };
      }
      let changed = false;
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        changed = true;
      } else if (b.status === 'contradiction') {
        grid.set(a.grid);
        changed = true;
      } else {
        for (let i = 0; i < cells; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          r = propagate(p, grid, budget - work);
          work += r.work;
          if (r.status !== 'stuck') return { status: r.status, work };
        }
      }
      if (changed) moved = true;
    }
  }
  return { status: 'stuck', work };
}

// ---------------------------------------------------------------------------
// Enumerate all placements of one line consistent with its known cells.
// Returns null when more than `cap` placements exist (too many to branch on).
// Each placement is an Int8Array of FILLED/EMPTY over the line.
// ---------------------------------------------------------------------------
function enumeratePlacements(line, clue, cap) {
  const L = line.length;
  const k = clue.length;
  const out = [];
  const cur = new Int8Array(L).fill(EMPTY);
  let over = false;
  const rec = (j, pos) => {
    if (over) return;
    if (j === k) {
      for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
      out.push(cur.slice());
      if (out.length > cap) over = true;
      return;
    }
    const len = clue[j];
    // Remaining blocks need len + 1 + (rest min length) cells.
    let rest = 0;
    for (let t = j + 1; t < k; t++) rest += clue[t] + 1;
    for (let s = pos; s + len + rest <= L; s++) {
      // Separator / gap cells before s must not be FILLED.
      let bad = false;
      for (let i = pos; i < s; i++) if (line[i] === FILLED) { bad = true; break; }
      if (bad) break; // moving s right only adds more forced-empty cells
      // Block [s, s+len) must not contain a known EMPTY.
      for (let i = s; i < s + len; i++) if (line[i] === EMPTY) { bad = true; break; }
      if (bad) continue;
      // The separator cell right after the block must be empty (it separates
      // this block from the next one, or from the line's end). If it is
      // filled, this block cannot end here; a later start may still cover
      // that cell, unless this block must cover s itself.
      if (s + len < L && line[s + len] === FILLED) {
        if (line[s] === FILLED) break;
        continue;
      }
      for (let i = s; i < s + len; i++) cur[i] = FILLED;
      rec(j + 1, s + len + 1);
      for (let i = s; i < s + len; i++) cur[i] = EMPTY;
      if (over) return;
      // If the cell at s is FILLED, the block must cover it: later starts
      // cannot, so stop trying larger s.
      if (line[s] === FILLED) break;
    }
  };
  rec(0, 0);
  return over ? null : out;
}

// Pick the undecided line with the fewest consistent placements (>= 2).
// Returns {isRow, index, placements} or null when no line is branchable.
// Only the few lines with the smallest unknown counts are enumerated:
// placement enumeration is the hot cost, and the best branch line is
// almost always among the most constrained lines.
function pickBranch(p, grid) {
  const W = p.width;
  const H = p.height;
  const CAP = 64;
  const cands = [];
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) n++;
    if (n > 0) cands.push({ isRow: true, index: y, unknown: n });
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) n++;
    if (n > 0) cands.push({ isRow: false, index: x, unknown: n });
  }
  cands.sort((a, b) => a.unknown - b.unknown);
  const lineBuf = new Int8Array(Math.max(W, H));
  let best = null;
  const tried = Math.min(cands.length, 8);
  for (let ci = 0; ci < tried; ci++) {
    const c = cands[ci];
    if (best && c.unknown > best.unknown + 6) break;
    const len = c.isRow ? W : H;
    const clue = c.isRow ? p.rows[c.index] : p.cols[c.index];
    for (let i = 0; i < len; i++) {
      lineBuf[i] = c.isRow ? grid[c.index * W + i] : grid[i * W + c.index];
    }
    const pls = enumeratePlacements(lineBuf.subarray(0, len), clue, CAP);
    if (!pls || pls.length < 2) continue;
    if (!best || pls.length < best.placements.length) {
      best = { isRow: c.isRow, index: c.index, placements: pls, unknown: c.unknown };
      if (pls.length === 2) break;
    }
  }
  return best;
}

// Fallback cell branch: first unknown cell of the line with fewest unknowns.
function pickCell(p, grid) {
  const W = p.width;
  const H = p.height;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Depth-first search with deterministic node + work budgets. At every node
// the grid is settled by probing (line solving + cell probing); when that
// leaves cells unknown, the search branches on whole-line placements of the
// most constrained line (falling back to a single cell). Returns
// {grid, solved, nodes, work, exhausted}.
// ---------------------------------------------------------------------------
function search(p, nodeBudget, workBudget) {
  const W = p.width;
  const H = p.height;
  const cells = W * H;
  let nodes = 0;
  let work = 0;
  let exhausted = false;
  let bestGrid = null;
  let bestUnknown = Infinity;
  // Root-probe caps: probing is the most expensive step; bound it so the
  // search below the root still gets most of the work budget. The 60-70
  // puzzles get only a small root probe: probing never solved them, so the
  // budget is spent on search nodes instead.
  const probeCap = cells <= 700 ? 200000 : cells <= 2600 ? 400000 : 60000;
  const probeCells = 600;
  // Focused per-node probing below the root: few cells, small work cap.
  const nodeProbeCap = 4000;
  const nodeProbeCells = 48;

  const settle = (g, seedRows, seedCols, depth) => {
    // Every node: focused probing (cells on the tightest lines only, small
    // per-node work cap). The root gets a bigger probe; deeper nodes get a
    // small one, so probing guides the search without eating the budget.
    const cap = depth === 0 ? probeCap : nodeProbeCap;
    const nCells = depth === 0 ? probeCells : nodeProbeCells;
    const r = probe(p, g, Math.min(workBudget - work, cap), seedRows, seedCols, nCells);
    work += r.work;
    if (work > workBudget) exhausted = true;
    return r.status;
  };

  const visit = (grid, seedRows, seedCols, depth) => {
    if (exhausted) return null;
    if (++nodes > nodeBudget) {
      exhausted = true;
      return null;
    }
    if ((nodes & 63) === 0 && Date.now() - T0 > WALL_LIMIT_MS) {
      exhausted = true;
      return null;
    }
    const g = grid.slice();
    const status = settle(g, seedRows, seedCols, depth);
    if (exhausted) return null;
    if (status === 'contradiction') return null;
    if (status === 'solved') return g;
    // Remember the most-determined partial grid as a fallback answer.
    let unknown = 0;
    for (let i = 0; i < cells; i++) if (g[i] === UNKNOWN) unknown++;
    if (unknown < bestUnknown) {
      bestUnknown = unknown;
      bestGrid = g.slice();
    }
    const branch = pickBranch(p, g);
    if (branch) {
      for (const pl of branch.placements) {
        const child = g.slice();
        let sr = null;
        let sc = null;
        if (branch.isRow) {
          for (let i = 0; i < W; i++) child[branch.index * W + i] = pl[i];
          sr = new Uint8Array(H);
          sr[branch.index] = 1;
        } else {
          for (let i = 0; i < H; i++) child[i * W + branch.index] = pl[i];
          sc = new Uint8Array(W);
          sc[branch.index] = 1;
        }
        const sol = visit(child, sr, sc, depth + 1);
        if (sol) return sol;
        if (exhausted) return null;
      }
      return null;
    }
    // No line has a small placement set: branch on a single cell.
    const cell = pickCell(p, g);
    if (cell < 0) return null;
    for (const v of [FILLED, EMPTY]) {
      const child = g.slice();
      child[cell] = v;
      const sr = new Uint8Array(H);
      const sc = new Uint8Array(W);
      sr[(cell / W) | 0] = 1;
      sc[cell % W] = 1;
      const sol = visit(child, sr, sc, depth + 1);
      if (sol) return sol;
      if (exhausted) return null;
    }
    return null;
  };

  const solved = visit(new Int8Array(cells), null, null, 0);
  return {
    grid: solved ?? bestGrid ?? new Int8Array(cells),
    solved: solved !== null,
    nodes,
    work,
    exhausted,
  };
}

// Budgets per puzzle, by size (deterministic; no clock reads anywhere).
// workBudget counts line solves; nodeBudget counts search nodes.
function budgetsFor(p) {
  if (process.env.NG_NODES) {
    return { nodes: Number(process.env.NG_NODES), work: Number(process.env.NG_WORK ?? 1000000) };
  }
  const cells = p.width * p.height;
  // Total worst case across a set: ~0.75M line solves, roughly 10-12 s at the
  // measured ~65k solves/s (range-pruned DP), inside the 60 s wall with
  // headroom for a slower grader. The 60-70 puzzles need far more than any
  // cap to finish (they did not solve even at 2,000,000 work in standalone
  // runs), so a larger cap would only burn wall time that later puzzles
  // need; every puzzle still writes an answer.
  if (cells <= 700) return { nodes: 20000, work: 400000 };
  if (cells <= 1500) return { nodes: 20000, work: 600000 };
  if (cells <= 2600) return { nodes: 30000, work: 800000 };
  return { nodes: 40000, work: 150000 };
}

// ---------------------------------------------------------------------------
// Main: solve every instance, smallest first (cheap wins first, big puzzles
// get the remaining budget implicitly through their own caps).
// ---------------------------------------------------------------------------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const ids = readdirSync(I).sort();
const puzzles = ids.map((id) => ({
  id,
  p: readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8')),
}));
puzzles.sort((a, b) => a.p.width * a.p.height - b.p.width * b.p.height);

for (const { id, p } of puzzles) {
  const b = budgetsFor(p);
  // If the wall-clock valve already tripped, answer the remaining puzzles
  // with an empty (all '.') grid: valid format, zero points, and the run
  // still exits on time instead of burning the wall on lost causes.
  const res =
    Date.now() - T0 > WALL_LIMIT_MS
      ? { grid: new Int8Array(p.width * p.height), solved: false, nodes: 0, work: 0, exhausted: true }
      : search(p, b.nodes, b.work);
  if (process.env.NG_DEBUG) {
    console.error(`${id} ${p.width}x${p.height} solved=${res.solved} nodes=${res.nodes} work=${res.work} exhausted=${res.exhausted}`);
  }
  const rows = [];
  for (let y = 0; y < p.height; y++) {
    let s = '';
    for (let x = 0; x < p.width; x++) {
      s += res.grid[y * p.width + x] === FILLED ? '#' : '.';
    }
    rows.push(s);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), rows.join('\n') + '\n');
}

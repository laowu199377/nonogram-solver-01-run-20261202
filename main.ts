// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
// Written from scratch: an exact DP line solver, constraint propagation to a
// fixed point, and depth-first search that branches on a whole line's
// completions (falling back to a single cell). Deterministic by design: no
// clock, no randomness, no environment input; every search cut is a count of
// line solves, so two runs write the same bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

const DEBUG = process.env.NONO_DEBUG === '1';

// ---------- puzzle parsing ----------

function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

function gridText(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  const out = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += grid[y * W + x] === FILLED ? '#' : '.';
    out.push(s);
  }
  return out.join('\n') + '\n';
}

/** The block lengths of a line of cells. */
function lineClueOf(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

const sameClue = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  for (let y = 0; y < H; y++) {
    if (!sameClue(lineClueOf(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  }
  const col = new Int8Array(H);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) col[y] = grid[y * W + x];
    if (!sameClue(lineClueOf(col), cols[x])) return false;
  }
  return true;
}

/** Whether a full line's cells match its clue. */
function lineMatches(buf, len, clue) {
  let bi = 0;
  let run = 0;
  for (let i = 0; i < len; i++) {
    if (buf[i] === FILLED) run++;
    else if (run > 0) {
      if (bi >= clue.length || clue[bi] !== run) return false;
      bi++;
      run = 0;
    }
  }
  if (run > 0) {
    if (bi >= clue.length || clue[bi] !== run) return false;
    bi++;
  }
  return bi === clue.length;
}

// ---------- exact line solver (forward/backward feasibility DP) ----------
// Scratch buffers, reused across calls; calls are sequential, never nested.
const MAXL = 256;
const MAXK = 128;
const fwd = new Uint8Array((MAXK + 1) * (MAXL + 1));
const bwd = new Uint8Array((MAXK + 1) * (MAXL + 2));
const preE = new Int32Array(MAXL + 1);
const preF = new Int32Array(MAXL + 1);
const canE = new Uint8Array(MAXL);
const canF = new Uint8Array(MAXL);
const fillMark = new Int32Array(MAXL + 1);

// Fill the fwd/bwd tables for `line` (length L) against `clue` (length k).
// fwd[j][i]: blocks 0..j-1 fit in [0, i). bwd[j][i]: blocks j..k-1 fit in [i, L).
// Returns false when no placement fits (a contradiction).
function analyzeLine(line, clue) {
  const L = line.length;
  const k = clue.length;
  preE[0] = 0;
  preF[0] = 0;
  for (let i = 0; i < L; i++) {
    preE[i + 1] = preE[i] + (line[i] === EMPTY ? 1 : 0);
    preF[i + 1] = preF[i] + (line[i] === FILLED ? 1 : 0);
  }
  const W1 = L + 1;
  const W2 = L + 2;
  for (let i = 0; i <= L; i++) fwd[i] = preF[i] === 0 ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    fwd[j * W1] = 0;
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && preE[i] - preE[s] === 0) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
        }
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = preF[L] - preF[i] === 0 ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    bwd[j * W2 + L] = 0;
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      if (!ok) {
        const e = i + len;
        if (e <= L && preE[e] - preE[i] === 0) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1;
          else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
        }
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }
  return true;
}

// Solve one line exactly: write every cell all consistent placements agree on
// into `out`; return false on contradiction.
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  if (!analyzeLine(line, clue)) return false;
  const W1 = L + 1;
  const W2 = L + 2;
  for (let c = 0; c < L; c++) {
    let e = 0;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
        e = 1;
        break;
      }
    }
    canE[c] = e;
  }
  fillMark.fill(0, 0, L + 1);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (preE[s + len] - preE[s] !== 0) continue;
      const left =
        j === 0
          ? fwd[s] === 1
          : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e2 = s + len;
      const right =
        j === k - 1
          ? bwd[k * W2 + e2] === 1
          : e2 < L && line[e2] !== FILLED && bwd[(j + 1) * W2 + e2 + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e2]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    canF[c] = run > 0 ? 1 : 0;
  }
  for (let c = 0; c < L; c++) {
    if (line[c] !== UNKNOWN) {
      out[c] = line[c];
      continue;
    }
    const f = canF[c] === 1;
    const e = canE[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// ---------- propagation ----------

// Line solving to a fixed point on `grid` (changed in place). `seed` optionally
// {rows, cols}: the only lines that may have changed since the grid was last at
// a fixed point; otherwise every line is dirty. A warm start reaches the same
// fixed point as a full one, for far less work.
// Returns 'solved' | 'stuck' | 'contradiction' | 'over' (work budget spent).
function propagate(puzzle, grid, ctx, seed) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = ctx.rowDirty;
  const colDirty = ctx.colDirty;
  rowDirty.fill(0);
  colDirty.fill(0);
  if (seed) {
    for (const y of seed.rows) rowDirty[y] = 1;
    for (const x of seed.cols) colDirty[x] = 1;
  } else {
    rowDirty.fill(1);
    colDirty.fill(1);
  }
  const rowBuf = ctx.rowBuf;
  const rowOut = ctx.rowOut;
  const colBuf = ctx.colBuf;
  const colOut = ctx.colOut;
  let changed = true;
  while (changed) {
    changed = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) {
        if (!lineMatches(rowBuf, W, rows[y])) return 'contradiction';
        continue;
      }
      ctx.work++;
      if (ctx.work > ctx.budget) return 'over';
      if (!solveLine(rowBuf, rows[y], rowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          changed = true;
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
      if (unknown === 0) {
        if (!lineMatches(colBuf, H, cols[x])) return 'contradiction';
        continue;
      }
      ctx.work++;
      if (ctx.work > ctx.budget) return 'over';
      if (!solveLine(colBuf, cols[x], colOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          changed = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(puzzle, grid) ? 'solved' : 'contradiction';
}

// ---------- probing ----------

// Probing on `grid` (changed in place; it must be at a fixed point when called):
// every unknown cell tried both ways, in index order, passes repeated until a
// full pass moves nothing. A value that contradicts is ruled out (the other
// trial's whole grid is then valid and copied over); the cells both trials
// agree on are set too. Every trial is warm-started from the one changed
// cell, so most trials cost only a handful of line solves. The work budget
// is the only cut: probing is what collapses the ambiguous core that line
// solving alone cannot touch. Returns 'solved' | 'contradiction' | 'stuck' |
// 'over'.
function probe(puzzle, grid, ctx) {
  const { width: W } = puzzle;
  for (;;) {
    let changed = false;
    let needPropagate = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const y = (cell / W) | 0;
      const x = cell % W;
      const seed = { rows: [y], cols: [x] };
      const gA = grid.slice();
      gA[cell] = FILLED;
      const sA = propagate(puzzle, gA, ctx, seed);
      if (ctx.work > ctx.budget) return 'over';
      if (sA === 'solved') {
        grid.set(gA);
        return 'solved';
      }
      const gB = grid.slice();
      gB[cell] = EMPTY;
      const sB = propagate(puzzle, gB, ctx, seed);
      if (ctx.work > ctx.budget) return 'over';
      if (sB === 'solved') {
        grid.set(gB);
        return 'solved';
      }
      if (sA === 'contradiction' && sB === 'contradiction') return 'contradiction';
      if (sA === 'contradiction') {
        grid.set(gB); // trial B's grid is fully propagated and valid
        changed = true;
      } else if (sB === 'contradiction') {
        grid.set(gA);
        changed = true;
      } else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && gA[i] !== UNKNOWN && gA[i] === gB[i]) {
            grid[i] = gA[i];
            changed = true;
            needPropagate = true;
          }
        }
      }
    }
    if (needPropagate) {
      const st = propagate(puzzle, grid, ctx, null);
      if (st === 'solved') return 'solved';
      if (st === 'contradiction') return 'contradiction';
      if (st === 'over') return 'over';
    }
    if (!changed) return 'stuck';
  }
}

// ---------- line completion enumeration ----------

// Enumerate the consistent completions of one line (each an array of
// FILLED/EMPTY), at most `cap` of them. analyzeLine must have just run on this
// line. Returns null when there are more than `cap` (enumeration aborted).
function enumerateLine(line, clue, cap) {
  const L = line.length;
  const k = clue.length;
  const W1 = L + 1;
  const W2 = L + 2;
  const out = [];
  const pat = new Int8Array(L).fill(EMPTY);
  let aborted = false;
  function rec(j, pos, prevEnd) {
    if (aborted) return;
    if (out.length >= cap) {
      aborted = true;
      return;
    }
    if (j === k) {
      // Tail [prevEnd, L) must hold no FILLED; the separator cell prevEnd is
      // inside that range (prevEnd is 0 when k === 0).
      if (preF[L] - preF[prevEnd] === 0) out.push(pat.slice());
      return;
    }
    if (j > 0 && line[prevEnd] === FILLED) return; // separator after last block
    const len = clue[j];
    for (let s = pos; s + len <= L; s++) {
      if (preF[s] - preF[pos] !== 0) continue; // gap must hold no FILLED
      if (preE[s + len] - preE[s] !== 0) continue; // span must hold no EMPTY
      const left =
        j === 0
          ? fwd[s] === 1
          : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e2 = s + len;
      const right =
        j === k - 1
          ? bwd[k * W2 + e2] === 1
          : e2 < L && line[e2] !== FILLED && bwd[(j + 1) * W2 + e2 + 1] === 1;
      if (!right) continue;
      for (let c = s; c < e2; c++) pat[c] = FILLED;
      rec(j + 1, e2 + 1, e2);
      for (let c = s; c < e2; c++) pat[c] = EMPTY;
      if (aborted) return;
    }
  }
  rec(0, 0, 0);
  return aborted ? null : out;
}

// ---------- depth-first search ----------

// DFS 节点上限：超过即剪枝认输，保证单题不会无限搜索。
const NODE_CAP = 100000;

function makeCtx(puzzle, budget) {
  return {
    work: 0,
    budget,
    nodes: 0,
    nodeCap: NODE_CAP,
    rowDirty: new Uint8Array(puzzle.height),
    colDirty: new Uint8Array(puzzle.width),
    rowBuf: new Int8Array(puzzle.width),
    rowOut: new Int8Array(puzzle.width),
    colBuf: new Int8Array(puzzle.height),
    colOut: new Int8Array(puzzle.height),
    colTmp: new Int8Array(puzzle.height),
    allRows: Array.from({ length: puzzle.height }, (_, i) => i),
    allCols: Array.from({ length: puzzle.width }, (_, i) => i),
  };
}

function dfs(puzzle, grid, ctx, seed) {
  ctx.nodes++;
  if (ctx.nodes > ctx.nodeCap) return null;
  const st = propagate(puzzle, grid, ctx, seed ?? null);
  if (st === 'contradiction' || st === 'over') return null;
  if (st === 'solved') return grid;
  // Probing first: it usually settles the ambiguous core without branching.
  const pr = probe(puzzle, grid, ctx);
  if (pr === 'solved') return grid;
  if (pr === 'contradiction' || pr === 'over') return null;
  const { width: W, height: H } = puzzle;
  // The lines with the fewest unknown cells, best first (rows before columns
  // on a tie, then by index): deterministic order throughout.
  const cands = [];
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0) cands.push({ isRow: true, index: y, unknowns: n, first });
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
    if (n > 0) cands.push({ isRow: false, index: x, unknowns: n, first });
  }
  if (cands.length === 0) return null;
  cands.sort((a, b) => a.unknowns - b.unknowns || (a.isRow === b.isRow ? 0 : a.isRow ? -1 : 1) || a.index - b.index);
  // Branch on the line with the fewest completions among the best few lines:
  // that is the smallest branching factor. A line whose completions exceed
  // the cap is skipped; if none qualifies, fall back to a single cell.
  let bestBranch = null;
  for (let t = 0; t < Math.min(3, cands.length); t++) {
    const cand = cands[t];
    let line;
    if (cand.isRow) {
      line = grid.subarray(cand.index * W, (cand.index + 1) * W);
    } else {
      for (let y = 0; y < H; y++) ctx.colTmp[y] = grid[y * W + cand.index];
      line = ctx.colTmp;
    }
    const clue = cand.isRow ? puzzle.rows[cand.index] : puzzle.cols[cand.index];
    ctx.work++;
    if (ctx.work > ctx.budget) return null;
    if (!analyzeLine(line, clue)) return null;
    const comps = enumerateLine(line, clue, 32);
    if (!comps || comps.length === 0) continue;
    if (!bestBranch || comps.length < bestBranch.comps.length) {
      bestBranch = { cand, comps };
      if (comps.length === 2) break; // cannot do better than a binary split
    }
  }
  if (bestBranch) {
    const { cand, comps } = bestBranch;
    if (comps.length === 1) {
      const g = grid.slice();
      if (cand.isRow) {
        for (let x = 0; x < W; x++) g[cand.index * W + x] = comps[0][x];
      } else {
        for (let y = 0; y < H; y++) g[y * W + cand.index] = comps[0][y];
      }
      const seed = cand.isRow
        ? { rows: [cand.index], cols: ctx.allCols }
        : { rows: ctx.allRows, cols: [cand.index] };
      return dfs(puzzle, g, ctx, seed);
    }
    for (const pat of comps) {
      const g = grid.slice();
      if (cand.isRow) {
        for (let x = 0; x < W; x++) g[cand.index * W + x] = pat[x];
      } else {
        for (let y = 0; y < H; y++) g[y * W + cand.index] = pat[y];
      }
      const seed = cand.isRow
        ? { rows: [cand.index], cols: ctx.allCols }
        : { rows: ctx.allRows, cols: [cand.index] };
      const r = dfs(puzzle, g, ctx, seed);
      if (r) return r;
      if (ctx.work > ctx.budget || ctx.nodes > ctx.nodeCap) return null;
    }
    return null;
  }
  // Fall back to a single cell: the first unknown cell of the best line.
  const cell = cands[0].first;
  const cy = (cell / W) | 0;
  const cx = cell % W;
  for (const v of [FILLED, EMPTY]) {
    const g = grid.slice();
    g[cell] = v;
    const r = dfs(puzzle, g, ctx, { rows: [cy], cols: [cx] });
    if (r) return r;
    if (ctx.work > ctx.budget || ctx.nodes > ctx.nodeCap) return null;
  }
  return null;
}

function solvePuzzle(puzzle, ctx) {
  const grid = new Int8Array(puzzle.width * puzzle.height);
  const r = dfs(puzzle, grid, ctx);
  if (r && verify(puzzle, r)) return r;
  return grid; // partial grid: unknowns are written as '.' (valid format, 0 points)
}

// ---------- main: one run answers the whole set ----------

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// One deterministic work budget for the whole set, shared out per puzzle from
// what is left: a hard puzzle cannot starve the ones after it, and the same
// work always gives the same answers. The per-puzzle cap is size-dependent:
// the small and mid tiers need at most ~85k line solves, so they get 120k of
// room, while a 60-70 puzzle (whose probing cannot collapse it: fresh draws
// stay ~99% unknown after line solving and probing) gets 60k and fails fast
// instead of burning the whole run.
const TOTAL_WORK = 700000;
let workLeft = TOTAL_WORK;
const ids = readdirSync(I).sort();
let remaining = ids.length;
for (const id of ids) {
  const puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const cap = puzzle.width * puzzle.height <= 2500 ? 120000 : 60000;
  const share = Math.min(cap, Math.max(1000, Math.floor(workLeft / remaining)));
  const ctx = makeCtx(puzzle, share);
  const solved = solvePuzzle(puzzle, ctx);
  workLeft -= ctx.work;
  if (workLeft < 0) workLeft = 0;
  remaining--;
  if (DEBUG) {
    console.error(`${id} ${puzzle.width}x${puzzle.height} work=${ctx.work} nodes=${ctx.nodes} solved=${verify(puzzle, solved)}`);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, solved));
}

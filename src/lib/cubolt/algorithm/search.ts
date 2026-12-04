// Three-frame phase-1 search root and table binding.

import {
  N_MOVE,
  N_MOVE_FTM,
  N_FLIP,
  N_TWIST,
  CLS_OF,
  SYM_OF,
  POW3,
  identityCube,
  multiply,
  symCube,
  getTwist,
  getFlip,
  getSliceSorted,
  getCorners,
  ftmCol,
  buildSymmetryTables,
  cloneCube,
  type Cube,
} from "./core";
import {
  moveTwist,
  moveFlip,
  moveSliceSorted,
  moveCorners,
  twistConj,
  restoreMoveTables,
} from "../tables/moveTables";
import { buildTablesViaWasm } from "../engine/tablesWasm";
import { CT_PRUN_RAW_BYTES, PHASE1_PRUN_BYTES } from "../tables/tableSizes";

export interface CuboltTables {
  moveTwist: Int16Array;
  moveFlip: Int16Array;
  moveSliceSorted: Int16Array;
  moveCorners: Int32Array;
  twistConj: Int16Array; // N_TWIST * N_SYM_D4H
  ctClssym: Uint32Array; // N_CORNERS, packed (class<<4)|sym
  fsClssym: Uint32Array; // N_FLIP * N_SLICE_SORTED, packed (class<<4)|sym
  ctPrunFtm: Uint8Array; // RAW corner distances, packed two nibbles/byte by setCuboltTables
  ctPrunStm: Uint8Array; // STM siblings
  // Active metric's phase1x24 table (5 trits/byte); one slot reused across metrics.
  phase1x24: Uint8Array;
}

// ---- decode tables (build_decode_tables) ----
const tritDec = new Uint16Array(256);

function buildDecodeTables(): void {
  for (let b = 0; b < 256; b++) {
    let v = 0;
    for (let k = 0; k < 5; k++) v |= (((b / POW3[k]) | 0) % 3) << (2 * k);
    tritDec[b] = v;
  }
}
buildDecodeTables();

// ---- coordinate helpers (engine.h) ----
function ctCoord(cs: number, twist: number): number {
  return N_TWIST * CLS_OF(cs) + twistConj[(twist << 4) | SYM_OF(cs)];
}
function fsstIndex(ss: number, flip: number, twist: number): number {
  return ctCoord(activeFsClssym[N_FLIP * ss + flip], twist);
}
// Swapped by the loader after table construction.
let activeFsClssym: Uint32Array = new Uint32Array(0);

function fsstGet(i: number): number {
  const q = Math.floor(i / 5);
  return (tritDec[activePhase1x24[q]] >> ((i - 5 * q) << 1)) & 3;
}
// Active phase1x24 table (5 trits/byte), swapped per metric.
let activePhase1x24: Uint8Array = new Uint8Array(0);

let ctTablesReady = false;
let gSlice = false; // false = FTM (18 face turns), true = STM (27 moves incl. M/E/S)

// Validate the loaded table, then select the walk's metric (the loader has it = slice).
function activateMetric(slice: boolean): void {
  if (activePhase1x24.length !== PHASE1_PRUN_BYTES || !ctTablesReady) {
    throw new Error(
      `${slice ? "STM" : "FTM"} pruning tables are not loaded (phase1x24 ${activePhase1x24.length}/${PHASE1_PRUN_BYTES} bytes). ` +
        "Re-check the tables URL and clear any cached copy.",
    );
  }
  gSlice = slice;
}

// ---- root: three axis frames (engine.h start_coords) ----
function conjugate(c: Cube, a: number, b: number): Cube {
  const r = cloneCube(symCube[a]);
  multiply(r, c);
  multiply(r, symCube[b]);
  return r;
}

export interface StartCoords {
  UD_twist: number;
  UD_flip: number;
  UD_ss: number;
  RL_twist: number;
  RL_flip: number;
  RL_ss: number;
  FB_twist: number;
  FB_flip: number;
  FB_ss: number;
  corners: number;
  UD_d: number;
  RL_d: number;
  FB_d: number;
  from: number;
}

function phasex24Depth(ss: number, flip: number, twist: number): number {
  let depthMod3 = fsstGet(fsstIndex(ss, flip, twist));
  let depth = 0;
  let t = twist,
    f = flip,
    s = ss;
  const nwalk = gSlice ? N_MOVE : N_MOVE_FTM;
  while (f !== 0 || s !== 0 || t !== 0) {
    if (depthMod3 === 0) depthMod3 = 3;
    let found = false;
    for (let m = 0; m < nwalk && !found; m++) {
      const mc = gSlice ? m : ftmCol[m];
      const t1 = moveTwist[t * N_MOVE + mc];
      const f1 = moveFlip[f * N_MOVE + mc];
      const s1 = moveSliceSorted[s * N_MOVE + mc];
      if (fsstGet(fsstIndex(s1, f1, t1)) === depthMod3 - 1) {
        depth++;
        t = t1;
        f = f1;
        s = s1;
        depthMod3--;
        found = true;
      }
    }
    if (!found)
      throw new Error("phasex24 walk-back stuck (wrong metric tables?)");
  }
  return depth;
}

function startCoords(cc: Cube): StartCoords {
  const UD_twist = getTwist(cc),
    UD_flip = getFlip(cc),
    UD_ss = getSliceSorted(cc),
    corners = getCorners(cc);
  const rl = conjugate(cc, 16, 32);
  const fb = conjugate(cc, 32, 16);
  const RL_twist = getTwist(rl),
    RL_flip = getFlip(rl),
    RL_ss = getSliceSorted(rl);
  const FB_twist = getTwist(fb),
    FB_flip = getFlip(fb),
    FB_ss = getSliceSorted(fb);
  const UD_d = phasex24Depth(UD_ss, UD_flip, UD_twist);
  const RL_d = phasex24Depth(RL_ss, RL_flip, RL_twist);
  const FB_d = phasex24Depth(FB_ss, FB_flip, FB_twist);
  const from = Math.max(UD_d, RL_d, FB_d);
  return {
    UD_twist,
    UD_flip,
    UD_ss,
    RL_twist,
    RL_flip,
    RL_ss,
    FB_twist,
    FB_flip,
    FB_ss,
    corners,
    UD_d,
    RL_d,
    FB_d,
    from,
  };
}

export interface SolveResult {
  optimalLength: number;
  nodesTotal: number; // cumulative across the deepening depths searched
  solutions: string[]; // solutions as face-turn strings
}

export interface SolveOpts {
  maxDepth?: number;
  /** Display ceiling; raw search budgets are internal to the solver. */
  solutionCap?: number;
  /** STM when true, FTM when false; derive with jobSliceMode(subgroup). */
  slice?: boolean;
  subgroup?: string;
  onlyOptimal?: boolean;
}

// One task == one contiguous slice of the walk (engine.h Task).
export interface CuboltTask {
  UD_flip: number;
  RL_flip: number;
  FB_flip: number;
  UD_twist: number;
  RL_twist: number;
  FB_twist: number;
  UD_ss: number;
  RL_ss: number;
  FB_ss: number;
  corners: number;
  UD_d: number;
  RL_d: number;
  FB_d: number;
  searchDepth: number;
}

// Invert a cubie cube for the reverse walk.
function invertCube(c: Cube): Cube {
  const inv = identityCube();
  for (let e = 0; e < 12; e++) inv.ep[c.ep[e]] = e as i8;
  for (let e = 0; e < 12; e++) inv.eo[e] = c.eo[inv.ep[e]];
  for (let k = 0; k < 8; k++) inv.cp[c.cp[k]] = k as i8;
  for (let k = 0; k < 8; k++) {
    const ori = c.co[inv.cp[k]];
    inv.co[k] = (ori >= 3 ? ori : ori ? 3 - ori : 0) as i8;
  }
  return inv;
}

// Whether a opens the deeper walk; ties fall through to the next distance, then the smallest.
function opensDeeper(a: StartCoords, b: StartCoords): boolean {
  const x = [a.UD_d, a.RL_d, a.FB_d].sort((p, q) => q - p);
  const y = [b.UD_d, b.RL_d, b.FB_d].sort((p, q) => q - p);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

// Phase-1 is not inverse-invariant; start_coords cannot carry the goal's removed rotation.
function chooseInverse(
  inv: StartCoords,
  fwd: StartCoords,
  rotatedCenters: boolean,
): boolean {
  return rotatedCenters ? false : opensDeeper(inv, fwd);
}

interface CuboltStart {
  start: StartCoords;
  solRev: boolean;
}

export function cuboltSearchStart(cc: Cube, opts: SolveOpts = {}): CuboltStart {
  const slice = opts.slice ?? false;
  activateMetric(slice); // pick the FTM/STM pruning tables before any coordinate read
  const fwd = startCoords(cc);
  const inverted = invertCube(cc);
  const inv = startCoords(inverted);
  const solRev = chooseInverse(inv, fwd, cc.rotatedCenters ?? false);
  return { start: solRev ? inv : fwd, solRev };
}

// Root task; the worker owns the move list and ban table.
export function cuboltRootTask(start: StartCoords, depth: number): CuboltTask {
  const { from: _from, ...coords } = start;
  return { ...coords, searchDepth: depth };
}

function tablesDiffer(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return false;
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return true;
  return false;
}

function checkPrunPair(
  name: string,
  ftm: Uint8Array,
  stm: Uint8Array,
  expected: number,
): void {
  for (const [label, raw] of [
    ["FTM", ftm],
    ["STM", stm],
  ] as const) {
    if (raw.length !== 0 && raw.length !== expected) {
      throw new Error(
        `${name} (${label}) is ${raw.length} bytes, expected ${expected}. The file is wrong or truncated.`,
      );
    }
  }
  if (ftm.length && stm.length && !tablesDiffer(ftm, stm)) {
    throw new Error(
      `${name}: the FTM and STM tables are identical -- one of the two files was served under the other's name.`,
    );
  }
}

// Bind tables; the single phase1x24 view tracks the shared slot the loader refills.
export function setCuboltTables(t: CuboltTables): void {
  checkPrunPair("ct_prun", t.ctPrunFtm, t.ctPrunStm, CT_PRUN_RAW_BYTES);
  activeFsClssym = t.fsClssym;
  ctTablesReady = true;
  activePhase1x24 = t.phase1x24;
}

// Release table references for cache resets.
export function clearCuboltTables(): void {
  activeFsClssym = new Uint32Array(0);
  ctTablesReady = false;
  activePhase1x24 = new Uint8Array(0);
}

// Build deterministic tables from the inlined zig wasm module.
export function buildCuboltDeterministicTables(): {
  moveTwist: Int16Array;
  moveFlip: Int16Array;
  moveSliceSorted: Int16Array;
  moveCorners: Int32Array;
  twistConj: Int16Array;
  ctClssym: Uint32Array;
  fsClssym: Uint32Array;
} {
  // symCube stays module-level for ctPrun and phase1x24; tables come from wasm.
  buildSymmetryTables();
  const w = buildTablesViaWasm();
  restoreMoveTables(w);
  return {
    moveTwist,
    moveFlip,
    moveSliceSorted,
    moveCorners,
    twistConj,
    ctClssym: w.ctClssym,
    fsClssym: w.fsClssym,
  };
}

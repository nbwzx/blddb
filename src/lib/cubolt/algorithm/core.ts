// Cubolt cubie model, ported from core.h.

import { N_SYM, N_SYM_D4H } from "./coreConstants";

export * from "./coreConstants";

// A (class, symmetry) pair packed `class << 4 | sym`.
export const CLS_OF = (v: number): number => v >>> 4;
export const SYM_OF = (v: number): number => v & 15;

export const POW3 = [1, 3, 9, 27, 81];

export interface Cube {
  cp: Int8Array; // 8 corner positions
  co: Int8Array; // 8 corner orientations (0,1,2)
  ep: Int8Array; // 12 edge positions
  eo: Int8Array; // 12 edge orientations (0,1)
  /** Whole-cube rotation removed by cube_canonical; bans the inverse walk. */
  rotatedCenters?: boolean;
  /** Removed rotation index (0..23); append it to each solution. */
  tail?: number;
}

export function identityCube(): Cube {
  const cp = new Int8Array(8);
  const co = new Int8Array(8);
  const ep = new Int8Array(12);
  const eo = new Int8Array(12);
  for (let i = 0; i < 8; i++) cp[i] = i as i8;
  for (let i = 0; i < 12; i++) ep[i] = i as i8;
  return { cp, co, ep, eo };
}

// Corner orientation composition table: CORNER_ORI[6*a + b].
const CORNER_ORI = Int8Array.from([
  0, 1, 2, 3, 4, 5, 1, 2, 0, 4, 5, 3, 2, 0, 1, 5, 3, 4, 3, 5, 4, 0, 2, 1, 4, 3,
  5, 1, 0, 2, 5, 4, 3, 2, 1, 0,
]);

const CP_SCRATCH = new Int8Array(8);
const CO_SCRATCH = new Int8Array(8);
const EP_SCRATCH = new Int8Array(12);
const EO_SCRATCH = new Int8Array(12);

// Orientation coordinate: one base-`base` digit per piece 0..n-1; piece n follows from parity.
function orientGet(arr: Int8Array, base: number, n: number): number {
  let ret = 0;
  for (let i = 0; i < n; i++) ret = base * ret + arr[i];
  return ret;
}

function cornerPermInto(cp: Int8Array, a: Cube, b: Cube): void {
  for (let c = 0; c < 8; c++) cp[c] = a.cp[b.cp[c]] as i8;
}

function cornerOriInto(co: Int8Array, a: Cube, b: Cube): void {
  for (let c = 0; c < 8; c++) {
    const i = b.cp[c];
    co[c] = CORNER_ORI[6 * a.co[i] + b.co[c]] as i8;
  }
}

function edgePermInto(ep: Int8Array, a: Cube, b: Cube): void {
  for (let e = 0; e < 12; e++) ep[e] = a.ep[b.ep[e]] as i8;
}

function edgeOriInto(eo: Int8Array, a: Cube, b: Cube): void {
  for (let e = 0; e < 12; e++) {
    const i = b.ep[e];
    eo[e] = (b.eo[e] ^ a.eo[i]) as i8;
  }
}

function cornerMultiply(a: Cube, b: Cube): void {
  cornerPermInto(CP_SCRATCH, a, b);
  cornerOriInto(CO_SCRATCH, a, b);
  for (let c = 0; c < 8; c++) {
    a.cp[c] = CP_SCRATCH[c];
    a.co[c] = CO_SCRATCH[c];
  }
}

function edgeMultiply(a: Cube, b: Cube): void {
  edgePermInto(EP_SCRATCH, a, b);
  edgeOriInto(EO_SCRATCH, a, b);
  for (let e = 0; e < 12; e++) {
    a.ep[e] = EP_SCRATCH[e];
    a.eo[e] = EO_SCRATCH[e];
  }
}

export function multiply(a: Cube, b: Cube): void {
  cornerMultiply(a, b);
  edgeMultiply(a, b);
}

// the four basic symmetries, in this order: a URF 3-cycle, F2, U4, and the LR2 mirror
const BASIC_SYM: Cube[] = [
  {
    cp: Int8Array.from([0, 4, 5, 1, 3, 7, 6, 2]),
    co: Int8Array.from([1, 2, 1, 2, 2, 1, 2, 1]),
    ep: Int8Array.from([1, 8, 5, 9, 3, 11, 7, 10, 0, 4, 6, 2]),
    eo: Int8Array.from([1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1]),
  },
  {
    cp: Int8Array.from([5, 4, 7, 6, 1, 0, 3, 2]),
    co: Int8Array.from([0, 0, 0, 0, 0, 0, 0, 0]),
    ep: Int8Array.from([6, 5, 4, 7, 2, 1, 0, 3, 9, 8, 11, 10]),
    eo: Int8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  },
  {
    cp: Int8Array.from([3, 0, 1, 2, 7, 4, 5, 6]),
    co: Int8Array.from([0, 0, 0, 0, 0, 0, 0, 0]),
    ep: Int8Array.from([3, 0, 1, 2, 7, 4, 5, 6, 11, 8, 9, 10]),
    eo: Int8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1]),
  },
  {
    cp: Int8Array.from([1, 0, 3, 2, 5, 4, 7, 6]),
    co: Int8Array.from([3, 3, 3, 3, 3, 3, 3, 3]),
    ep: Int8Array.from([2, 1, 0, 3, 6, 5, 4, 7, 9, 8, 11, 10]),
    eo: Int8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  },
];

export const symCube: Cube[] = new Array(N_SYM);
export const invIdx: number[] = new Array(N_SYM_D4H);

// The STM column of FTM move m, three to a face in URFDLB order: m = 3*face + k.
export const ftmCol = [
  0, 1, 2, 9, 10, 11, 18, 19, 20, 3, 4, 5, 12, 13, 14, 21, 22, 23,
] as const;

let gSymBuilt = false;

/** Adopt cached symmetry state. */
export function restoreSymmetryTables(cubes: Cube[], inverses: number[]): void {
  if (gSymBuilt) return;
  gSymBuilt = true;
  for (let i = 0; i < N_SYM; i++) symCube[i] = cubes[i];
  for (let i = 0; i < N_SYM_D4H; i++) invIdx[i] = inverses[i];
}

export function buildSymmetryTables(): void {
  if (gSymBuilt) return;
  gSymBuilt = true;
  const cc = identityCube();
  let idx = 0;
  for (let urf3 = 0; urf3 < 3; urf3++) {
    for (let f2 = 0; f2 < 2; f2++) {
      for (let u4 = 0; u4 < 4; u4++) {
        for (let lr2 = 0; lr2 < 2; lr2++) {
          symCube[idx++] = cloneCube(cc);
          multiply(cc, BASIC_SYM[3]);
        }
        multiply(cc, BASIC_SYM[2]);
      }
      multiply(cc, BASIC_SYM[1]);
    }
    multiply(cc, BASIC_SYM[0]);
  }
  // Every inverse is another of the first N_SYM_D4H, so the search stays inside them.
  for (let j = 0; j < N_SYM_D4H; j++) {
    for (let i = 0; i < N_SYM_D4H; i++) {
      const c = cloneCube(symCube[j]);
      cornerMultiply(c, symCube[i]); // identity iff cp[URF,UFL,ULB] fixed
      if (c.cp[0] === 0 && c.cp[1] === 1 && c.cp[2] === 2) {
        invIdx[j] = i;
        break;
      }
    }
  }
}

export function cloneCube(c: Cube): Cube {
  return {
    cp: Int8Array.from(c.cp),
    co: Int8Array.from(c.co),
    ep: Int8Array.from(c.ep),
    eo: Int8Array.from(c.eo),
  };
}

// ---- coordinates (get_* and set_*) ----

// C(n,k) over the range the slice coordinates ask for, which is n < 12 and k < 5.
const C_NK: number[][] = [
  [1, 0, 0, 0, 0],
  [1, 1, 0, 0, 0],
  [1, 2, 1, 0, 0],
  [1, 3, 3, 1, 0],
  [1, 4, 6, 4, 1],
  [1, 5, 10, 10, 5],
  [1, 6, 15, 20, 15],
  [1, 7, 21, 35, 35],
  [1, 8, 28, 56, 70],
  [1, 9, 36, 84, 126],
  [1, 10, 45, 120, 210],
  [1, 11, 55, 165, 330],
];

export function getTwist(c: Cube): number {
  return orientGet(c.co, 3, 7);
}
export function getFlip(c: Cube): number {
  return orientGet(c.eo, 2, 11);
}

// Slice-edge permutation rank, indexed by 2 bits per edge (edge - 8) in index order.
const SLICE_RANK = Uint8Array.from([
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 9, 0, 0, 13, 0, 0, 0, 0, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, 14, 0, 0, 0, 0, 0,
  0, 0, 0, 23, 0, 0, 18, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8,
  0, 0, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 11, 0,
  0, 0, 0, 0, 0, 0, 0, 15, 0, 0, 0, 0, 0, 22, 0, 0, 0, 0, 0, 19, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 17, 0, 0, 0, 0, 0, 6, 0, 0, 0, 0,
  0, 0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  21, 0, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 4,
  0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0,
]);

export function getSliceSorted(c: Cube): number {
  let a = 0;
  let code = 0;
  let x = 0;
  for (let j = 11; j >= 0; j--) {
    const e = c.ep[j];
    if (e >= 8 && e <= 11) {
      a += C_NK[11 - j][x + 1];
      code |= (e - 8) << (2 * (3 - x));
      x++;
    }
  }
  return 24 * a + SLICE_RANK[code];
}

const POP8 = new Uint8Array(256);
for (let m = 1; m < 256; m++) POP8[m] = POP8[m >> 1] + (m & 1);

export function getCorners(c: Cube): number {
  let b = 0;
  let mask = 0;
  for (let j = 0; j < 7; j++) mask |= 1 << c.cp[j];
  for (let i = 7; i > 0; i--) {
    const pi = c.cp[i];
    b = (b + POP8[mask >>> (pi + 1)]) * i;
    mask &= ~(1 << c.cp[i - 1]);
  }
  return b;
}

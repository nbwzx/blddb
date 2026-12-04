// Shared column keys and ordering for the wasm renderer.

import { REND_LET } from "../algorithm/cubeFace";
import { R_X, R_WU } from "../algorithm/rotation";
import { N_MOVE, N_MOVE_PER_AXIS } from "../algorithm/coreConstants";

// Column <-> (axis, k1, k2) helpers, ported from cubolt's subgroup.h.
interface ColAK {
  ax: number;
  k1: number;
  k2: number;
}

function stmColumn(ax: number, k1: number, k2: number): number {
  const i = k2 === 0 ? k1 - 1 : k1 === 0 ? 2 + k2 : 5 + k1;
  return N_MOVE_PER_AXIS * ax + i;
}

// Inverse of stmColumn for a valid column.
function columnAK(col: number): ColAK {
  const ax = Math.floor(col / N_MOVE_PER_AXIS);
  const i = col % N_MOVE_PER_AXIS;
  let k1: number, k2: number;
  if (i < 3) {
    k2 = 0;
    k1 = i + 1;
  } else if (i < 6) {
    k1 = 0;
    k2 = i - 2;
  } else {
    k1 = i - 5;
    k2 = 9 - i;
  }
  return { ax, k1, k2 };
}

function rendIsRot(L: number): boolean {
  return L >= R_X && L < R_WU; // 9,10,11 -> x,y,z
}

/** Inverse of a column (same axis, negated k1/k2), mirroring cubolt's tok_inv. */
function invertColumn(col: number): number {
  const { ax, k1, k2 } = columnAK(col);
  return stmColumn(ax, (4 - k1) & 3, (4 - k2) & 3);
}

// Precomputed column keys/inverses; the renderer reads them per column per solution.
export const COL_KEY = new Int32Array(N_MOVE);
export const COL_INV = new Int32Array(N_MOVE);
for (let c = 0; c < N_MOVE; c++) {
  const { ax, k1, k2 } = columnAK(c);
  COL_KEY[c] = ax * 16 + k1 * 4 + k2;
  COL_INV[c] = invertColumn(c);
}

const ASCII_CHARS = 128;
const LETTER_ID: Int8Array = (() => {
  const t = new Int8Array(ASCII_CHARS).fill(-1);
  for (let i = 0; i < REND_LET.length; i++) t[REND_LET.charCodeAt(i)] = i;
  return t;
})();

export interface StandardEntry {
  text: string;
  cm: number;
  key: string;
  index: number;
}

// Parse once into counted moves and the C comparison key.
export function standardEntry(text: string, index: number): StandardEntry {
  const n = text.length;
  let i = 0;
  let cm = 0;
  let key = "";
  while (i < n) {
    if (text.charCodeAt(i) === 32) {
      i++;
      continue;
    }
    const cc = text.charCodeAt(i);
    const L = cc < ASCII_CHARS ? LETTER_ID[cc] : -1;
    if (L < 0) return { text, index, cm: Infinity, key: text };
    i++;
    let a = 1;
    if (i < n) {
      const s = text.charCodeAt(i);
      if (s === 50) {
        a = 2;
        i++;
      } else if (s === 39) {
        a = 3;
        i++;
      }
    }
    if (i < n && text.charCodeAt(i) !== 32)
      return { text, index, cm: Infinity, key: text };
    if (!rendIsRot(L)) cm++;
    key += String.fromCharCode(L * 4 + a);
  }
  return { text, index, cm, key };
}

// Match C's rend_cmp: counted moves, move codes, then arrival.
export function compareStandard(a: StandardEntry, b: StandardEntry): number {
  return (
    a.cm - b.cm ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) ||
    a.index - b.index
  );
}

export function sortStandard(texts: string[]): string[] {
  const keyed = texts.map((text, index) => standardEntry(text, index));
  keyed.sort(compareStandard);
  return keyed.map((e) => e.text);
}

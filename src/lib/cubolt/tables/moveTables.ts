// Cubolt coordinate move tables and twist conjugation (wasm-built, mktables.c).

import {
  N_TWIST,
  N_FLIP,
  N_SLICE_SORTED,
  N_CORNERS,
  N_SYM_D4H,
  N_MOVE,
} from "../algorithm/core";
import { buildTablesViaWasm } from "../engine/tablesWasm";

let built = false;
export const moveTwist = new Int16Array(N_TWIST * N_MOVE);
export const moveFlip = new Int16Array(N_FLIP * N_MOVE);
export const moveSliceSorted = new Int16Array(N_SLICE_SORTED * N_MOVE);
export const moveCorners = new Int32Array(N_CORNERS * N_MOVE);
// twist_conj[t * N_SYM_D4H + s] = twist of (symCube[s] * set_twist(t) * symCube[invIdx[s]]).
export const twistConj = new Int16Array(N_TWIST * N_SYM_D4H);

export interface CachedMoveTables {
  moveTwist: Int16Array;
  moveFlip: Int16Array;
  moveSliceSorted: Int16Array;
  moveCorners: Int32Array;
  twistConj: Int16Array;
}

/** Adopt cached coordinate tables. */
export function restoreMoveTables(data: CachedMoveTables): void {
  if (built) return;
  built = true;
  moveTwist.set(data.moveTwist);
  moveFlip.set(data.moveFlip);
  moveSliceSorted.set(data.moveSliceSorted);
  moveCorners.set(data.moveCorners);
  twistConj.set(data.twistConj);
}

export function buildMoveTables(): void {
  if (built) return;
  restoreMoveTables(buildTablesViaWasm());
}

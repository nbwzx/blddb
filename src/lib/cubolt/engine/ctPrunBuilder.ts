// ct_prun BFS runs in wasm; the host supplies tables and steps it for progress.

import { CT_PRUN_RAW_BYTES } from "../tables/tableSizes";
import { align4, wasmOutputBase, type WasmHeapExports } from "./wasmLayout";

/** The ct_prun subset of the det-tables wasm exports. */
export interface CtPrunWasmExports extends WasmHeapExports {
  cubolt_ctprun_begin(
    out: number,
    ftm: number,
    mt: number,
    mc: number,
    tc: number,
  ): number;
  cubolt_ctprun_step(): number;
  cubolt_ctprun_done(): number;
  cubolt_ctprun_depth(): number;
}

export interface CtPrunBuilder {
  /** Run one BFS level; returns the states added, -1 when done, -2 when stalled. */
  step(): number;
  /** States written so far. */
  done(): number;
  /** BFS depth reached. */
  depth(): number;
  /** The finished table; only valid once step() returned -1. */
  result(): Uint8Array;
}

/** Start a ct_prun build: the move tables are copied in, then one BFS level per step() call. */
export function createCtPrunBuilder(
  ex: CtPrunWasmExports,
  ftm: boolean,
  moveTwist: Int16Array,
  moveCorners: Int32Array,
  twistConj: Int16Array,
): CtPrunBuilder {
  const base = wasmOutputBase(ex.cubolt_heap_base());
  // The output table comes first, the three move tables follow it.
  const mtPtr = align4(base + CT_PRUN_RAW_BYTES);
  const mcPtr = align4(mtPtr + moveTwist.byteLength);
  const tcPtr = align4(mcPtr + moveCorners.byteLength);
  const mem = new Uint8Array(ex.memory.buffer);
  const copyTable = (src: ArrayBufferView, ptr: number): void =>
    mem.set(new Uint8Array(src.buffer, src.byteOffset, src.byteLength), ptr);
  copyTable(moveTwist, mtPtr);
  copyTable(moveCorners, mcPtr);
  copyTable(twistConj, tcPtr);
  const total = ex.cubolt_ctprun_begin(base, ftm ? 1 : 0, mtPtr, mcPtr, tcPtr);
  if (total !== CT_PRUN_RAW_BYTES)
    throw new Error("cubolt ctPrun wasm failed to initialize");
  return {
    step(): number {
      return ex.cubolt_ctprun_step();
    },
    done(): number {
      return ex.cubolt_ctprun_done();
    },
    depth(): number {
      return ex.cubolt_ctprun_depth();
    },
    result(): Uint8Array {
      return new Uint8Array(
        ex.memory.buffer.slice(base, base + CT_PRUN_RAW_BYTES),
      );
    },
  };
}

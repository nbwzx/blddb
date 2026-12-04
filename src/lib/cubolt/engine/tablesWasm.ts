// Deterministic table generation through the inlined zig-built wasm module.

import { tablesWasmBytes } from "../generated/det_tables_wasm_bytes";
import {
  CT_CLSYM_BYTES,
  FS24_CLSYM_BYTES,
  N_CORNERS,
  N_FLIP,
  N_MOVE,
  N_SLICE_SORTED,
  N_SYM_D4H,
  N_TWIST,
} from "../algorithm/core";
import { align4, wasmOutputBase, type WasmHeapExports } from "./wasmLayout";
import { wasiExitImports } from "./wasmInstance";

interface WasmExports extends WasmHeapExports {
  cubolt_build_tables(ptr: number): number;
}

let moduleCache: WebAssembly.Module | null = null;

function getModule(): WebAssembly.Module {
  if (!moduleCache) {
    moduleCache = new WebAssembly.Module(tablesWasmBytes());
  }
  return moduleCache;
}

// Compiled det-tables module, shared with the ct_prun worker via postMessage.
export function tablesWasmModule(): WebAssembly.Module {
  return getModule();
}

function instantiate(): { ex: WasmExports; base: number } {
  const instance = new WebAssembly.Instance(getModule(), wasiExitImports());
  const ex = instance.exports as unknown as WasmExports;
  const base = wasmOutputBase(ex.cubolt_heap_base());
  return { ex, base };
}

interface WasmTables {
  moveTwist: Int16Array;
  moveFlip: Int16Array;
  moveSliceSorted: Int16Array;
  moveCorners: Int32Array;
  twistConj: Int16Array;
  fsClssym: Uint32Array;
  ctClssym: Uint32Array;
}

/** Build all deterministic tables. The wasm memory is released on return. */
export function buildTablesViaWasm(): WasmTables {
  const { ex, base } = instantiate();
  const length = ex.cubolt_build_tables(base);
  if (length <= 0) throw new Error("cubolt tables wasm failed to build tables");
  const bytes = new Uint8Array(ex.memory.buffer, base, length).slice();

  let p = 0;
  const take = (byteLength: number): number => {
    p = align4(p);
    const at = p;
    p += byteLength;
    return at;
  };
  const view = (byteLength: number): number =>
    bytes.byteOffset + take(byteLength);
  return {
    moveTwist: new Int16Array(
      bytes.buffer,
      view(N_TWIST * N_MOVE * 2),
      N_TWIST * N_MOVE,
    ),
    moveFlip: new Int16Array(
      bytes.buffer,
      view(N_FLIP * N_MOVE * 2),
      N_FLIP * N_MOVE,
    ),
    moveSliceSorted: new Int16Array(
      bytes.buffer,
      view(N_SLICE_SORTED * N_MOVE * 2),
      N_SLICE_SORTED * N_MOVE,
    ),
    moveCorners: new Int32Array(
      bytes.buffer,
      view(N_CORNERS * N_MOVE * 4),
      N_CORNERS * N_MOVE,
    ),
    twistConj: new Int16Array(
      bytes.buffer,
      view(N_TWIST * N_SYM_D4H * 2),
      N_TWIST * N_SYM_D4H,
    ),
    fsClssym: new Uint32Array(
      bytes.buffer,
      view(FS24_CLSYM_BYTES),
      N_FLIP * N_SLICE_SORTED,
    ),
    ctClssym: new Uint32Array(bytes.buffer, view(CT_CLSYM_BYTES), N_CORNERS),
  };
}

// Shared-wasm cubolt DFS: one instance per worker over one SAB.

import {
  cuboltWasmBytes,
  CUBOLT_WASM_EXPORTS,
} from "../generated/cubolt_wasm_bytes";
import type { CuboltTask } from "../algorithm/search";
import { N_MOVE, N_MOVE_FTM } from "../algorithm/coreConstants";
import { DEFAULT_CUBOLT_SUBGROUP } from "../platform/metric";
import { wasmExportFn, wasmImportObject } from "./wasmInstance";
import {
  CTL_CANCEL,
  cuboltWorkerOutPtr,
  cuboltWorkerRegion,
  type CuboltSolveMemory,
  type WorkerRegion,
} from "./sharedMemory";

function resetCounters(region: WorkerRegion): {
  nodesAt: number;
  droppedAt: number;
} {
  const h = region.heap32;
  const nodesAt = region.nodes / 4;
  const droppedAt = region.dropped / 4;
  h[nodesAt] = 0;
  h[nodesAt + 1] = 0;
  h[droppedAt] = 0;
  return { nodesAt, droppedAt };
}

export function combineNodes(lo: number, hi: number): number {
  return (lo >>> 0) + (hi >>> 0) * 2 ** 32;
}

function readNodes(h: Int32Array, nodesAt: number): number {
  return combineNodes(h[nodesAt], h[nodesAt + 1]);
}

/** The logical -O3 exports we call (their actual wasm names come from CUBOLT_WASM_EXPORTS). */
interface CuboltWasmExports {
  __wasm_call_ctors: () => void;
  cubolt_bind_tables: (
    mt: number,
    mf: number,
    ms: number,
    mc: number,
    tc: number,
    ctcls: number,
    fscls: number,
    ctFtm: number,
    ctStm: number,
    p1Ftm: number,
    p1Stm: number,
  ) => void;
  cubolt_set_metric: (slice: number) => void;
  cubolt_set_movelist: (slice: number, solRev: number) => void;
  cubolt_set_subgroup: (sub: number) => number;
  cubolt_set_cancel: (ptr: number) => void;
  cubolt_expand_tasks: (
    UD_flip: number,
    RL_flip: number,
    FB_flip: number,
    UD_twist: number,
    RL_twist: number,
    FB_twist: number,
    UD_ss: number,
    RL_ss: number,
    FB_ss: number,
    corners: number,
    UD_d: number,
    RL_d: number,
    FB_d: number,
    depth: number,
    split: number,
    solCap: number,
    searchDepth: number,
    tasks: number,
    taskCap: number,
    out: number,
    outCap: number,
    nodesOut: number,
    droppedOut: number,
    solutionsOut: number,
  ) => number;
  cubolt_solve_task: (
    UD_flip: number,
    RL_flip: number,
    FB_flip: number,
    UD_twist: number,
    RL_twist: number,
    FB_twist: number,
    UD_ss: number,
    RL_ss: number,
    FB_ss: number,
    corners: number,
    UD_d: number,
    RL_d: number,
    FB_d: number,
    togo: number,
    banmask: number,
    sp: number,
    sofar: number,
    sofarLen: number,
    searchDepth: number,
    rhos: number,
    accStd: number,
    cap: number,
    out: number,
    outCap: number,
    nodesOut: number,
    droppedOut: number,
  ) => number;
  stackRestore: (sp: number) => void;
  stackAlloc: (n: number) => number;
}

let modulePromise: Promise<WebAssembly.Module> | null = null;
/** Compile once; the module is structured-clonable across solve workers. */
export function cuboltWasmModule(): Promise<WebAssembly.Module> {
  modulePromise ??= WebAssembly.compile(cuboltWasmBytes()).catch(
    (error: unknown) => {
      modulePromise = null;
      throw error;
    },
  );
  return modulePromise;
}

const importDescriptors = new WeakMap<
  WebAssembly.Module,
  WebAssembly.ModuleImportDescriptor[]
>();

// Build imports from the binary's declared kinds; -O3 minifies their names.
function wasmImports(
  module: WebAssembly.Module,
  memory: WebAssembly.Memory,
): WebAssembly.Imports {
  let descriptors = importDescriptors.get(module);
  if (descriptors === undefined) {
    descriptors = WebAssembly.Module.imports(module);
    importDescriptors.set(module, descriptors);
  }
  return wasmImportObject(descriptors, memory);
}

// Map minified exports back to logical names.
function mappedExports(instance: WebAssembly.Instance): CuboltWasmExports {
  const raw = instance.exports as unknown as Record<string, unknown>;
  const get = (logical: string): unknown =>
    wasmExportFn(raw, CUBOLT_WASM_EXPORTS, logical, "cubolt");
  return {
    __wasm_call_ctors: get("___wasm_call_ctors"),
    cubolt_bind_tables: get("_cubolt_bind_tables"),
    cubolt_set_metric: get("_cubolt_set_metric"),
    cubolt_set_movelist: get("_cubolt_set_movelist"),
    cubolt_set_subgroup: get("_cubolt_set_subgroup"),
    cubolt_set_cancel: get("_cubolt_set_cancel"),
    cubolt_expand_tasks: get("_cubolt_expand_tasks"),
    cubolt_solve_task: get("_cubolt_solve_task"),
    stackRestore: get("stackRestore"),
    stackAlloc: get("stackAlloc"),
  } as unknown as CuboltWasmExports;
}

export interface CuboltExpandResult {
  count: number;
  nodes: number;
  dropped: boolean;
  /** Packed [len, cols...] records for the solCount locally found solutions. */
  flat: Int32Array;
  solCount: number;
}

interface CuboltTaskResult {
  nodes: number;
  count: number;
  nextCursor: number;
  dropped: boolean;
}

export interface CuboltWasmWorker {
  /** Switch metric/orientation/subgroup without re-instantiating. */
  setOrientation(slice: boolean, solRev: boolean, subgroup: string): void;
  /** Apply pending orientation now, before peer workers start searching. */
  prepare(): void;
  moveCount(): number;
  /** Expand one depth into shared tasks; overflow subtrees return their own solutions. */
  expand(
    task: CuboltTask,
    depth: number,
    split: number,
    solCap: number,
    tasksPtr: number,
    taskCap: number,
  ): CuboltExpandResult;
  /** Run one packed task, appending solutions at `outCursor` int32s into this region's out. */
  solvePacked(
    taskOff: number,
    cap: number,
    outCursor: number,
  ): CuboltTaskResult;
}

interface CuboltWasmWorkerOptions {
  slice?: boolean;
  solRev?: boolean;
  subgroup?: string;
  /** Only this instance binds the shared C state; peers reuse it. */
  ownsState?: boolean;
}

/** Create one worker's wasm instance over the shared memory. */
export async function createCuboltWasmWorker(
  sm: CuboltSolveMemory,
  index: number,
  compiledModule: WebAssembly.Module,
  opts: CuboltWasmWorkerOptions = {},
): Promise<CuboltWasmWorker | null> {
  const {
    slice = false,
    solRev = false,
    subgroup = DEFAULT_CUBOLT_SUBGROUP,
    ownsState = true,
  } = opts;
  try {
    // The DFS does not malloc, so the imported resize hook is never called; it only links.
    const instance = new WebAssembly.Instance(
      compiledModule,
      wasmImports(compiledModule, sm.memory),
    );
    const ex = mappedExports(instance);
    const region = cuboltWorkerRegion(sm, index);
    if (ownsState) {
      ex.__wasm_call_ctors();
      bindSharedState(ex, sm, region, slice, solRev, subgroup);
    } else {
      // C statics live in the shared memory and are already owned by the expander.
      ex.stackRestore(region.stackTop);
    }
    return makeWorker(ex, sm, region, slice, solRev, subgroup, ownsState);
  } catch (e) {
    console.warn("cubolt shared wasm unavailable:", e);
    return null;
  }
}

function bindSharedState(
  ex: CuboltWasmExports,
  sm: CuboltSolveMemory,
  region: WorkerRegion,
  slice: boolean,
  solRev: boolean,
  subgroup: string,
): number {
  const p = sm.ptrs;
  ex.stackRestore(region.stackTop); // relocate before any C call
  ex.cubolt_set_cancel(sm.control.byteOffset + CTL_CANCEL * 4);
  ex.cubolt_bind_tables(
    p.moveTwist,
    p.moveFlip,
    p.moveSliceSorted,
    p.moveCorners,
    p.twistConj,
    p.ctClssym,
    p.fsClssym,
    p.ctPrunFtm,
    p.ctPrunStm,
    p.phase1x24Ftm,
    p.phase1x24Stm,
  );
  ex.cubolt_set_metric(slice ? 1 : 0);
  ex.cubolt_set_movelist(slice ? 1 : 0, solRev ? 1 : 0);
  if (subgroup.length > 0) {
    const ptr = ex.stackAlloc(subgroup.length + 1);
    const bytes = new Uint8Array(sm.memory.buffer, ptr, subgroup.length + 1);
    for (let i = 0; i < subgroup.length; i++) bytes[i] = subgroup.charCodeAt(i);
    bytes[subgroup.length] = 0;
    return ex.cubolt_set_subgroup(ptr);
  }
  return 0;
}

function makeWorker(
  ex: CuboltWasmExports,
  sm: CuboltSolveMemory,
  region: WorkerRegion,
  slice0: boolean,
  solRev0: boolean,
  subgroup0: string,
  ownsState: boolean,
): CuboltWasmWorker {
  let slice = slice0;
  let solRev = solRev0;
  let subgroup = subgroup0;
  // Skip rebind when orientation is unchanged.
  let boundSlice = slice0;
  let boundSolRev = solRev0;
  let boundSubgroup = subgroup0;
  let moveCount = slice0 ? N_MOVE : N_MOVE_FTM;
  const sync = (): void => {
    if (!ownsState) return;
    if (
      slice === boundSlice &&
      solRev === boundSolRev &&
      subgroup === boundSubgroup
    )
      return;
    moveCount = slice ? N_MOVE : N_MOVE_FTM;
    const n = bindSharedState(ex, sm, region, slice, solRev, subgroup);
    if (n > 0) moveCount = n;
    boundSlice = slice;
    boundSolRev = solRev;
    boundSubgroup = subgroup;
  };
  return {
    setOrientation(s, r, sub): void {
      slice = s;
      solRev = r;
      subgroup = sub;
    },
    prepare(): void {
      sync();
    },
    moveCount(): number {
      return moveCount;
    },
    expand(task, depth, split, solCap, tasksPtr, taskCap): CuboltExpandResult {
      sync();
      const h = region.heap32;
      const { nodesAt, droppedAt } = resetCounters(region);
      const solAt = ex.stackAlloc(4) / 4;
      h[solAt] = 0;
      const count = ex.cubolt_expand_tasks(
        task.UD_flip,
        task.RL_flip,
        task.FB_flip,
        task.UD_twist,
        task.RL_twist,
        task.FB_twist,
        task.UD_ss,
        task.RL_ss,
        task.FB_ss,
        task.corners,
        task.UD_d,
        task.RL_d,
        task.FB_d,
        depth,
        split,
        solCap,
        task.searchDepth,
        tasksPtr,
        taskCap,
        region.out,
        region.outCap,
        region.nodes,
        region.dropped,
        solAt * 4,
      );
      const nodes = readNodes(h, nodesAt);
      // The out region holds packed [len, cols...] records; hand the renderer a view.
      const outBase = region.out / 4;
      const n = h[solAt];
      let off = outBase;
      for (let s = 0; s < n; s++) off += 1 + h[off];
      ex.stackRestore(region.stackTop);
      return {
        count,
        nodes,
        dropped: h[droppedAt] !== 0,
        flat: h.subarray(outBase, off),
        solCount: n,
      };
    },
    solvePacked(taskOff, cap, outCursor): CuboltTaskResult {
      sync();
      const h = region.heap32;
      const { nodesAt, droppedAt } = resetCounters(region);
      const taskPtr = sm.tasksPtr + taskOff;
      const t = taskPtr / 4;
      const outPtr = region.out + outCursor * 4;
      const outCap = region.outCap - outCursor;
      const n = ex.cubolt_solve_task(
        h[t],
        h[t + 1],
        h[t + 2],
        h[t + 3],
        h[t + 4],
        h[t + 5],
        h[t + 6],
        h[t + 7],
        h[t + 8],
        h[t + 9],
        h[t + 10],
        h[t + 11],
        h[t + 12],
        h[t + 13],
        h[t + 14],
        h[t + 15],
        taskPtr + 20 * 4,
        h[t + 15],
        h[t + 17],
        h[t + 18],
        h[t + 19],
        cap,
        outPtr,
        outCap,
        region.nodes,
        region.dropped,
      );
      const nodes = readNodes(h, nodesAt);
      const outBase = region.out / 4;
      let off = outCursor;
      for (let s = 0; s < n; s++) off += 1 + h[outBase + off];
      return { nodes, count: n, nextCursor: off, dropped: h[droppedAt] !== 0 };
    },
  };
}

/** Read-only views over each worker's packed [len, cols...] output. */
export function collectWorkerSolutions(sm: CuboltSolveMemory): {
  views: Int32Array[];
  count: number;
} {
  const h = new Int32Array(sm.memory.buffer as unknown as SharedArrayBuffer);
  const views: Int32Array[] = [];
  let count = 0;
  for (let i = 0; i < sm.workers; i++) {
    const n = Atomics.load(sm.workerSolved, i);
    if (n === 0) continue;
    let off = cuboltWorkerOutPtr(sm, i) / 4;
    const start = off;
    for (let s = 0; s < n; s++) off += 1 + h[off];
    views.push(h.subarray(start, off));
    count += n;
  }
  return { views, count };
}

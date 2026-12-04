// Shared SAB: tables, task control and per-worker stacks.

import {
  N_MOVE,
  N_MOVE_FTM,
  N_FLIP,
  N_TWIST,
  N_SLICE_SORTED,
  N_CORNERS,
  N_SYM_D4H,
  CT_CLSYM_BYTES,
  FS24_CLSYM_BYTES,
} from "../algorithm/coreConstants";
import type { CuboltTables } from "../algorithm/search";
import {
  PHASE1_PRUN_BYTES,
  CT_PRUN_RAW_BYTES,
  CT_PRUN_PACKED_BYTES,
} from "../tables/tableSizes";
import { CUBOLT_SOLUTION_CAP, MAX_CUBOLT_DEPTH } from "../platform/metric";
import { align16, WASM_PAGE } from "./wasmLayout";

/** At least the wasm initial memory (16 MiB) plus its stack. */
const SYS_RESERVE = 16 * 1024 * 1024;
/** One MiB covers the worker's C stack at MAX_CUBOLT_DEPTH. */
const STACK_BYTES = 1024 * 1024;
/* A stored solution holds at most MAX_CUBOLT_DEPTH columns plus its length word. */
const SOL_WORDS = MAX_CUBOLT_DEPTH + 1;
const SOL_CAP_BUCKET = 1024;

const SOFAR_BYTES = 256; // 64 int32 words, matches MOVE_CAP
const NODES_OFF = SOFAR_BYTES; // 8-byte long long
const DROPPED_OFF = SOFAR_BYTES + 8; // int
const OUT_OFF = SOFAR_BYTES + 16; // int32 solution buffer starts here (8-byte aligned)

/** 20 scalar fields + 8 prefix moves (split <= 6), packed per task. */
export const TASK_INT = 28;
const SOLVE_TASKS_CAP = 1048576;
export const SOLVE_CONTROL_INTS = 8;

// control words: next task (atomic), task count, cancel, done, dropped, cap, run generation
export const CTL_NEXT = 0;
export const CTL_COUNT = 1;
export const CTL_CANCEL = 2;
export const CTL_DONE = 3;
export const CTL_DROPPED = 4;
export const CTL_SOL_CAP = 5;
export const CTL_RUN = 6;

/* C host.h: THREAD_CAP is MAXIMUM_WAIT_OBJECTS; cpu_count() defaults to all logical cores. */
const THREAD_CAP = 64;

/** Requested search workers, capped like the C pools. */
export function cuboltThreadCount(): number {
  if (
    typeof navigator === "undefined" ||
    typeof SharedArrayBuffer === "undefined"
  )
    return 1;
  return Math.max(1, Math.min(navigator.hardwareConcurrency ?? 2, THREAD_CAP));
}

// engine.h: one worker needs roughly 32 split tasks to pay for itself.
const SPLIT_TASKS_PER_THREAD = 32;

/** C's pick_split ceiling: cap workers by the tasks the deepest possible split can produce. */
export function cuboltSolveThreadCount(
  maxDepth: number,
  slice: boolean,
  solCap = CUBOLT_SOLUTION_CAP,
): number {
  const cap = cuboltThreadCount();
  if (cap < 2 || maxDepth < 2) return 1;
  const moves = slice ? N_MOVE : N_MOVE_FTM;
  const maxSplit = Math.min(6, maxDepth - 1);
  let tasks = moves;
  for (let split = 1; split < maxSplit; split++)
    tasks = Math.floor((tasks * moves) / 2);
  // A large solution cap enlarges every worker region; keep the total SAB bounded.
  const budgetSlots = Math.max(
    1,
    Math.floor(REGION_BUDGET_BYTES / cuboltRegionBytes(solCap)),
  );
  return Math.max(
    1,
    Math.min(cap, budgetSlots, Math.floor(tasks / SPLIT_TASKS_PER_THREAD)),
  );
}

/** Pointers passed to cubolt_bind_tables; ct_prun is packed. */
interface TablePtrs {
  moveTwist: number;
  moveFlip: number;
  moveSliceSorted: number;
  moveCorners: number;
  twistConj: number;
  ctClssym: number;
  fsClssym: number;
  ctPrunFtm: number;
  ctPrunStm: number;
  phase1x24Ftm: number;
  phase1x24Stm: number;
}

export interface CuboltSharedMemory {
  memory: WebAssembly.Memory;
  tables: CuboltTables;
  ctPackedFtm: Uint8Array;
  ctPackedStm: Uint8Array;
  ptrs: TablePtrs;
  /** Active solve threads; region slots may be provisioned for more (see regionSlots). */
  workers: number;
  /** Provisioned per-worker regions; >= workers so thread-count changes skip the recopy. */
  regionSlots: number;
  regionBytes: number;
  stackBytes: number;
  // Layout bucket only; the live per-search cap is CTL_SOL_CAP.
  capBucket: number;
  outCap: number;
  regionsPtr: number;
  control: Int32Array;
  tasks: Int32Array;
  tasksPtr: number;
  workerSolved: Int32Array;
  workerNodesLo: Int32Array;
  workerNodesHi: Int32Array;
}

/** Solve workers only need the memory layout, not the main-thread table views. */
export type CuboltSolveMemory = Omit<
  CuboltSharedMemory,
  "tables" | "ctPackedFtm" | "ctPackedStm" | "capBucket"
>;

export interface WorkerRegion {
  stackTop: number; // stack grows DOWN from here
  sofar: number;
  nodes: number;
  dropped: number;
  out: number;
  outCap: number;
  heap32: Int32Array;
}

/** Nearby solution limits share one layout, so changing the cap does not recopy the tables. */
export function cuboltSolCapBucket(cap: number): number {
  return Math.ceil(Math.max(1, cap) / SOL_CAP_BUCKET) * SOL_CAP_BUCKET;
}

// Over-provision regions to skip table recopies when the thread count changes.
const REGION_BUDGET_BYTES = 256 * 1024 * 1024;

function cuboltRegionBytes(solCap: number): number {
  const outCap = cuboltSolCapBucket(solCap) * SOL_WORDS;
  return STACK_BYTES + align16(OUT_OFF + outCap * 4);
}

/** How many worker regions to provision: up to the thread cap, within the region budget. */
export function cuboltRegionSlots(workers: number, solCap: number): number {
  const max = cuboltThreadCount();
  const byBudget = Math.max(
    workers,
    Math.floor(REGION_BUDGET_BYTES / cuboltRegionBytes(solCap)),
  );
  return Math.min(max, byBudget);
}

export function createCuboltSharedMemory(
  workers: number,
  solCap: number,
  regionSlots: number = workers,
): CuboltSharedMemory {
  if (regionSlots < workers)
    throw new Error(
      `cubolt region slots (${regionSlots}) below the active workers (${workers})`,
    );
  const cap = cuboltSolCapBucket(solCap);
  const outCap = cap * SOL_WORDS;
  const scratchBytes = align16(OUT_OFF + outCap * 4);
  const regionBytes = STACK_BYTES + scratchBytes;

  // Slot order must match cubolt_bind_tables; JS needs raw ct while wasm needs packed ct.
  const slots: { name: string; bytes: number }[] = [
    { name: "moveTwist", bytes: N_TWIST * N_MOVE * 2 },
    { name: "moveFlip", bytes: N_FLIP * N_MOVE * 2 },
    { name: "moveSliceSorted", bytes: N_SLICE_SORTED * N_MOVE * 2 },
    { name: "moveCorners", bytes: N_CORNERS * N_MOVE * 4 },
    { name: "twistConj", bytes: N_TWIST * N_SYM_D4H * 2 },
    { name: "ctClssym", bytes: CT_CLSYM_BYTES },
    { name: "fsClssym", bytes: FS24_CLSYM_BYTES },
    { name: "ctPrunFtmRaw", bytes: CT_PRUN_RAW_BYTES },
    { name: "ctPrunStmRaw", bytes: CT_PRUN_RAW_BYTES },
    { name: "ctPrunFtmPacked", bytes: CT_PRUN_PACKED_BYTES },
    { name: "ctPrunStmPacked", bytes: CT_PRUN_PACKED_BYTES },
    { name: "phase1x24", bytes: PHASE1_PRUN_BYTES },
  ];
  const off: Record<string, number> = {};
  const sizes: Record<string, number> = {};
  let cursor = SYS_RESERVE;
  for (const s of slots) {
    cursor = align16(cursor);
    off[s.name] = cursor;
    sizes[s.name] = s.bytes;
    cursor += s.bytes;
  }
  const tablesEnd = align16(cursor);
  const controlPtr = tablesEnd;
  const tasksPtr = controlPtr + SOLVE_CONTROL_INTS * 4;
  const solvedPtr = tasksPtr + SOLVE_TASKS_CAP * TASK_INT * 4;
  // Per-worker counters span all provisioned slots so active-worker changes only re-view.
  const nodesLoPtr = solvedPtr + regionSlots * 4;
  const nodesHiPtr = nodesLoPtr + regionSlots * 4;
  const regionsPtr = align16(nodesHiPtr + regionSlots * 4);
  const bytes = align16(regionsPtr + regionSlots * regionBytes);
  const pages = Math.ceil(bytes / WASM_PAGE);
  // shared memory requires an explicit maximum; pin it so no instance can grow past the layout.
  const memory = new WebAssembly.Memory({
    initial: pages,
    maximum: pages,
    shared: true,
  });
  const sab = memory.buffer as unknown as SharedArrayBuffer;
  const view = <T>(
    name: string,
    Ctor: new (b: ArrayBufferLike, o: number, l: number) => T,
  ): T =>
    new Ctor(
      sab,
      off[name],
      sizes[name] /
        (Ctor as unknown as { BYTES_PER_ELEMENT: number }).BYTES_PER_ELEMENT,
    );

  const tables: CuboltTables = {
    moveTwist: view("moveTwist", Int16Array),
    moveFlip: view("moveFlip", Int16Array),
    moveSliceSorted: view("moveSliceSorted", Int16Array),
    moveCorners: view("moveCorners", Int32Array),
    twistConj: view("twistConj", Int16Array),
    ctClssym: view("ctClssym", Uint32Array),
    fsClssym: view("fsClssym", Uint32Array),
    ctPrunFtm: view("ctPrunFtmRaw", Uint8Array),
    ctPrunStm: view("ctPrunStmRaw", Uint8Array),
    phase1x24: view("phase1x24", Uint8Array),
  };
  const ptrs: TablePtrs = {
    moveTwist: off.moveTwist,
    moveFlip: off.moveFlip,
    moveSliceSorted: off.moveSliceSorted,
    moveCorners: off.moveCorners,
    twistConj: off.twistConj,
    ctClssym: off.ctClssym,
    fsClssym: off.fsClssym,
    ctPrunFtm: off.ctPrunFtmPacked,
    ctPrunStm: off.ctPrunStmPacked,
    // Both metric pointers alias the one resident slot; set_metric picks which to read.
    phase1x24Ftm: off.phase1x24,
    phase1x24Stm: off.phase1x24,
  };
  return {
    memory,
    tables,
    ptrs,
    workers,
    regionSlots,
    regionBytes,
    stackBytes: STACK_BYTES,
    capBucket: cap,
    outCap,
    regionsPtr,
    control: new Int32Array(sab, controlPtr, SOLVE_CONTROL_INTS),
    tasks: new Int32Array(sab, tasksPtr, SOLVE_TASKS_CAP * TASK_INT),
    tasksPtr,
    workerSolved: new Int32Array(sab, solvedPtr, workers),
    workerNodesLo: new Int32Array(sab, nodesLoPtr, workers),
    workerNodesHi: new Int32Array(sab, nodesHiPtr, workers),
    ctPackedFtm: view("ctPrunFtmPacked", Uint8Array),
    ctPackedStm: view("ctPrunStmPacked", Uint8Array),
  };
}

/** Re-view per-worker counters for a different active thread count over the same SAB. */
export function withActiveWorkers(
  mem: CuboltSharedMemory,
  workers: number,
): CuboltSharedMemory {
  if (workers === mem.workers) return mem;
  if (workers > mem.regionSlots)
    throw new Error(
      `cubolt active workers (${workers}) exceed provisioned regions (${mem.regionSlots})`,
    );
  const sab = mem.memory.buffer as unknown as SharedArrayBuffer;
  return {
    ...mem,
    workers,
    workerSolved: new Int32Array(sab, mem.workerSolved.byteOffset, workers),
    workerNodesLo: new Int32Array(sab, mem.workerNodesLo.byteOffset, workers),
    workerNodesHi: new Int32Array(sab, mem.workerNodesHi.byteOffset, workers),
  };
}

// Scratch base for one worker's region: shared by the full view and the out-only accessor.
function workerScratchBase(sm: CuboltSolveMemory, index: number): number {
  if (index < 0 || index >= sm.workers)
    throw new Error(
      `cubolt worker index ${index} exceeds ${sm.workers} regions`,
    );
  return sm.regionsPtr + index * sm.regionBytes + sm.stackBytes;
}

/** Byte offset of a worker's solution buffer, without building a full-memory view. */
export function cuboltWorkerOutPtr(
  sm: CuboltSolveMemory,
  index: number,
): number {
  return workerScratchBase(sm, index) + OUT_OFF;
}

/** One worker's private stack + scratch. */
export function cuboltWorkerRegion(
  sm: CuboltSolveMemory,
  index: number,
): WorkerRegion {
  const scratch = workerScratchBase(sm, index);
  const sab = sm.memory.buffer as unknown as SharedArrayBuffer;
  return {
    stackTop: scratch,
    sofar: scratch,
    nodes: scratch + NODES_OFF,
    dropped: scratch + DROPPED_OFF,
    out: scratch + OUT_OFF,
    outCap: sm.outCap,
    heap32: new Int32Array(sab),
  };
}

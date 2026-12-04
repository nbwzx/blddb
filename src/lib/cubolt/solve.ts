// Cubolt solve entry: one worker pool, even for a single thread.

import { cubeFromScramble } from "./algorithm/cubeFace";
import { heldTurnCannotBeWritten } from "./algorithm/rotation";
import {
  cuboltSearchStart,
  type SolveOpts,
  type SolveResult,
} from "./algorithm/search";
import {
  CUBOLT_SOLUTION_CAP,
  DEFAULT_CUBOLT_SUBGROUP,
  DEFAULT_MAX_DEPTH,
  MAX_CUBOLT_DEPTH,
  MAX_CUBOLT_SCRAMBLE_CHARS,
  MAX_CUBOLT_SCRAMBLE_TOKENS,
  OPT_PROBE_CAP,
  RAW_COLUMN_CAP,
  jobSliceMode,
} from "./platform/metric";
import {
  cuboltSharedMemory,
  ensureCuboltTables,
  resetCuboltTables,
  cancelCuboltTableBuild,
  pendingTableWrites,
  type LoadProgress,
} from "./tables/cuboltTables";
import {
  CTL_CANCEL,
  cuboltSolveThreadCount,
  type CuboltSharedMemory,
} from "./engine/sharedMemory";
import { forgetTables } from "./platform/idb";
import {
  bumpCuboltRun,
  createCuboltSolvePool,
  type CuboltOrientation,
  type CuboltSolvePool,
} from "./engine/solvePool";

export interface SolveParams {
  scramble: string;
  subgroup?: string;
  maxDepth?: number;
  onlyOptimal?: boolean;
}

export interface SolveOutcome {
  result: SolveResult;
  seconds: number;
}

let poolPromise: Promise<CuboltSolvePool> | null = null;
let poolMemory: CuboltSharedMemory | null = null;
let poolThreads = 0;
let activePool: CuboltSolvePool | null = null;
let abortEpoch = 0;
const NOOP_PROGRESS = () => undefined;
const NOOP_SIGNAL = () => false;

function countScrambleTokens(s: string): number {
  let count = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (
      (c >= 97 && c <= 118) ||
      (c >= 120 && c <= 122) ||
      (c >= 65 && c <= 86) ||
      (c >= 88 && c <= 90)
    )
      count++;
  }
  return count;
}

/** Signal the current solve to stop at its next cancellation boundary. */
export function abortCuboltSolve(): void {
  abortEpoch += 1;
  // Stop an in-flight DFS immediately; cancel() also rejects the solve promise.
  const sm = cuboltSharedMemory();
  if (sm) {
    Atomics.store(sm.control, CTL_CANCEL, 1);
    bumpCuboltRun(sm);
  }
  activePool?.cancel();
  cancelCuboltTableBuild();
}

async function closeOldPool(): Promise<void> {
  if (poolPromise === null) return;
  const old = poolPromise;
  poolPromise = null;
  try {
    (await old).close();
  } catch {
    // A failed init has no live workers to close.
  }
}

function dropPoolRefs(): void {
  poolMemory = null;
  poolThreads = 0;
  activePool = null;
}

/** Free workers and shared memory while keeping the on-disk table cache. */
export function releaseCuboltEngine(): void {
  void closeOldPool();
  resetCuboltTables();
  dropPoolRefs();
}

/** Drop the on-disk cache and every in-memory table/worker bound to it. */
export async function clearCuboltCache(): Promise<void> {
  // Stop a background build, then wait for its writes before erasing so they cannot recreate files.
  const writes = pendingTableWrites();
  resetCuboltTables();
  await Promise.all(writes);
  await forgetTables();
  await closeOldPool();
  dropPoolRefs();
}

async function getPool(
  desired: number,
  initialOrientation?: CuboltOrientation,
): Promise<CuboltSolvePool> {
  const memory = cuboltSharedMemory();
  if (!memory) throw new Error("cubolt shared memory unavailable");
  // Like the upstream pool: a different thread count reopens rather than oversubscribing.
  if (
    poolPromise !== null &&
    (poolMemory !== memory || poolThreads !== desired)
  ) {
    await closeOldPool();
  }
  poolMemory = memory;
  poolThreads = desired;
  poolPromise ??= createCuboltSolvePool(
    memory,
    desired,
    initialOrientation,
  ).catch((error) => {
    poolPromise = null;
    dropPoolRefs();
    throw error;
  });
  return poolPromise;
}

export async function solveWithCubolt(
  params: SolveParams,
  onProgress?: (p: LoadProgress) => void,
  signal: () => boolean = NOOP_SIGNAL,
  onSolution?: (texts: string[]) => void,
  onStats?: (
    optimalLength: number,
    nodesTotal: number,
    seconds: number,
  ) => void,
): Promise<SolveOutcome> {
  const solveAbortEpoch = abortEpoch;
  const canceled = (): boolean => abortEpoch !== solveAbortEpoch || signal();
  const subgroup = params.subgroup ?? DEFAULT_CUBOLT_SUBGROUP;
  const slice = jobSliceMode(subgroup);
  const maxDepth = params.maxDepth ?? DEFAULT_MAX_DEPTH;
  if (
    !Number.isInteger(maxDepth) ||
    maxDepth < 1 ||
    maxDepth > MAX_CUBOLT_DEPTH
  ) {
    throw new Error(
      `cubolt maxDepth must be an integer between 1 and ${MAX_CUBOLT_DEPTH}`,
    );
  }
  if (
    params.scramble.length > MAX_CUBOLT_SCRAMBLE_CHARS ||
    countScrambleTokens(params.scramble) > MAX_CUBOLT_SCRAMBLE_TOKENS
  ) {
    throw new Error("scramble is too long");
  }
  const cc = cubeFromScramble(params.scramble);
  if (heldTurnCannotBeWritten(subgroup, cc.tail ?? 0)) {
    throw new Error(
      `the cube is held turned and ${subgroup} cannot write that rotation`,
    );
  }
  const onlyOptimal = params.onlyOptimal ?? false;
  // Only optimal mode displays one answer; normal mode keeps the safety ceiling.
  const solutionCap = onlyOptimal ? 1 : CUBOLT_SOLUTION_CAP;
  const opts: SolveOpts = {
    maxDepth,
    solutionCap,
    onlyOptimal,
    slice,
    subgroup,
  };
  // Worker slots cover raw columns; the output cap does not affect memory layout.
  const layoutCap = onlyOptimal ? OPT_PROBE_CAP : RAW_COLUMN_CAP;
  const desired = cuboltSolveThreadCount(maxDepth, slice, layoutCap);
  await ensureCuboltTables(
    onProgress ?? NOOP_PROGRESS,
    canceled,
    slice,
    desired,
    layoutCap,
  );
  // Resolve orientation before pool creation so the expander is seeded once.
  const { start, solRev } = cuboltSearchStart(cc, opts);
  const pool = await getPool(desired, { slice, solRev, subgroup });
  // A previous abort may have left the shared cancel flag set.
  const sm = cuboltSharedMemory();
  if (sm) Atomics.store(sm.control, CTL_CANCEL, 0);
  if (canceled()) throw new DOMException("cubolt solve canceled", "AbortError");
  const t0 = performance.now();
  const statsCb = onStats
    ? (optimalLength: number, nodesTotal: number): void =>
        onStats(optimalLength, nodesTotal, (performance.now() - t0) / 1000)
    : undefined;
  let result: SolveResult;
  activePool = pool;
  try {
    try {
      result = await pool.solveAll(
        { tail: cc.tail ?? 0, start, solRev, opts },
        canceled,
        onSolution,
        statsCb,
      );
    } catch (error) {
      // A user cancel leaves the threads healthy; keep the pool warm for the
      // next solve. Only real failures (overflow, crash, stall) tear it down.
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        pool.close();
        poolPromise = null;
        dropPoolRefs();
      }
      throw error;
    }
  } finally {
    activePool = null;
  }
  return { result, seconds: (performance.now() - t0) / 1000 };
}

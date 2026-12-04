// Parallel cubolt solve: expand one depth into shared tasks, then N wasm threads claim them.

import { blobWorkerUrl } from "../platform/blobWorker";
import {
  combineNodes,
  collectWorkerSolutions,
  createCuboltWasmWorker,
  cuboltWasmModule,
  type CuboltExpandResult,
  type CuboltWasmWorker,
} from "./wasm";
import {
  cuboltRootTask,
  type StartCoords,
  type CuboltTask,
  type SolveOpts,
  type SolveResult,
} from "../algorithm/search";
import {
  CUBOLT_SOLUTION_CAP,
  DEFAULT_CUBOLT_SUBGROUP,
  DEFAULT_MAX_DEPTH,
  MAX_DISPLAY_SOLUTIONS,
  OPT_PROBE_CAP,
  RAW_COLUMN_CAP,
} from "../platform/metric";
import {
  CTL_CANCEL,
  CTL_COUNT,
  CTL_DONE,
  CTL_DROPPED,
  CTL_NEXT,
  CTL_RUN,
  CTL_SOL_CAP,
  TASK_INT,
  type CuboltSharedMemory,
} from "./sharedMemory";
import { createRenderSession } from "./renderSession";

let runGeneration = 0;

/** Invalidate in-flight workers so they cannot report into the next solve. */
export function bumpCuboltRun(sm: CuboltSharedMemory): number {
  runGeneration += 1;
  Atomics.store(sm.control, CTL_RUN, runGeneration);
  return runGeneration;
}

/** Mirror cubolt's par_pass: measure the frontier one ply at a time, then fan out. */
function cuboltPickSplit(
  expander: CuboltWasmWorker,
  root: CuboltTask,
  depth: number,
  prevNodes: number,
  rawCap: number,
  sm: CuboltSharedMemory,
  threads: number,
): { split: number; expanded?: CuboltExpandResult } {
  if (threads < 2 || prevNodes < 1000 || depth < 2) return { split: 1 };
  const pass = (prevNodes * expander.moveCount()) / 2;
  const target = Math.max(32 * threads, Math.floor(pass / 20000));
  const maxSplit = Math.min(6, depth - 1);
  for (let split = 1; ; split++) {
    const probe = expander.expand(
      root,
      depth,
      split,
      rawCap,
      sm.tasksPtr,
      sm.tasks.length / TASK_INT,
    );
    if (probe.count === 0 || probe.count >= target || split === maxSplit)
      return { split, expanded: probe };
  }
}

interface ThreadOut {
  type: "ready" | "initError" | "done";
  message?: string;
  error?: string;
  run?: number;
}

export interface CuboltOrientation {
  slice: boolean;
  solRev: boolean;
  subgroup: string;
}

/** One solve's precomputed start state, shared by the pool and its search. */
interface CuboltSolvePlan {
  tail: number;
  start: StartCoords;
  solRev: boolean;
  opts: SolveOpts;
}

interface SolvePending {
  reject?: (error: Error) => void;
  cleanup?: () => void;
}

function rejectPending(pending: SolvePending, error: Error): void {
  pending.cleanup?.();
  pending.reject?.(error);
}

function rejectAll(pending: Set<SolvePending>, message: string): void {
  const error = new DOMException(message, "AbortError");
  for (const item of pending) rejectPending(item, error);
}

const OVERFLOW_ERROR = "cubolt wasm output buffer overflowed";
// Tasks advance CTL_NEXT; no movement for this long means a worker is stuck.
const STALL_MS = 120_000;
// Coarse tasks can run for minutes with no claim movement.
const COARSE_STALL_MS = 600_000;

export interface CuboltSolvePool {
  solveAll(
    plan: CuboltSolvePlan,
    signal: () => boolean,
    onSolution?: (texts: string[]) => void,
    onStats?: (optimalLength: number, nodesTotal: number) => void,
  ): Promise<SolveResult>;
  cancel(): void;
  close(): void;
}

/** Spawn N solve threads over one shared memory. Fail loudly instead of falling back. */
export async function createCuboltSolvePool(
  sm: CuboltSharedMemory,
  threads: number,
  initialOrientation?: CuboltOrientation,
): Promise<CuboltSolvePool> {
  const workers: Worker[] = [];
  const pendingCalls = new Set<SolvePending>();
  // Redirect crashes to the active phase; a settled promise's reject is a no-op.
  const crashRef: { current: ((error: Error) => void) | null } = {
    current: null,
  };
  let readyTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const [url, module] = await Promise.all([
      blobWorkerUrl("/cubolt/solve-thread-worker.js"),
      cuboltWasmModule(),
    ]);
    // The expander alone binds the shared C state.
    const expander = await createCuboltWasmWorker(sm, 0, module, {
      slice: initialOrientation?.slice ?? false,
      solRev: initialOrientation?.solRev ?? false,
      subgroup: initialOrientation?.subgroup ?? DEFAULT_CUBOLT_SUBGROUP,
    });
    if (!expander) throw new Error("cubolt wasm expander unavailable");
    let ready = 0;
    let markReady: (() => void) | undefined;
    let failReady: ((error: Error) => void) | undefined;
    readyTimer = setTimeout(() => {
      failReady?.(new Error("cubolt solve threads failed to start"));
    }, 30_000);
    const allReady = new Promise<void>((resolve, reject) => {
      markReady = () => {
        clearTimeout(readyTimer);
        resolve();
      };
      failReady = (error) => {
        clearTimeout(readyTimer);
        reject(error);
      };
    });
    allReady.catch(() => undefined);
    for (let i = 0; i < threads; i++) {
      const w = new Worker(url);
      w.onmessage = (e: MessageEvent<ThreadOut>) => {
        const d = e.data;
        if (d.type === "ready") {
          if (++ready === threads) markReady?.();
        } else if (d.type === "initError")
          failReady?.(new Error(d.message ?? "solve thread init failed"));
      };
      w.onerror = (err) => {
        const error = new Error(err.message || "solve thread crashed");
        if (crashRef.current !== null) {
          crashRef.current(error);
        } else {
          failReady?.(error);
        }
      };
      w.postMessage({
        type: "init",
        memory: sm.memory,
        module,
        workers: threads,
        regionBytes: sm.regionBytes,
        stackBytes: sm.stackBytes,
        outCap: sm.outCap,
        regionsPtr: sm.regionsPtr,
        ptrs: sm.ptrs,
        controlPtr: sm.control.byteOffset,
        tasksPtr: sm.tasks.byteOffset,
        solvedPtr: sm.workerSolved.byteOffset,
        nodesLoPtr: sm.workerNodesLo.byteOffset,
        nodesHiPtr: sm.workerNodesHi.byteOffset,
        tasksInts: sm.tasks.length,
        index: i,
      });
      workers.push(w);
    }
    await allReady;

    return {
      cancel(): void {
        Atomics.store(sm.control, CTL_CANCEL, 1);
        rejectAll(pendingCalls, "cubolt solve canceled");
      },
      close(): void {
        rejectAll(pendingCalls, "cubolt solve canceled");
        for (const w of workers) w.terminate();
      },
      solveAll(plan, signal, onSolution?, onStats?): Promise<SolveResult> {
        const pending: SolvePending = {};
        pendingCalls.add(pending);
        return solvePooled(
          sm,
          workers,
          threads,
          expander,
          crashRef,
          plan,
          signal,
          pending,
          onSolution,
          onStats,
        ).finally(() => {
          pendingCalls.delete(pending);
          crashRef.current = null;
        });
      },
    };
  } catch (e) {
    if (readyTimer !== undefined) clearTimeout(readyTimer);
    for (const w of workers) w.terminate();
    throw e;
  }
}

async function solvePooled(
  sm: CuboltSharedMemory,
  workers: Worker[],
  threads: number,
  expander: CuboltWasmWorker,
  crashRef: { current: ((error: Error) => void) | null },
  plan: CuboltSolvePlan,
  signal: () => boolean,
  pending: SolvePending,
  onSolution?: (texts: string[]) => void,
  onStats?: (optimalLength: number, nodesTotal: number) => void,
): Promise<SolveResult> {
  const aborted = new Promise<never>((_, reject) => {
    pending.reject = reject;
  });
  aborted.catch(() => undefined);
  crashRef.current = rejectPending.bind(null, pending);
  const run = bumpCuboltRun(sm);
  const { tail, start, solRev, opts } = plan;
  const subgroup = opts.subgroup ?? DEFAULT_CUBOLT_SUBGROUP;
  const maxDepth = opts.maxDepth ?? DEFAULT_MAX_DEPTH;
  const onlyOpt = opts.onlyOptimal === true;
  const cap = opts.solutionCap ?? CUBOLT_SOLUTION_CAP;
  const streamCap = Math.min(cap, MAX_DISPLAY_SOLUTIONS);
  const res: SolveResult = { optimalLength: -1, nodesTotal: 0, solutions: [] };
  expander.setOrientation(opts.slice ?? false, solRev, subgroup);
  expander.prepare();
  const root = cuboltRootTask(start, maxDepth);
  let prevDepthNodes = 0;
  // Raw columns are capped independently of displayed answers; only-optimal probes further.
  const rawCap = onlyOpt ? OPT_PROBE_CAP : RAW_COLUMN_CAP;
  const render = await Promise.race([
    createRenderSession({
      subgroup,
      tail,
      keepShortest: onlyOpt,
      maxDepth,
    }),
    aborted,
  ]);
  let ranked: string[] = [];

  for (let depth = start.from; depth <= maxDepth; depth++) {
    if (signal()) break;
    sm.control.fill(0);
    Atomics.store(sm.control, CTL_RUN, run);
    Atomics.store(sm.control, CTL_SOL_CAP, rawCap);

    const { split, expanded: probed } = cuboltPickSplit(
      expander,
      root,
      depth,
      prevDepthNodes,
      rawCap,
      sm,
      threads,
    );
    const expanded =
      probed ??
      expander.expand(
        root,
        depth,
        split,
        rawCap,
        sm.tasksPtr,
        sm.tasks.length / TASK_INT,
      );
    if (expanded.dropped) throw new Error(OVERFLOW_ERROR);
    res.nodesTotal += expanded.nodes;
    prevDepthNodes = expanded.nodes;
    render.addFlat(expanded.flat, solRev);
    const localSolved = expanded.solCount;
    let workerSolutions = 0;

    if (expanded.count > 0 && localSolved < rawCap) {
      // The expander's own solutions count against this depth's raw budget.
      Atomics.store(sm.control, CTL_SOL_CAP, rawCap - localSolved);
      Atomics.store(sm.control, CTL_COUNT, expanded.count);
      // Zero last depth's per-worker counters so the live stats start from this depth.
      for (let i = 0; i < threads; i++) {
        Atomics.store(sm.workerSolved, i, 0);
        Atomics.store(sm.workerNodesLo, i, 0);
        Atomics.store(sm.workerNodesHi, i, 0);
      }
      // Only the last finishing worker posts; its atomic increment orders all result writes.
      const done = new Promise<void>((resolve, reject) => {
        let settled = false;
        let lastProgress = Atomics.load(sm.control, CTL_NEXT);
        let lastChange = Date.now();
        const stallMs =
          expanded.count <= threads * 2 ? COARSE_STALL_MS : STALL_MS;
        const finish = (settle: () => void): void => {
          if (settled) return;
          settled = true;
          clearInterval(timer);
          pending.cleanup = undefined;
          settle();
        };
        const timer = setInterval(() => {
          // Live node total: this depth's expansion nodes plus per-worker task counters.
          let liveNodes = 0;
          for (let i = 0; i < threads; i++) {
            liveNodes += combineNodes(
              Atomics.load(sm.workerNodesLo, i),
              Atomics.load(sm.workerNodesHi, i),
            );
          }
          onStats?.(res.optimalLength, res.nodesTotal + liveNodes);
          const progress =
            Atomics.load(sm.control, CTL_NEXT) +
            Atomics.load(sm.control, CTL_DONE);
          if (progress !== lastProgress) {
            lastProgress = progress;
            lastChange = Date.now();
          } else if (Date.now() - lastChange > stallMs) {
            finish(() =>
              reject(new Error("cubolt solve threads stopped making progress")),
            );
          }
        }, 1000);
        pending.cleanup = () => finish(() => undefined);
        crashRef.current = (error) => finish(() => reject(error));
        for (const w of workers) {
          w.onmessage = (e: MessageEvent<ThreadOut>) => {
            const d = e.data;
            if (d.type !== "done" || d.run !== run) return;
            if (d.error) {
              finish(() => reject(new Error(d.error)));
              return;
            }
            finish(resolve);
          };
        }
      });
      for (const w of workers) w.postMessage({ type: "solve", run });
      if (signal()) {
        Atomics.store(sm.control, CTL_CANCEL, 1);
      }
      await Promise.race([done, aborted]);
      crashRef.current = rejectPending.bind(null, pending);
      if (Atomics.load(sm.control, CTL_DROPPED) !== 0) {
        throw new Error(OVERFLOW_ERROR);
      }
      for (let i = 0; i < threads; i++) {
        const nodes = combineNodes(
          Atomics.load(sm.workerNodesLo, i),
          Atomics.load(sm.workerNodesHi, i),
        );
        res.nodesTotal += nodes;
        prevDepthNodes += nodes;
      }
      // C absorbs every raw column; read each worker's output without a merged copy.
      const collected = collectWorkerSolutions(sm);
      for (const view of collected.views) render.addFlat(view, solRev);
      workerSolutions = collected.count;
    }

    const found = localSolved > 0 || workerSolutions > 0;
    if (found && res.optimalLength < 0) res.optimalLength = depth;
    onStats?.(res.optimalLength, res.nodesTotal);
    if (found) {
      ranked = render.finish();
      if (ranked.length > 0) onSolution?.(ranked.slice(0, streamCap));
    }
    if (found && onlyOpt) break;
  }
  res.solutions = ranked.length > cap ? ranked.slice(0, cap) : ranked;
  return res;
}

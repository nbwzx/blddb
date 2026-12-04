// One solve thread: claims packed tasks from shared memory and walks them in wasm.

import { createCuboltWasmWorker, type CuboltWasmWorker } from "../wasm";
import {
  CTL_CANCEL,
  CTL_COUNT,
  CTL_DONE,
  CTL_DROPPED,
  CTL_NEXT,
  CTL_RUN,
  CTL_SOL_CAP,
  SOLVE_CONTROL_INTS,
  TASK_INT,
  type CuboltSolveMemory,
} from "../sharedMemory";
import { errText, post } from "./err";

interface InitMsg {
  type: "init";
  memory: WebAssembly.Memory;
  module: WebAssembly.Module;
  workers: number;
  regionBytes: number;
  stackBytes: number;
  outCap: number;
  regionsPtr: number;
  ptrs: CuboltSolveMemory["ptrs"];
  controlPtr: number;
  tasksPtr: number;
  solvedPtr: number;
  nodesLoPtr: number;
  nodesHiPtr: number;
  index: number;
  tasksInts: number;
}
interface SolveMsg {
  type: "solve";
  run: number;
}

const sabOf = (memory: WebAssembly.Memory): SharedArrayBuffer =>
  memory.buffer as unknown as SharedArrayBuffer;

let worker: CuboltWasmWorker | null = null;
let index = 0;
let workerCount = 1;
let control: Int32Array | null = null;
let tasks: Int32Array | null = null;
let solved: Int32Array | null = null;
let nodesLo: Int32Array | null = null;
let nodesHi: Int32Array | null = null;

async function init(m: InitMsg): Promise<void> {
  const sab = sabOf(m.memory);
  const sm: CuboltSolveMemory = {
    memory: m.memory,
    ptrs: m.ptrs,
    workers: m.workers,
    regionSlots: m.workers,
    regionBytes: m.regionBytes,
    stackBytes: m.stackBytes,
    outCap: m.outCap,
    regionsPtr: m.regionsPtr,
    control: new Int32Array(sab, m.controlPtr, SOLVE_CONTROL_INTS),
    tasks: new Int32Array(sab, m.tasksPtr, m.tasksInts),
    tasksPtr: m.tasksPtr,
    workerSolved: new Int32Array(sab, m.solvedPtr, m.workers),
    workerNodesLo: new Int32Array(sab, m.nodesLoPtr, m.workers),
    workerNodesHi: new Int32Array(sab, m.nodesHiPtr, m.workers),
  };
  worker = await createCuboltWasmWorker(sm, m.index, m.module, {
    ownsState: false,
  });
  if (!worker) throw new Error("cubolt solve wasm unavailable");
  index = m.index;
  workerCount = m.workers;
  control = sm.control;
  tasks = sm.tasks;
  solved = sm.workerSolved;
  nodesLo = sm.workerNodesLo;
  nodesHi = sm.workerNodesHi;
}

self.onmessage = async (e: MessageEvent<InitMsg | SolveMsg>): Promise<void> => {
  const m = e.data;
  if (m?.type === "init") {
    try {
      await init(m);
      post({ type: "ready" });
    } catch (err) {
      post({ type: "initError", message: errText(err) });
    }
    return;
  }
  if (
    m?.type !== "solve" ||
    !worker ||
    !control ||
    !tasks ||
    !solved ||
    !nodesLo ||
    !nodesHi
  )
    return;
  const run = m.run;
  try {
    let nodeTotal = 0;
    let solvedTotal = 0;
    let cursor = 0;
    const cap = control[CTL_SOL_CAP] >>> 0;
    for (;;) {
      // A newer solve reused this worker: leave its counters and done untouched.
      if (Atomics.load(control, CTL_RUN) !== run) return;
      if (Atomics.load(control, CTL_CANCEL) !== 0) break;
      const next = Atomics.add(control, CTL_NEXT, 1);
      if (next >= control[CTL_COUNT]) break;
      // The out region shrinks with cursor; cap each task by the still-unused allowance.
      const r = worker.solvePacked(
        next * TASK_INT * 4,
        cap - solvedTotal,
        cursor,
      );
      if (r.dropped) {
        Atomics.store(control, CTL_DROPPED, 1);
        break;
      }
      nodeTotal += r.nodes;
      solvedTotal += r.count;
      cursor = r.nextCursor;
      // Per-task stores keep the host's live stats moving while coarse tasks run.
      Atomics.store(nodesLo, index, nodeTotal >>> 0);
      Atomics.store(nodesHi, index, Math.floor(nodeTotal / 2 ** 32) >>> 0);
      if (solvedTotal >= cap) break;
    }
    if (Atomics.load(control, CTL_RUN) !== run) return;
    Atomics.store(nodesLo, index, nodeTotal >>> 0);
    Atomics.store(nodesHi, index, Math.floor(nodeTotal / 2 ** 32) >>> 0);
    Atomics.store(solved, index, solvedTotal);
    const finished = Atomics.add(control, CTL_DONE, 1) + 1;
    if (finished === workerCount) post({ type: "done", run });
  } catch (err) {
    if (Atomics.load(control, CTL_RUN) !== run) return;
    Atomics.store(control, CTL_DROPPED, 1);
    Atomics.add(control, CTL_DONE, 1);
    post({ type: "done", run, error: errText(err) });
  }
};

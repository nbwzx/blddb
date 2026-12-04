// Build coordinator: one shared-memory wasm instance per thread, leader drives BFS.

import {
  cuboltTablesBuildBytes,
  CUBOLT_TABLES_BUILD_MEMORY_BYTES,
  CUBOLT_TABLES_BUILD_STACK_BYTES,
  CUBOLT_TABLES_BUILD_MAX_THREADS,
} from "../../generated/phase1x24_wasm_bytes";
import { PHASE1_PRUN_BYTES } from "../../tables/tableSizes";
import { blobWorkerUrl } from "../../platform/blobWorker";
import { WASM_PAGE } from "../wasmLayout";
import { errText, post } from "./err";

const INITIAL_PAGES = CUBOLT_TABLES_BUILD_MEMORY_BYTES / WASM_PAGE; // 2 GiB, fixed: shared memory cannot grow
const MAX_PAGES = (4 * 1024 * 1024 * 1024) / WASM_PAGE; // 4 GiB wasm32 ceiling
const STACK_BASE =
  CUBOLT_TABLES_BUILD_MEMORY_BYTES -
  CUBOLT_TABLES_BUILD_MAX_THREADS * CUBOLT_TABLES_BUILD_STACK_BYTES;

interface BuildMsg {
  type: "build";
  ftm?: boolean;
  stm?: boolean;
}
type InMsg = BuildMsg;
type ThreadOut =
  | { type: "ready" }
  | { type: "initError"; message: string }
  | { type: "progress"; frac: number }
  | { type: "result"; id: number; r?: number; error?: string };

interface Pending {
  resolve: (r: number) => void;
  reject: (e: Error) => void;
}

async function buildTables(
  wantFtm: boolean,
  wantStm: boolean,
): Promise<{ ftm?: ArrayBuffer; stm?: ArrayBuffer }> {
  const hc =
    (self as unknown as { navigator?: { hardwareConcurrency?: number } })
      .navigator?.hardwareConcurrency ?? 4;
  // C mktables uses cpu_count() up to THREAD_CAP; the wasm layout reserves that many stacks.
  const threads = Math.max(1, Math.min(hc, CUBOLT_TABLES_BUILD_MAX_THREADS));
  const memory = new WebAssembly.Memory({
    initial: INITIAL_PAGES,
    maximum: MAX_PAGES,
    shared: true,
  });

  const pending = new Map<number, Pending>();
  const workers: Worker[] = [];
  let seq = 0;
  let ready = 0;
  let initError: string | null = null;
  const both = wantFtm && wantStm;
  let buildingStm = false;
  let markReady: (() => void) | undefined;
  let failReady: ((error: Error) => void) | undefined;
  const readyTimer = setTimeout(() => {
    failReady?.(new Error("phase1x24 build threads failed to start"));
  }, 60_000);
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

  const fail = (message: string): void => {
    initError = message;
    failReady?.(new Error(message));
    for (const p of pending.values()) p.reject(new Error(message));
    pending.clear();
  };

  const call = (
    w: Worker,
    op: string,
    extra: Record<string, number> = {},
  ): Promise<number> =>
    new Promise((resolve, reject) => {
      if (initError) {
        reject(new Error(initError));
        return;
      }
      const id = ++seq;
      pending.set(id, { resolve, reject });
      w.postMessage({ type: "op", id, op, ...extra });
    });

  try {
    const threadUrl = await blobWorkerUrl("/cubolt/build-thread-worker.js");
    const module = await WebAssembly.compile(cuboltTablesBuildBytes());
    for (let i = 0; i < threads; i++) {
      const w = new Worker(threadUrl);
      w.onmessage = (e: MessageEvent<ThreadOut>) => {
        const d = e.data;
        if (d.type === "ready") {
          if (++ready === threads) markReady?.();
          return;
        }
        if (d.type === "initError") {
          fail(d.message);
          return;
        }
        if (d.type === "progress") {
          // Progress spans both tables (STM first) when both are requested.
          const frac = both
            ? buildingStm
              ? d.frac * 0.5
              : 0.5 + d.frac * 0.5
            : d.frac;
          post({ type: "progress", frac });
          return;
        }
        const p = pending.get(d.id);
        if (!p) return;
        pending.delete(d.id);
        if (d.error) p.reject(new Error(d.error));
        else p.resolve(d.r ?? 0);
      };
      w.onerror = (err) => {
        fail(err.message || "phase1x24 build thread crashed");
      };
      w.postMessage({
        type: "init",
        memory,
        module,
        index: i,
        threads,
        stackTop: STACK_BASE + (i + 1) * CUBOLT_TABLES_BUILD_STACK_BYTES,
      });
      workers.push(w);
    }

    // All instances must start before any BFS state is touched.
    await allReady;

    const leader = workers[0];
    const buildOne = async (ftm: number): Promise<ArrayBuffer> => {
      buildingStm = ftm === 0;
      const outPtr = await call(leader, "malloc", { n: PHASE1_PRUN_BYTES });
      if ((await call(leader, "begin", { ftm })) !== 0)
        throw new Error("phase1x24 build begin failed (out of memory)");
      let status = 1;
      while (status === 1) {
        await Promise.all(workers.map((w) => call(w, "step")));
        status = await call(leader, "advance");
      }
      if (status !== 0)
        throw new Error("phase1x24 BFS made no progress at a level");
      await Promise.all(workers.map((w) => call(w, "pack")));
      await call(leader, "end");
      // memory.buffer is a SharedArrayBuffer and cannot be transferred; take one detached copy.
      const src = new Uint8Array(memory.buffer, outPtr, PHASE1_PRUN_BYTES);
      const copy = new Uint8Array(new ArrayBuffer(PHASE1_PRUN_BYTES));
      copy.set(src);
      await call(leader, "free");
      return copy.buffer;
    };

    // STM first when both are wanted: the wasm reuses its deterministic tables for FTM.
    const stm = wantStm ? await buildOne(0) : undefined;
    const ftm = wantFtm ? await buildOne(1) : undefined;
    return { ftm, stm };
  } finally {
    clearTimeout(readyTimer);
    for (const w of workers) w.terminate();
  }
}

self.onmessage = async (e: MessageEvent<InMsg>) => {
  if (e.data?.type !== "build") return;
  try {
    const wantFtm = e.data.ftm !== false;
    const wantStm = e.data.stm !== false;
    const r = await buildTables(wantFtm, wantStm);
    const transfers: Transferable[] = [];
    if (r.ftm) transfers.push(r.ftm);
    if (r.stm) transfers.push(r.stm);
    post({ type: "done", ftm: r.ftm, stm: r.stm }, transfers);
  } catch (err) {
    post({ type: "error", message: errText(err) });
  }
};

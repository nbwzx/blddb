// ct_prun packing and the worker-backed BFS entry point.

import {
  moveTwist,
  moveCorners,
  twistConj,
  buildMoveTables,
} from "./moveTables";
import { runBuildWorker } from "../platform/runBuildWorker";
import { tablesWasmModule } from "../engine/tablesWasm";

// CT_PRUN_RAW_BYTES is a multiple of 8, so the packed words align.
export function packCtPrun(raw: Uint8Array, dst: Uint8Array): void {
  const words = dst.length >> 2;
  const src32 = new Uint32Array(raw.buffer, raw.byteOffset, words * 2);
  const dst32 = new Uint32Array(dst.buffer, dst.byteOffset, words);
  for (let j = 0; j < words; j++) {
    const x = src32[2 * j],
      y = src32[2 * j + 1];
    dst32[j] =
      (x & 0x0000000f) |
      ((x & 0x00000f00) >>> 4) |
      ((x & 0x000f0000) >>> 8) |
      ((x & 0x0f000000) >>> 12) |
      ((y & 0x0000000f) << 16) |
      ((y & 0x00000f00) << 12) |
      ((y & 0x000f0000) << 8) |
      ((y & 0x0f000000) << 4);
  }
}

interface CtPrunProgress {
  /** Fraction of the table written so far, 0..1. */
  frac: number;
}

// ct_prun indexes one twist per corner class; corners top out at 7, so twist carries the tail.
// The BFS runs in a worker so the page stays responsive while the table is built.
export function buildCuboltCtPrun(
  ftm: boolean,
  onProgress?: (p: CtPrunProgress) => void,
  signal?: () => boolean,
): Promise<Uint8Array> {
  buildMoveTables();
  return runBuildWorker<Uint8Array>({
    path: "/cubolt/ctprun-worker.js",
    cancelMessage: "cubolt ct_prun build canceled",
    start: (worker) =>
      worker.postMessage({
        type: "build",
        ftm,
        module: tablesWasmModule(),
        moveTwist,
        moveCorners,
        twistConj,
      }),
    route: (data, api) => {
      const d = data as {
        type: string;
        frac?: number;
        bytes?: ArrayBuffer;
        message?: string;
      };
      if (d.type === "progress") api.progress(d.frac ?? 0);
      else if (d.type === "done")
        api.resolve(new Uint8Array(d.bytes as ArrayBuffer));
      else if (d.type === "error")
        api.reject(new Error(d.message ?? "cubolt ct_prun build failed"));
    },
    // The worker cannot be interrupted mid-level, so poll for cancellation.
    poll: { everyMs: 200, when: () => signal?.() ?? false },
    crash: (e) =>
      `cubolt ct_prun worker failed: ${e.message ?? "unknown error"}`,
    onProgress,
  });
}

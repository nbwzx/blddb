// Main-thread entry for the in-browser phase1x24 build.

import { runBuildWorker } from "../platform/runBuildWorker";

interface Phase1x24Progress {
  /** 0..1 across the requested build(s). */
  frac: number;
}

export interface Phase1x24Tables {
  ftm?: Uint8Array;
  stm?: Uint8Array;
}

/** Build phase1x24 tables in a worker. */
export function buildPhase1x24Tables(
  onProgress?: (p: Phase1x24Progress) => void,
  signal: () => boolean = () => false,
  metrics: { ftm: boolean; stm: boolean } = { ftm: true, stm: true },
  abort?: AbortSignal,
): Promise<Phase1x24Tables> {
  return runBuildWorker<Phase1x24Tables>({
    path: "/cubolt/build-worker.js",
    cancelMessage: "phase1x24 build canceled",
    start: (worker) =>
      worker.postMessage({ type: "build", ftm: metrics.ftm, stm: metrics.stm }),
    route: (data, api) => {
      const d = data as {
        type: string;
        frac?: number;
        ftm?: ArrayBuffer;
        stm?: ArrayBuffer;
        message?: string;
      };
      if (d.type === "progress") api.progress(d.frac ?? 0);
      else if (d.type === "done")
        api.resolve({
          ftm: d.ftm ? new Uint8Array(d.ftm) : undefined,
          stm: d.stm ? new Uint8Array(d.stm) : undefined,
        });
      else if (d.type === "error") api.reject(new Error(d.message ?? ""));
    },
    // phase1x24 only re-checks cancellation on inbound messages and via abort.
    pollOnMessage: signal,
    abort,
    crash: (e) =>
      `phase1x24 build worker crashed: ${e.message} at ${e.filename}:${e.lineno}`,
    onProgress,
  });
}

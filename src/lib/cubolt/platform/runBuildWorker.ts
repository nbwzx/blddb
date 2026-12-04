// One-shot build worker lifecycle: dispatch, route, cancel, terminate.

import { blobWorkerUrl } from "./blobWorker";

interface BuildWorkerSpec<T> {
  /** Worker script path under /cubolt/. */
  path: string;
  /** DOMException message used when the job is canceled. */
  cancelMessage: string;
  /** Kick off the job (post the build payload). */
  start: (worker: Worker) => void;
  /** Route one message; no-op to ignore it. */
  route: (
    data: unknown,
    api: {
      resolve: (value: T) => void;
      reject: (error: Error) => void;
      progress: (frac: number) => void;
    },
  ) => void;
  /** Build the reject message from a worker onerror event. */
  crash: (e: ErrorEvent) => string;
  /** Checked on every incoming message before routing; cancels when true. */
  pollOnMessage?: () => boolean;
  /** When set, also polled on this interval and canceled when true. */
  poll?: { everyMs: number; when: () => boolean };
  /** External abort signal; cancels on fire (or if already aborted). */
  abort?: AbortSignal;
  /** Forward progress fractions (0..1). */
  onProgress?: (p: { frac: number }) => void;
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

export async function runBuildWorker<T>(spec: BuildWorkerSpec<T>): Promise<T> {
  const url = await blobWorkerUrl(spec.path);
  return new Promise<T>((resolve, reject) => {
    const worker = new Worker(url);
    let settled = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const finish = (settle: () => void): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearInterval(timer);
      if (watchdog !== undefined) clearTimeout(watchdog);
      spec.abort?.removeEventListener("abort", cancel);
      worker.terminate();
      settle();
    };
    const armWatchdog = (): void => {
      if (watchdog !== undefined) clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        finish(() =>
          reject(
            new Error(
              `${spec.cancelMessage.replace(/ canceled$/u, "")} timed out`,
            ),
          ),
        );
      }, DEFAULT_TIMEOUT_MS);
    };
    function cancel(): void {
      finish(() => reject(new DOMException(spec.cancelMessage, "AbortError")));
    }
    if (spec.poll) {
      const when = spec.poll.when;
      timer = setInterval(() => {
        if (when()) cancel();
      }, spec.poll.everyMs);
    }
    if (spec.abort) {
      if (spec.abort.aborted) {
        cancel();
        return;
      }
      spec.abort.addEventListener("abort", cancel, { once: true });
    }
    worker.onmessage = (e: MessageEvent) => {
      if (settled) return;
      if (spec.pollOnMessage?.()) {
        cancel();
        return;
      }
      armWatchdog();
      spec.route(e.data, {
        resolve: (value) => finish(() => resolve(value)),
        reject: (error) => finish(() => reject(error)),
        progress: (frac) => spec.onProgress?.({ frac }),
      });
    };
    worker.onerror = (e) => finish(() => reject(new Error(spec.crash(e))));
    armWatchdog();
    spec.start(worker);
  });
}

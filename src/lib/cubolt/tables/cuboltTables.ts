// Browser cubolt table loader: OPFS/IndexedDB cache with WASM build fallback.

import {
  askToKeep,
  pruneStaleTables,
  storedTables,
  storedTablesInto,
  storeTables,
} from "../platform/idb";
import {
  buildCuboltDeterministicTables,
  clearCuboltTables,
  setCuboltTables,
  type CuboltTables,
} from "../algorithm/search";
import { buildCuboltCtPrun, packCtPrun } from "./ctPrun";
import { CT_PRUN_RAW_BYTES, PHASE1_PRUN_BYTES } from "./tableSizes";
import { buildPhase1x24Tables } from "./phase1x24";
import {
  createCuboltSharedMemory,
  cuboltRegionSlots,
  cuboltSolCapBucket,
  cuboltThreadCount,
  withActiveWorkers,
  type CuboltSharedMemory,
} from "../engine/sharedMemory";
import { CUBOLT_SOLUTION_CAP } from "../platform/metric";
import {
  N_SYM,
  N_SYM_D4H,
  CT_CLSYM_BYTES,
  FS24_CLSYM_BYTES,
  invIdx,
  symCube,
  restoreSymmetryTables,
  type Cube,
} from "../algorithm/core";
import {
  moveTwist,
  moveFlip,
  moveSliceSorted,
  moveCorners,
  twistConj,
  restoreMoveTables,
  type CachedMoveTables,
} from "./moveTables";
import { align4 } from "../engine/wasmLayout";

const SYM_BYTES = 4 * N_SYM_D4H + N_SYM * 40;
const MOVE_TABLES = [
  moveTwist,
  moveFlip,
  moveSliceSorted,
  moveCorners,
  twistConj,
];
const TABLE_KEYS = [
  "moveTwist",
  "moveFlip",
  "moveSliceSorted",
  "moveCorners",
  "twistConj",
  "ctClssym",
  "fsClssym",
  "ctPrunFtm",
  "ctPrunStm",
  "phase1x24",
] as const satisfies readonly (keyof CuboltTables)[];
const MOVE_SLOTS: [number, number][] = MOVE_TABLES.map((a) => [
  a.length,
  a.BYTES_PER_ELEMENT,
]);
const MOVE_BYTES = MOVE_SLOTS.reduce(
  (n, [len, size]) => align4(n) + len * size,
  0,
);

function packSymmetry(): Uint8Array {
  const out = new Uint8Array(SYM_BYTES);
  new Int32Array(out.buffer, 0, N_SYM_D4H).set(invIdx);
  let p = 4 * N_SYM_D4H;
  for (const c of symCube) {
    out.set(c.cp, p);
    p += 8;
    out.set(c.co, p);
    p += 8;
    out.set(c.ep, p);
    p += 12;
    out.set(c.eo, p);
    p += 12;
  }
  return out;
}

function unpackSymmetry(
  buf: ArrayBuffer,
): { cubes: Cube[]; inverses: number[] } | null {
  if (buf.byteLength !== SYM_BYTES) return null;
  const inverses = Array.from(new Int32Array(buf, 0, N_SYM_D4H));
  const cubes: Cube[] = [];
  let p = 4 * N_SYM_D4H;
  for (let i = 0; i < N_SYM; i++) {
    const cp = Int8Array.from(new Uint8Array(buf, p, 8));
    p += 8;
    const co = Int8Array.from(new Uint8Array(buf, p, 8));
    p += 8;
    const ep = Int8Array.from(new Uint8Array(buf, p, 12));
    p += 12;
    const eo = Int8Array.from(new Uint8Array(buf, p, 12));
    p += 12;
    cubes.push({ cp, co, ep, eo });
  }
  return { cubes, inverses };
}

function packMove(): Uint8Array {
  const out = new Uint8Array(MOVE_BYTES);
  let p = 0;
  for (const a of MOVE_TABLES) {
    p = align4(p);
    out.set(
      new Uint8Array(a.buffer as ArrayBuffer, a.byteOffset, a.byteLength),
      p,
    );
    p += a.byteLength;
  }
  return out;
}

function unpackMove(buf: ArrayBuffer): CachedMoveTables | null {
  if (buf.byteLength !== MOVE_BYTES) return null;
  let p = 0;
  const views = MOVE_TABLES.map((a, i) => {
    p = align4(p);
    const v = new (
      a.constructor as Int16ArrayConstructor | Int32ArrayConstructor
    )(buf, p, MOVE_SLOTS[i][0]);
    p += v.byteLength;
    return v;
  });
  return {
    moveTwist: views[0] as Int16Array,
    moveFlip: views[1] as Int16Array,
    moveSliceSorted: views[2] as Int16Array,
    moveCorners: views[3] as Int32Array,
    twistConj: views[4] as Int16Array,
  };
}

async function loadDeterministic(): Promise<ReturnType<
  typeof buildCuboltDeterministicTables
> | null> {
  const [sym, move, ct, fs] = await Promise.all([
    storedTables(DET_SYM_KEY).catch(() => null),
    storedTables(DET_MOVE_KEY).catch(() => null),
    storedTables(DET_CT_KEY).catch(() => null),
    storedTables(DET_FS_KEY).catch(() => null),
  ]);
  if (
    !sym ||
    !move ||
    !ct ||
    !fs ||
    ct.byteLength !== CT_CLSYM_BYTES ||
    fs.byteLength !== FS24_CLSYM_BYTES
  )
    return null;
  const s = unpackSymmetry(sym);
  const m = unpackMove(move);
  if (!s || !m) return null;
  restoreSymmetryTables(s.cubes, s.inverses);
  restoreMoveTables(m);
  return {
    moveTwist,
    moveFlip,
    moveSliceSorted,
    moveCorners,
    twistConj,
    ctClssym: new Uint32Array(ct),
    fsClssym: new Uint32Array(fs),
  };
}

function storeDeterministic(
  det: ReturnType<typeof buildCuboltDeterministicTables>,
  signal: () => boolean,
): void {
  const bytesOf = (a: Uint32Array): Uint8Array =>
    new Uint8Array(a.buffer as ArrayBuffer, a.byteOffset, a.byteLength);
  saveTables(DET_SYM_KEY, packSymmetry(), signal);
  saveTables(DET_MOVE_KEY, packMove(), signal);
  saveTables(DET_CT_KEY, bytesOf(det.ctClssym), signal);
  saveTables(DET_FS_KEY, bytesOf(det.fsClssym), signal);
}

function cachedPhase1(buf: ArrayBuffer | null): Uint8Array | null {
  return buf !== null && buf.byteLength === PHASE1_PRUN_BYTES
    ? new Uint8Array(buf)
    : null;
}

/** Read a table from IndexedDB into `target` when given, else return a fresh copy; null on miss. */
async function loadTableInto(
  key: string,
  bytes: number,
  target: Uint8Array | null,
): Promise<Uint8Array | null> {
  if (
    target !== null &&
    (await storedTablesInto(key, target).catch(() => false))
  )
    return target;
  const cached = await storedTables(key, bytes).catch(() => null);
  return cached !== null && cached.byteLength === bytes
    ? new Uint8Array(cached)
    : null;
}

type CuboltStage = "coord" | "ctFtm" | "p1Ftm" | "ctStm" | "p1Stm" | "share";

// Approximate duration weights; byte counts would misrepresent the slow ct BFS.
export const STAGE_WEIGHTS: Record<CuboltStage, number> = {
  coord: 2,
  ctFtm: 10,
  p1Ftm: 25,
  ctStm: 10,
  p1Stm: 25,
  share: 0,
};

export interface LoadProgress {
  stage: CuboltStage;
  frac: number;
  label?: string;
}

let state: "" | "loading" | "ready" = "";
let shared: CuboltTables | null = null;
let sharedMem: CuboltSharedMemory | null = null;
let shareable = false;
let ctReady = { ctFtm: false, ctStm: false };
// p1Ready: the metric's phase1x24 table exists in the IndexedDB cache (reloadable).
// p1Loaded: which metric currently occupies the single shared phase1x24 slot.
let p1Ready = { ftm: false, stm: false };
let p1Loaded: boolean | null = null;
let metricLoad: Promise<void> | null = null;
let loadingDone: Promise<void> | null = null;
let loadGeneration = 0;
let liveProgress: ((p: LoadProgress) => void) | null = null;
let prefetchController: AbortController | null = null;
let prefetchSlice: boolean | null = null;
let prefetchWork: Promise<void> | null = null;
let buildController = new AbortController();
let cacheWriteFailed = false;
let cacheGeneration = 0;
const pendingWrites = new Set<Promise<void>>();
// Cubolt table cache keys; separate from the generic engine cache.
const CACHE_VERSION = 16;
function cuboltTableKey(file: string): string {
  return JSON.stringify(["cubolt", file, CACHE_VERSION]);
}

const P1_FTM_KEY = cuboltTableKey("phase1x24_prun_ftm");
const P1_STM_KEY = cuboltTableKey("phase1x24_prun");
const DET_SYM_KEY = cuboltTableKey("det.sym");
const DET_MOVE_KEY = cuboltTableKey("det.move");
const DET_CT_KEY = cuboltTableKey("det.ct");
const DET_FS_KEY = cuboltTableKey("det.fs");
const CT_FTM_KEY = cuboltTableKey("ct_prun_ftm");
const CT_STM_KEY = cuboltTableKey("ct_prun");
const CUBOLT_CACHE_KEYS = [
  P1_FTM_KEY,
  P1_STM_KEY,
  DET_SYM_KEY,
  DET_MOVE_KEY,
  DET_CT_KEY,
  DET_FS_KEY,
  CT_FTM_KEY,
  CT_STM_KEY,
] as const;
let pruneOnce: Promise<void> | null = null;

function canceledError(): DOMException {
  return new DOMException("cubolt table load canceled", "AbortError");
}

// Fire-and-forget start: the promise is awaited later in the flow; the catch here prevents an
// unhandled rejection while the BFS runs concurrently with the ct build.
function startPhase1Build(
  stage: CuboltStage,
  metrics: { ftm: boolean; stm: boolean },
  signal: () => boolean,
  onProgress: (p: LoadProgress) => void,
): ReturnType<typeof buildPhase1x24Tables> {
  const p1Build = buildPhase1x24Tables(
    (p) => onProgress({ stage, frac: p.frac, label: "building" }),
    signal,
    metrics,
    buildController.signal,
  );
  p1Build.catch(() => undefined);
  return p1Build;
}

function saveTables(
  key: string,
  bytes: Uint8Array,
  when?: () => boolean,
): void {
  const generation = cacheGeneration;
  const stale = (): boolean => generation !== cacheGeneration;
  const aborted = (): boolean => when?.() ?? false;
  const write = storeTables(key, bytes, () => stale() || aborted()).catch(
    () => {
      if (!stale() && !aborted()) cacheWriteFailed = true;
    },
  );
  pendingWrites.add(write);
  void write.then(() => pendingWrites.delete(write));
}

/** Snapshot of in-flight writes so a cache clear can wait for them to settle. */
export function pendingTableWrites(): Promise<void>[] {
  return [...pendingWrites];
}

/** Resolves after pending writes settle; consumes the one-shot failure flag. */
export async function cuboltCacheWriteFailed(): Promise<boolean> {
  await Promise.all([...pendingWrites]);
  const failed = cacheWriteFailed;
  cacheWriteFailed = false;
  return failed;
}

function report(p: LoadProgress, sink: (p: LoadProgress) => void): void {
  sink(p);
  if (liveProgress !== null && liveProgress !== sink) liveProgress(p);
}

function metricPlan(slice: boolean): {
  stage: CuboltStage;
  ctStage: "ctFtm" | "ctStm";
  ctKey: string;
  p1Key: string;
  p1ReadyKey: "ftm" | "stm";
  metrics: { ftm: boolean; stm: boolean };
} {
  return slice
    ? {
        stage: "p1Stm",
        ctStage: "ctStm",
        ctKey: CT_STM_KEY,
        p1Key: P1_STM_KEY,
        p1ReadyKey: "stm",
        metrics: { ftm: false, stm: true },
      }
    : {
        stage: "p1Ftm",
        ctStage: "ctFtm",
        ctKey: CT_FTM_KEY,
        p1Key: P1_FTM_KEY,
        p1ReadyKey: "ftm",
        metrics: { ftm: true, stm: false },
      };
}

async function loadMissingMetric(
  slice: boolean,
  signal: () => boolean,
  onProgress: (p: LoadProgress) => void = () => undefined,
  background = false,
): Promise<void> {
  const plan = metricPlan(slice);
  const generation = loadGeneration;
  const live = (): boolean => generation === loadGeneration && !signal();
  const emit = (p: LoadProgress, sink: (p: LoadProgress) => void): void => {
    if (background) {
      sink(p);
    } else {
      report(p, sink);
    }
  };
  const ctDone = (): boolean => ctReady[plan.ctStage];
  const p1OnDisk = (): boolean => p1Ready[plan.p1ReadyKey];
  // Foreground needs the slot; a prefetch only needs it cached for a later reload.
  const satisfied = (): boolean =>
    ctDone() && (background ? p1OnDisk() : p1Loaded === slice);
  if (satisfied()) {
    emit({ stage: "share", frac: 1, label: "shared" }, onProgress);
    return;
  }
  if (!background) liveProgress = onProgress;
  const previous = metricLoad?.catch(() => undefined) ?? Promise.resolve();
  const work = previous.then(async () => {
    if (satisfied()) return;
    if (!shareable || sharedMem === null) {
      throw new Error("cubolt shared tables are unavailable for this metric");
    }
    emit({ stage: "coord", frac: 1, label: "cached" }, onProgress);
    // Skip the phase1x24 disk read when the slot already holds this metric.
    const needTable = background ? !p1OnDisk() : p1Loaded !== slice;
    const needCt = !ctDone();
    const ctTarget =
      plan.ctStage === "ctFtm"
        ? sharedMem.tables.ctPrunFtm
        : sharedMem.tables.ctPrunStm;
    const p1Target = background ? null : sharedMem.tables.phase1x24;
    const [ctCached, bytes] = await Promise.all([
      needCt
        ? loadTableInto(plan.ctKey, CT_PRUN_RAW_BYTES, ctTarget)
        : Promise.resolve(null as Uint8Array | null),
      needTable
        ? loadTableInto(plan.p1Key, PHASE1_PRUN_BYTES, p1Target)
        : Promise.resolve(null as Uint8Array | null),
    ]);
    if (!live()) throw canceledError();

    let p1Bytes: Uint8Array<ArrayBufferLike> | null = bytes;
    let p1Build: ReturnType<typeof buildPhase1x24Tables> | null = null;
    if (needTable && p1Bytes === null) {
      // Start the worker before the synchronous ct BFS so both run concurrently.
      p1Build = startPhase1Build(plan.stage, plan.metrics, signal, (p) =>
        emit(p, onProgress),
      );
    }

    try {
      if (!ctDone()) {
        emit({ stage: plan.ctStage, frac: 0, label: "building" }, onProgress);
        let ctBytes: Uint8Array<ArrayBufferLike> | null = ctCached;
        if (ctBytes !== null)
          emit({ stage: plan.ctStage, frac: 1, label: "cached" }, onProgress);
        if (ctBytes === null) {
          ctBytes = await buildCuboltCtPrun(
            plan.metrics.ftm,
            (p) => {
              emit(
                { stage: plan.ctStage, frac: p.frac, label: "building" },
                onProgress,
              );
            },
            () => !live(),
          );
          saveTables(plan.ctKey, ctBytes, signal);
          emit({ stage: plan.ctStage, frac: 1, label: "built" }, onProgress);
          if (live()) void askToKeep();
        }
        if (!live()) throw canceledError();
        if (ctBytes !== ctTarget) ctTarget.set(ctBytes);
        packCtPrun(
          ctBytes,
          plan.metrics.ftm ? sharedMem.ctPackedFtm : sharedMem.ctPackedStm,
        );
        ctReady[plan.ctStage] = true;
      } else {
        emit({ stage: plan.ctStage, frac: 1, label: "cached" }, onProgress);
      }
      if (!needTable) {
        emit({ stage: "share", frac: 1, label: "shared" }, onProgress);
        return;
      }
      emit({ stage: plan.stage, frac: 0, label: "building" }, onProgress);
      if (p1Bytes !== null)
        emit({ stage: plan.stage, frac: 1, label: "cached" }, onProgress);
      if (p1Build !== null) {
        const built = await p1Build;
        const fresh = slice ? built.stm : built.ftm;
        if (fresh !== undefined && fresh.byteLength === PHASE1_PRUN_BYTES) {
          p1Bytes = fresh;
          saveTables(plan.p1Key, fresh, signal);
          emit({ stage: plan.stage, frac: 1, label: "built" }, onProgress);
          if (live()) void askToKeep();
        }
      }
      if (!live()) throw canceledError();
      if (p1Bytes === null) {
        throw new Error(
          "cubolt tables could not be prepared: missing pruning table for this metric",
        );
      }
      p1Ready[plan.p1ReadyKey] = true;
      if (!background) {
        // Foreground: the single shared slot must hold this metric's table.
        if (p1Bytes !== p1Target) sharedMem.tables.phase1x24.set(p1Bytes);
        p1Loaded = slice;
      }
      // A prefetch caches only; it never evicts the resident metric from the slot.
      emit({ stage: "share", frac: 1, label: "shared" }, onProgress);
    } catch (error) {
      if (p1Build !== null) cancelCuboltTableBuild();
      throw error;
    }
  });
  metricLoad = work;
  if (background) prefetchWork = work;
  try {
    await work;
  } finally {
    if (metricLoad === work) metricLoad = null;
    if (prefetchWork === work) prefetchWork = null;
    if (!background && liveProgress === onProgress) liveProgress = null;
  }
}

export function prefetchCuboltMetric(slice: boolean): Promise<void> {
  if (state !== "ready" || metricLoad !== null || prefetchController !== null) {
    return Promise.resolve();
  }
  const plan = metricPlan(slice);
  if (ctReady[plan.ctStage] && p1Ready[plan.p1ReadyKey]) {
    return Promise.resolve();
  }
  const controller = new AbortController();
  prefetchController = controller;
  prefetchSlice = slice;
  return loadMissingMetric(
    slice,
    () => controller.signal.aborted,
    () => undefined,
    true,
  )
    .catch(() => undefined)
    .finally(() => {
      if (prefetchController === controller) {
        prefetchController = null;
        prefetchSlice = null;
      }
    });
}

export function cuboltPrefetchSlice(): boolean | null {
  return prefetchSlice;
}

function shareBundle(
  bundle: CuboltTables,
  workers: number,
  solCap: number,
  regionSlots: number,
): CuboltSharedMemory {
  if (typeof SharedArrayBuffer === "undefined") {
    throw new Error(
      "SharedArrayBuffer unavailable; cross-origin isolation headers are required",
    );
  }
  try {
    const mem = createCuboltSharedMemory(workers, solCap, regionSlots);
    const t = mem.tables;
    for (const key of TABLE_KEYS) t[key].set(bundle[key]);
    if (bundle.ctPrunFtm.length > 0)
      packCtPrun(bundle.ctPrunFtm, mem.ctPackedFtm);
    if (bundle.ctPrunStm.length > 0)
      packCtPrun(bundle.ctPrunStm, mem.ctPackedStm);
    return mem;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`cubolt shared tables could not be prepared: ${reason}`);
  }
}

function ensureSharedLayout(
  workers: number,
  solCap: number,
  onProgress: (p: LoadProgress) => void,
): void {
  if (shared === null || sharedMem === null || !shareable) return;
  const bucketChanged = sharedMem.capBucket !== cuboltSolCapBucket(solCap);
  // Regions are provisioned ahead (cuboltRegionSlots), so a thread-count change
  // within them re-views the counters rather than recopying the tables.
  if (!bucketChanged && workers <= sharedMem.regionSlots) {
    if (sharedMem.workers !== workers) {
      sharedMem = withActiveWorkers(sharedMem, workers);
    }
    return;
  }
  onProgress({ stage: "share", frac: 0, label: "sharing" });
  const mem = shareBundle(
    shared,
    workers,
    solCap,
    cuboltRegionSlots(workers, solCap),
  );
  sharedMem = mem;
  shared = mem.tables;
  setCuboltTables(shared);
  onProgress({ stage: "share", frac: 1, label: "shared" });
}

/** Abort the active in-browser table build without waiting for its next message. */
export function cancelCuboltTableBuild(): void {
  buildController.abort();
  buildController = new AbortController();
}

export function cancelCuboltPrefetch(): void {
  prefetchController?.abort();
  prefetchController = null;
  prefetchSlice = null;
  if (metricLoad === prefetchWork) metricLoad = null;
  prefetchWork = null;
  cancelCuboltTableBuild();
}

export function cuboltSharedMemory(): CuboltSharedMemory | null {
  return state === "ready" ? sharedMem : null;
}

export function resetCuboltTables(): void {
  cancelCuboltPrefetch();
  loadGeneration += 1;
  loadingDone = null;
  state = "";
  shared = null;
  sharedMem = null;
  shareable = false;
  ctReady = { ctFtm: false, ctStm: false };
  p1Ready = { ftm: false, stm: false };
  p1Loaded = null;
  metricLoad = null;
  cacheGeneration += 1;
  cacheWriteFailed = false;
  pendingWrites.clear();
  clearCuboltTables();
}

function pruneStaleOnce(): Promise<void> {
  pruneOnce ??= pruneStaleTables(CUBOLT_CACHE_KEYS).catch(() => undefined);
  return pruneOnce;
}

export async function ensureCuboltTables(
  onProgress: (p: LoadProgress) => void,
  signal: () => boolean,
  slice = false,
  workers = cuboltThreadCount(),
  solCap = CUBOLT_SOLUTION_CAP,
): Promise<void> {
  if (state === "ready") {
    ensureSharedLayout(workers, solCap, onProgress);
    return loadMissingMetric(slice, signal, onProgress);
  }
  const generation = loadGeneration;
  const canceled = (): void => {
    if (generation !== loadGeneration || signal()) throw canceledError();
  };
  if (state === "loading") {
    canceled();
    if (loadingDone !== null) await loadingDone;
    canceled();
    const settled: string = state;
    if (settled === "ready") {
      ensureSharedLayout(workers, solCap, onProgress);
      return loadMissingMetric(slice, signal, onProgress);
    }
    return ensureCuboltTables(onProgress, signal, slice, workers, solCap);
  }
  state = "loading";
  let resolveLoading: () => void = () => undefined;
  const loading = new Promise<void>((resolve) => {
    resolveLoading = resolve;
  });
  loadingDone = loading;
  let builtFresh = false;
  let p1Build: ReturnType<typeof buildPhase1x24Tables> | null = null;
  try {
    await pruneStaleOnce();
    canceled();
    const plan = metricPlan(slice);
    const { stage: p1Stage, metrics, ctStage, ctKey, p1Key } = plan;
    // Start IndexedDB reads before the synchronous build; only this metric gets a buffer.
    const ctTables: Record<"ctFtm" | "ctStm", Uint8Array> = {
      ctFtm: new Uint8Array(0),
      ctStm: new Uint8Array(0),
    };
    const detRead = loadDeterministic();
    const ctRead = storedTables(ctKey, CT_PRUN_RAW_BYTES).catch(() => null);
    const p1Read = storedTables(p1Key, PHASE1_PRUN_BYTES).catch(() => null);

    onProgress({ stage: "coord", frac: 0, label: "building" });
    const cachedDet = await detRead;
    const det = cachedDet ?? buildCuboltDeterministicTables();
    if (cachedDet === null) {
      storeDeterministic(det, signal);
    }
    onProgress({
      stage: "coord",
      frac: 1,
      label: cachedDet === null ? "built" : "cached",
    });
    canceled();

    const ctCached = await ctRead;
    const cachedP1 = await p1Read;
    canceled();
    const p1Cached = cachedPhase1(cachedP1);
    let p1Table: Uint8Array | null = p1Cached;
    if (p1Cached === null) {
      // Start the worker before the synchronous ct BFS so both run concurrently.
      p1Build = startPhase1Build(p1Stage, metrics, signal, onProgress);
    }

    if (ctCached && ctCached.byteLength === CT_PRUN_RAW_BYTES) {
      ctTables[ctStage] = new Uint8Array(ctCached);
      onProgress({ stage: ctStage, frac: 1, label: "cached" });
    } else {
      const built = await buildCuboltCtPrun(
        metrics.ftm,
        (p) => {
          onProgress({ stage: ctStage, frac: p.frac, label: "building" });
        },
        () => signal(),
      );
      ctTables[ctStage] = built;
      builtFresh = true;
      saveTables(ctKey, built, signal);
      onProgress({ stage: ctStage, frac: 1, label: "built" });
    }
    canceled();
    ctReady = { ctFtm: metrics.ftm, ctStm: metrics.stm };

    if (p1Cached !== null) {
      onProgress({ stage: p1Stage, frac: 1, label: "cached" });
    } else if (p1Build !== null) {
      onProgress({ stage: p1Stage, frac: 0, label: "building" });
      const built = await p1Build;
      p1Table = slice ? (built.stm ?? null) : (built.ftm ?? null);
      builtFresh = true;
      if (p1Table) saveTables(p1Key, p1Table, signal);
      onProgress({ stage: p1Stage, frac: 1, label: "built" });
    }
    if (p1Table === null) {
      throw new Error(
        "cubolt tables could not be prepared: no cached build and the in-browser builder is unavailable. " +
          "SharedArrayBuffer requires COOP/COEP headers.",
      );
    }
    canceled();
    // Only the requested metric's table is built; the other awaits a solve or prefetch.
    p1Ready = { ftm: metrics.ftm, stm: metrics.stm };

    const bundle: CuboltTables = {
      ...det,
      ctPrunFtm: ctTables.ctFtm,
      ctPrunStm: ctTables.ctStm,
      phase1x24: p1Table,
    };

    canceled();
    onProgress({ stage: "share", frac: 0, label: "sharing" });
    const mem = shareBundle(
      bundle,
      workers,
      solCap,
      cuboltRegionSlots(workers, solCap),
    );
    shared = mem.tables;
    sharedMem = mem;
    shareable = true;
    setCuboltTables(shared);
    p1Loaded = slice; // the single shared slot holds this metric's table
    onProgress({ stage: "share", frac: 1, label: "shared" });
    state = "ready";
    if (builtFresh && generation === loadGeneration && !signal())
      void askToKeep();
  } catch (error) {
    if (p1Build !== null) cancelCuboltTableBuild();
    if (generation === loadGeneration) {
      if ((error as { name?: string } | null)?.name === "AbortError") {
        state = "";
      } else {
        resetCuboltTables();
      }
    }
    throw error;
  } finally {
    resolveLoading();
    if (loadingDone === loading) loadingDone = null;
  }
}

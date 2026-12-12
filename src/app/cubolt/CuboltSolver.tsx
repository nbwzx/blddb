"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import {
  DEFAULT_CUBOLT_SUBGROUP,
  DEFAULT_MAX_DEPTH,
  MAX_CUBOLT_DEPTH,
  MAX_CUBOLT_SCRAMBLE_CHARS,
  MAX_DISPLAY_SOLUTIONS,
  jobSliceMode,
} from "@/lib/cubolt/platform/metric";

type CuboltEngine = {
  solveWithCubolt: typeof import("@/lib/cubolt/solve").solveWithCubolt;
  clearCuboltCache: typeof import("@/lib/cubolt/solve").clearCuboltCache;
  releaseCuboltEngine: typeof import("@/lib/cubolt/solve").releaseCuboltEngine;
  abortCuboltSolve: typeof import("@/lib/cubolt/solve").abortCuboltSolve;
  tables: typeof import("@/lib/cubolt/tables/cuboltTables");
};

const COI_SW_PATH = "/cubolt/coi-sw.js";
const COI_CONTROL_TIMEOUT_MS = 8000;
const COI_RELOADED_KEY = "cubolt-coi-reloaded";
const COI_RETRIED_KEY = "cubolt-coi-retried";
const SOLUTION_NUMBER_WIDTH = String(MAX_DISPLAY_SOLUTIONS).length;
let coiRegistration: Promise<void> | null = null;
let enginePromise: Promise<CuboltEngine> | null = null;

function isCoiWorker(worker: ServiceWorker | null): boolean {
  return worker !== null && new URL(worker.scriptURL).pathname === COI_SW_PATH;
}

function waitForCoiControl(
  registration: ServiceWorkerRegistration,
): Promise<void> {
  const ready = (): boolean =>
    isCoiWorker(registration.active) &&
    isCoiWorker(navigator.serviceWorker.controller);
  if (ready()) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    function onChange(): void {
      if (!ready()) {
        return;
      }
      clearTimeout(timer);
      navigator.serviceWorker.removeEventListener("controllerchange", onChange);
      resolve();
    }
    const timer = setTimeout(() => {
      navigator.serviceWorker.removeEventListener("controllerchange", onChange);
      reject(new Error("cubolt COI service worker did not take control"));
    }, COI_CONTROL_TIMEOUT_MS);
    navigator.serviceWorker.addEventListener("controllerchange", onChange);
  });
}

function registerCoiOnce(): Promise<void> {
  coiRegistration ??= navigator.serviceWorker
    .register(COI_SW_PATH, { scope: "/" })
    .then((registration) => waitForCoiControl(registration))
    .then(() => {
      try {
        sessionStorage.removeItem(COI_RETRIED_KEY);
      } catch {
        /* ignore storage failures */
      }
    })
    .catch((error: unknown) => {
      coiRegistration = null;
      // A failed attempt must not block a later retry in this tab session.
      try {
        sessionStorage.removeItem(COI_RETRIED_KEY);
      } catch {
        /* ignore storage failures */
      }
      throw error;
    });
  return coiRegistration;
}

function loadCuboltEngine(): Promise<CuboltEngine> {
  enginePromise ??= Promise.all([
    import("@/lib/cubolt/solve"),
    import("@/lib/cubolt/tables/cuboltTables"),
  ])
    .then(([solve, tables]) => ({
      solveWithCubolt: solve.solveWithCubolt,
      clearCuboltCache: solve.clearCuboltCache,
      releaseCuboltEngine: solve.releaseCuboltEngine,
      abortCuboltSolve: solve.abortCuboltSolve,
      tables,
    }))
    .catch((error: unknown) => {
      enginePromise = null;
      throw error;
    });
  return enginePromise;
}

const PROGRESS_STAGES = [
  ["coord", "ctFtm", "p1Ftm"],
  ["coord", "ctStm", "p1Stm"],
] as const;

function overallProgress(
  progress: Record<string, number>,
  slice: boolean,
  stageWeights: Record<string, number> | null,
): number {
  if (stageWeights === null) {
    return 0;
  }
  let total = 0;
  let weighted = 0;
  for (const stage of PROGRESS_STAGES[slice ? 1 : 0]) {
    const weight = stageWeights[stage];
    total += weight;
    weighted += weight * (progress[stage] ?? 0);
  }
  return weighted / total;
}
const SUBGROUP_LETTERS = "URFDLBurfdlbEMSxyz".split("");
const COPY_FEEDBACK_MS = 1500;
const ENGINE_RELEASE_MS = 45_000;
// Streamed solutions coalesce into at most one list re-render per tick.
const SOLUTION_FLUSH_MS = 150;
const PANEL_CLASS =
  "rounded-sm border-2 border-gray-400 p-4 dark:border-gray-600 dark:bg-dark/60";
const BUTTON_CLASS =
  "inline-block cursor-pointer rounded-sm border-2 border-black bg-white px-4 py-2 text-base font-semibold text-black duration-300 ease-in-out hover:text-primary disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none dark:border-white dark:bg-gray-dark dark:text-white dark:hover:text-primary";
const SMALL_BUTTON_CLASS =
  "cursor-pointer rounded-sm border-2 border-black bg-white px-2 py-1 text-xs font-semibold text-black duration-300 ease-in-out hover:text-primary disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none dark:border-white dark:bg-gray-dark dark:text-white dark:hover:text-primary";
const FIELD_CLASS =
  "border-b-[3px] border-gray-500 bg-inherit py-1 text-base font-medium outline-hidden transition-all duration-300 focus:border-primary dark:border-gray-100 dark:focus:border-primary";
const CHECKBOX_CLASS =
  "h-4 w-4 cursor-pointer accent-primary disabled:cursor-not-allowed";
const PILL_CLASS = "dark:bg-gray-dark rounded-full bg-gray-100 px-3 py-0.5";

// Full DOM list keeps find-in-page working; memoized rows keep appends cheap.
const SolutionRow = memo(({ index, text }: { index: number; text: string }) => (
  <span className="block whitespace-pre">
    <span className="select-none">
      {`${String(index + 1).padStart(SOLUTION_NUMBER_WIDTH, " ")}  `}
    </span>
    {text}
  </span>
));
SolutionRow.displayName = "SolutionRow";

const SolutionList = memo(
  ({ items, label }: { items: string[]; label: string }) => (
    <pre
      role="region"
      aria-label={label}
      tabIndex={0}
      className="dark:bg-dark/40 max-h-[60vh] overflow-auto border-2 border-gray-400 bg-gray-50 p-2 font-mono text-sm whitespace-pre dark:border-gray-600"
    >
      {items.map((text, index) => (
        <SolutionRow key={index} index={index} text={text} />
      ))}
    </pre>
  ),
);
SolutionList.displayName = "SolutionList";

// Isolated clock ticker: interpolates between the engine's ~1 Hz stats pushes.
function LiveSeconds({ base }: { base: { sec: number; at: number } }) {
  const [sec, setSec] = useState(base.sec);
  useEffect(() => {
    const tick = () => setSec(base.sec + (performance.now() - base.at) / 1000);
    tick();
    const id = setInterval(tick, 100);
    return () => clearInterval(id);
  }, [base]);
  return <>{sec.toFixed(2)}</>;
}

// Transient screen-reader announcements (stopped / cache / copy feedback).
function Notice({ show, children }: { show: boolean; children: ReactNode }) {
  if (!show) {
    return null;
  }
  return (
    <div className="text-sm opacity-70" aria-live="polite">
      {children}
    </div>
  );
}

function normalizeSubgroup(value: string | null): string {
  const source = value ?? DEFAULT_CUBOLT_SUBGROUP;
  const letters = SUBGROUP_LETTERS.filter((letter) => source.includes(letter));
  return letters.join("") || DEFAULT_CUBOLT_SUBGROUP;
}

const CUBOLT_PREFERENCES_KEY = "cuboltPreferences";

type CuboltPreferences = {
  subgroup: string;
  maxDepth: number;
  onlyOptimal: boolean;
};

const DEFAULT_PREFERENCES: CuboltPreferences = {
  subgroup: DEFAULT_CUBOLT_SUBGROUP,
  maxDepth: DEFAULT_MAX_DEPTH,
  onlyOptimal: false,
};

function loadPreferences(): CuboltPreferences {
  const fallback = DEFAULT_PREFERENCES;
  if (typeof window === "undefined") {
    return fallback;
  }
  try {
    const saved = localStorage.getItem(CUBOLT_PREFERENCES_KEY);
    if (saved === null) {
      return fallback;
    }
    const parsed = JSON.parse(saved) as Partial<CuboltPreferences>;
    return {
      subgroup:
        typeof parsed.subgroup === "string"
          ? normalizeSubgroup(parsed.subgroup)
          : fallback.subgroup,
      maxDepth:
        typeof parsed.maxDepth === "number" &&
        Number.isInteger(parsed.maxDepth) &&
        parsed.maxDepth >= 1 &&
        parsed.maxDepth <= MAX_CUBOLT_DEPTH
          ? parsed.maxDepth
          : fallback.maxDepth,
      onlyOptimal:
        typeof parsed.onlyOptimal === "boolean"
          ? parsed.onlyOptimal
          : fallback.onlyOptimal,
    };
  } catch {
    return fallback;
  }
}

function savePreferences(preferences: CuboltPreferences): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    localStorage.setItem(CUBOLT_PREFERENCES_KEY, JSON.stringify(preferences));
  } catch {
    // storage may be unavailable in private mode or over quota
  }
}

// Valid URL params override saved preferences; invalid ones are ignored.
function preferenceOverrides(
  params: URLSearchParams,
): Partial<CuboltPreferences> {
  const out: Partial<CuboltPreferences> = {};
  const subgroup = params.get("subgroup");
  if (subgroup !== null) {
    out.subgroup = normalizeSubgroup(subgroup);
  }
  const depth = params.get("depth");
  if (depth !== null) {
    const n = Number(depth);
    if (Number.isInteger(n) && n >= 1 && n <= MAX_CUBOLT_DEPTH) {
      out.maxDepth = n;
    }
  }
  const only = params.get("onlyOptimal");
  if (only !== null) {
    out.onlyOptimal = only === "1" || only.toLowerCase() === "true";
  }
  return out;
}

function clampInput(raw: string, fallback: number, max: number): number {
  const value = Number(raw);
  return raw.trim() !== "" && Number.isFinite(value)
    ? Math.max(1, Math.min(max, Math.trunc(value)))
    : fallback;
}

function cappedIntegerText(value: string, max: number): string {
  const digits = value.replace(/[^\d]/gu, "").replace(/^0+(?=\d)/u, "");
  return digits.slice(0, String(max).length);
}

function cappedScramble(value: string): string {
  return value.slice(0, MAX_CUBOLT_SCRAMBLE_CHARS);
}

// Engine error text -> localized key; add patterns here, not new branches.
const CUBOLT_ERROR_KEYS: [RegExp, string][] = [
  [
    /scramble is too long|unknown turn|has no meaning|wide modifier|repeats a modifier|two counts for one turn|cube centers are not the six face colors|cube has a sticker that is not a face color|rotation token .* is not a single whole-cube turn/u,
    "cubolt.invalidScramble",
  ],
  [/held turned/u, "cubolt.heldTurn"],
  [
    /wasm unavailable|worker not initialized|worker fetch failed|ct_prun worker failed|threads failed to start|thread (init failed|crashed)|build worker crashed|has no exported|wasm export .* missing|shared memory unavailable|COI service worker did not take control/u,
    "cubolt.workerUnavailable",
  ],
  [
    /tables could not be prepared|shared tables are unavailable|shared tables could not be prepared|another tab is holding the stored tables open|pruning tables are not loaded|SharedArrayBuffer unavailable|FTM and STM tables are identical|build begin failed|BFS made no progress|cubolt tables wasm|cubolt ctPrun wasm failed|ct_prun build failed|ct_prun BFS stalled|phasex24 walk-back stuck|is \d+ bytes, expected \d+|file is wrong or truncated/u,
    "cubolt.tablesUnavailable",
  ],
  [/maxDepth must be an integer/u, "cubolt.maxDepthRange"],
  [/output buffer overflowed/u, "cubolt.outputOverflow"],
  [/renderer ran out of memory/u, "cubolt.rendererOom"],
  [/wasm expander unavailable/u, "cubolt.expanderUnavailable"],
  [/threads stopped making progress/u, "cubolt.solveStalled"],
];

export default function CuboltSolver() {
  const { t, i18n } = useTranslation();
  const params = useSearchParams();
  const scrambleParam = params.get("scramble");
  const embedded = params.get("embed") === "1";
  const [fixedScramble, setFixedScramble] = useState(scrambleParam || null);
  const [scramble, setScramble] = useState(scrambleParam ?? "");
  const [subgroup, setSubgroup] = useState(DEFAULT_PREFERENCES.subgroup);
  const slice = jobSliceMode(subgroup);
  const [maxDepth, setMaxDepth] = useState(DEFAULT_PREFERENCES.maxDepth);
  const [depthText, setDepthText] = useState(
    String(DEFAULT_PREFERENCES.maxDepth),
  );
  const [onlyOptimal, setOnlyOptimal] = useState(
    DEFAULT_PREFERENCES.onlyOptimal,
  );
  const [supported, setSupported] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [stageWeights, setStageWeights] = useState<Record<
    string,
    number
  > | null>(null);
  const [stageLabel, setStageLabel] = useState("");
  const [coordBuilding, setCoordBuilding] = useState(false);
  const [tablesReady, setTablesReady] = useState(false);
  const [solutions, setSolutions] = useState<string[]>([]);
  const [meta, setMeta] = useState<{
    depth: number;
    nodes: number;
    seconds: number;
  } | null>(null);
  // Live clock anchor: last stats push and its wall-clock time.
  const [statClock, setStatClock] = useState<{
    sec: number;
    at: number;
  } | null>(null);
  const [error, setError] = useState("");
  const [stopped, setStopped] = useState(false);
  const [cachedTables, setCachedTables] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyNotice, setCopyNotice] = useState("");
  const [clearingCache, setClearingCache] = useState(false);
  const [cacheNotice, setCacheNotice] = useState("");
  const engineRef = useRef<CuboltEngine | null>(null);
  const runIdRef = useRef(0);
  const busyRef = useRef(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyGenerationRef = useRef(0);
  const releaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const releaseHiddenEngine = useCallback(() => {
    // Hidden pages free memory, but not during a solve or a prefetch.
    if (
      document.visibilityState !== "hidden" ||
      busyRef.current ||
      engineRef.current === null ||
      engineRef.current.tables.cuboltPrefetchSlice() !== null
    ) {
      return;
    }
    engineRef.current.releaseCuboltEngine();
    setTablesReady(false);
  }, []);

  const cancelEngineRelease = useCallback(() => {
    if (releaseTimerRef.current === null) {
      return;
    }
    clearTimeout(releaseTimerRef.current);
    releaseTimerRef.current = null;
  }, []);

  const scheduleEngineRelease = useCallback(() => {
    cancelEngineRelease();
    if (!embedded || engineRef.current === null) {
      return;
    }
    const release = (): void => {
      releaseTimerRef.current = null;
      const engine = engineRef.current;
      // A background prefetch is still building tables; recheck after it settles.
      if (engine === null) {
        return;
      }
      if (busyRef.current || engine.tables.cuboltPrefetchSlice() !== null) {
        releaseTimerRef.current = setTimeout(release, ENGINE_RELEASE_MS);
        return;
      }
      engine.releaseCuboltEngine();
      setTablesReady(false);
    };
    releaseTimerRef.current = setTimeout(release, ENGINE_RELEASE_MS);
  }, [cancelEngineRelease, embedded]);

  useEffect(() => {
    let active = true;
    const stop = (): void => {
      active = false;
    };
    if (self.crossOriginIsolated && typeof SharedArrayBuffer !== "undefined") {
      try {
        sessionStorage.removeItem(COI_RELOADED_KEY);
      } catch {
        /* ignore storage failures */
      }
      setSupported(true);
      return stop;
    }
    try {
      if (sessionStorage.getItem(COI_RELOADED_KEY) === "1") {
        setSupported(false);
        return stop;
      }
    } catch {
      /* ignore storage failures */
    }
    if (!("serviceWorker" in navigator)) {
      setSupported(false);
      return stop;
    }
    if (coiRegistration === null) {
      try {
        if (sessionStorage.getItem(COI_RETRIED_KEY) === "1") {
          setSupported(false);
          return stop;
        }
        sessionStorage.setItem(COI_RETRIED_KEY, "1");
      } catch {
        setSupported(false);
        return stop;
      }
    }
    registerCoiOnce()
      .then(() => {
        if (!active) {
          return;
        }
        if (
          self.crossOriginIsolated &&
          typeof SharedArrayBuffer !== "undefined"
        ) {
          setSupported(true);
        } else if (window.location.pathname.startsWith("/cubolt")) {
          try {
            sessionStorage.setItem(COI_RELOADED_KEY, "1");
          } catch {
            /* ignore storage failures */
          }
          window.location.reload();
        }
      })
      .catch(() => {
        if (active) {
          setSupported(false);
        }
      });
    return stop;
  }, []);

  useEffect(() => {
    if (!embedded) {
      return undefined;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        window.parent.postMessage("cubolt-close", window.location.origin);
        return;
      }
      if (e.key !== "Tab") {
        return;
      }
      // Keep Tab inside the embedded solver instead of the parent table.
      const focusables = Array.from(
        document.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.getClientRects().length > 0);
      if (focusables.length === 0) {
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    window.parent.postMessage("cubolt-ready", window.location.origin);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [embedded]);

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      busyRef.current = false;
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
      }
      if (releaseTimerRef.current !== null) {
        clearTimeout(releaseTimerRef.current);
      }
      engineRef.current?.abortCuboltSolve();
      // Unmount is permanent (SPA navigation); release workers and shared tables.
      engineRef.current?.releaseCuboltEngine();
    };
  }, []);

  // Hidden iframes free like standalone; the idle timer covers visible windows.
  useEffect(() => {
    const onPageHide = () => {
      // Release aborts the solve; invalidate it so bfcache return shows no error.
      runIdRef.current += 1;
      busyRef.current = false;
      setBusy(false);
      engineRef.current?.releaseCuboltEngine();
      setTablesReady(false);
    };
    document.addEventListener("visibilitychange", releaseHiddenEngine);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", releaseHiddenEngine);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [releaseHiddenEngine]);

  const setBusyFlag = useCallback((value: boolean) => {
    busyRef.current = value;
    setBusy(value);
  }, []);

  const clearCopyFeedback = useCallback(() => {
    copyGenerationRef.current += 1;
    setCopied(false);
    setCopyNotice("");
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, []);

  const resetResults = useCallback(
    (keepSolutions = false) => {
      if (!keepSolutions) {
        setSolutions([]);
      }
      setMeta(null);
      setStatClock(null);
      setError("");
      setStopped(false);
      setCachedTables(false);
      setCacheNotice("");
      setProgress({});
      setStageWeights(null);
      setStageLabel("");
      setCoordBuilding(false);
      clearCopyFeedback();
    },
    [clearCopyFeedback],
  );

  const cancelCurrentRun = useCallback(
    (keepStreamed = true) => {
      runIdRef.current += 1;
      engineRef.current?.abortCuboltSolve();
      resetResults(keepStreamed);
      setBusyFlag(false);
      if (keepStreamed) {
        setStopped(true);
      }
    },
    [resetResults, setBusyFlag],
  );

  const applyInputs = useCallback(
    (nextScramble: string) => {
      const capped = cappedScramble(nextScramble);
      setFixedScramble(capped || null);
      setScramble(capped);
      setTablesReady(false);
      cancelCurrentRun(false);
    },
    [cancelCurrentRun],
  );

  useEffect(() => {
    applyInputs(scrambleParam ?? "");
  }, [scrambleParam, applyInputs]);

  const [preferencesHydrated, setPreferencesHydrated] = useState(false);
  useEffect(() => {
    const merged = { ...loadPreferences(), ...preferenceOverrides(params) };
    setSubgroup(merged.subgroup);
    setMaxDepth(merged.maxDepth);
    setDepthText(String(merged.maxDepth));
    setOnlyOptimal(merged.onlyOptimal);
    setPreferencesHydrated(true);
  }, [params]);

  useEffect(() => {
    if (!preferencesHydrated) {
      return;
    }
    savePreferences({ subgroup, maxDepth, onlyOptimal });
  }, [preferencesHydrated, subgroup, maxDepth, onlyOptimal]);

  useEffect(() => {
    if (!embedded) {
      return undefined;
    }
    const handleMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) {
        return;
      }
      const data = e.data as {
        type?: string;
        scramble?: string;
      } | null;
      if (data === null) {
        return;
      }
      if (data.type === "cubolt-stop") {
        cancelCurrentRun();
        scheduleEngineRelease();
        return;
      }
      if (data.type !== "cubolt-set") {
        return;
      }
      const nextScramble =
        typeof data.scramble === "string" ? data.scramble : "";
      cancelEngineRelease();
      applyInputs(nextScramble);
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [
    embedded,
    cancelCurrentRun,
    applyInputs,
    cancelEngineRelease,
    scheduleEngineRelease,
  ]);

  const run = useCallback(async () => {
    if (busyRef.current || clearingCache) {
      return;
    }
    cancelEngineRelease();
    const runId = ++runIdRef.current;
    const isCurrent = () => runIdRef.current === runId;
    setBusyFlag(true);
    resetResults();
    // Throttle streamed rankings to one list update per 150ms.
    let pendingSolutions: string[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const stopFlush = (): void => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      pendingSolutions = [];
    };
    const flushPending = (): void => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (pendingSolutions.length === 0 || !isCurrent()) {
        return;
      }
      const fresh = pendingSolutions;
      pendingSolutions = [];
      setSolutions(fresh);
    };
    const onSolution = (texts: string[]): void => {
      if (isCurrent() && texts.length > 0) {
        pendingSolutions = texts;
        if (flushTimer === null) {
          flushTimer = setTimeout(flushPending, SOLUTION_FLUSH_MS);
        }
      }
    };
    try {
      const request = {
        scramble,
        subgroup,
        maxDepth,
        onlyOptimal,
      };
      const engine = await loadCuboltEngine();
      if (!isCurrent()) {
        return;
      }
      engineRef.current = engine;
      setStageWeights(engine.tables.STAGE_WEIGHTS);
      const prefetching = engine.tables.cuboltPrefetchSlice();
      // A solve for the other metric should not race the background table build.
      if (prefetching !== null && prefetching !== slice) {
        engine.tables.cancelCuboltPrefetch();
      }
      const onProgress = (p: {
        stage: string;
        frac: number;
        label?: string;
      }): void => {
        if (!isCurrent()) {
          return;
        }
        setStageLabel(p.label ?? "");
        if (p.stage === "coord") {
          setCoordBuilding(p.label === "building" && p.frac === 0);
        }
        if (
          (p.stage === "p1Ftm" || p.stage === "p1Stm") &&
          p.label === "building"
        ) {
          setCachedTables(false);
        } else if (p.label === "cached") {
          setCachedTables(true);
        }
        if (p.frac >= 0) {
          setProgress((prev) => ({ ...prev, [p.stage]: p.frac }));
        }
        if (p.stage === "share") {
          // A cap change re-shares the tables, so show the preparing panel again.
          setTablesReady(p.frac >= 1);
        }
      };
      const onStats = (
        optimalLength: number,
        nodes: number,
        seconds: number,
      ): void => {
        if (isCurrent()) {
          setMeta({ depth: optimalLength, nodes, seconds });
          setStatClock({ sec: seconds, at: performance.now() });
        }
      };
      const outcome = await engine.solveWithCubolt(
        request,
        onProgress,
        () => !isCurrent(),
        onSolution,
        onStats,
      );
      if (!isCurrent()) {
        return;
      }
      setTablesReady(true);
      stopFlush();
      setSolutions(outcome.result.solutions);
      setMeta({
        depth: outcome.result.optimalLength,
        nodes: outcome.result.nodesTotal,
        seconds: outcome.seconds,
      });
      setStatClock(null);
      engine.tables.cuboltCacheWriteFailed().then((failed) => {
        if (failed && isCurrent()) {
          setCacheNotice("cubolt.cacheWriteFailed");
        }
      });
    } catch (e) {
      flushPending();
      if (isCurrent()) {
        const message = e instanceof Error ? e.message : String(e);
        const hit = CUBOLT_ERROR_KEYS.find(([re]) => re.test(message));
        setError(hit ? hit[1] : "cubolt.engineError");
      }
    } finally {
      stopFlush();
      if (isCurrent()) {
        setBusyFlag(false);
      }
    }
  }, [
    scramble,
    subgroup,
    slice,
    maxDepth,
    onlyOptimal,
    clearingCache,
    setBusyFlag,
    resetResults,
    cancelEngineRelease,
  ]);

  const stopRun = () => {
    cancelCurrentRun();
  };

  const clearCache = async () => {
    if (busyRef.current || clearingCache) {
      return;
    }
    setClearingCache(true);
    resetResults();
    setTablesReady(false);
    try {
      const engine = await loadCuboltEngine();
      engineRef.current = engine;
      await engine.clearCuboltCache();
      setCacheNotice("cubolt.cacheCleared");
    } catch {
      setError("cubolt.cacheClearFailed");
    } finally {
      setClearingCache(false);
    }
  };

  const handleCopy = async (text: string) => {
    clearCopyFeedback();
    const generation = copyGenerationRef.current;
    let ok = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      ok = false;
    }
    if (generation !== copyGenerationRef.current) {
      return;
    }
    if (ok) {
      setCopied(true);
    } else {
      setCopyNotice("cubolt.copyFailed");
    }
    copiedTimerRef.current = setTimeout(() => {
      if (generation !== copyGenerationRef.current) {
        return;
      }
      setCopied(false);
      setCopyNotice("");
      copiedTimerRef.current = null;
    }, COPY_FEEDBACK_MS);
  };

  const exportSolutions = () => {
    const header = [
      `scramble: ${scramble}`,
      `subgroup: ${subgroup}`,
      `maxDepth: ${maxDepth}`,
      `onlyOptimal: ${onlyOptimal}`,
      `date: ${new Date().toISOString()}`,
      "",
    ].join("\n");
    const blob = new Blob([header + solutions.join("\n")], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `cubolt-${subgroup}-d${maxDepth}.txt`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const toggleSubgroupLetter = (letter: string) => {
    const next = subgroup.includes(letter)
      ? subgroup
          .split("")
          .filter((ch) => ch !== letter)
          .join("")
      : SUBGROUP_LETTERS.filter(
          (ch) => subgroup.includes(ch) || ch === letter,
        ).join("");
    if (next === subgroup || next.length === 0) {
      return;
    }
    engineRef.current?.tables.cancelCuboltPrefetch();
    const nextSlice = jobSliceMode(next);
    const flipsMetric = nextSlice !== slice;
    setSubgroup(next);
    if (flipsMetric) {
      // Only an FTM/STM switch invalidates the shared tables slot.
      setTablesReady(false);
      resetResults();
      // Warm the other metric for the next solve.
      engineRef.current?.tables
        .prefetchCuboltMetric(nextSlice)
        .catch(() => undefined)
        .finally(releaseHiddenEngine);
    }
  };

  const displaySolutions = useMemo(
    () => solutions.slice(0, MAX_DISPLAY_SOLUTIONS),
    [solutions],
  );
  let solveLabel = tablesReady
    ? t("cubolt.solve")
    : t("cubolt.prepareAndSolve");
  if (busy) {
    solveLabel = tablesReady ? t("cubolt.solving") : t("cubolt.preparing");
  }
  const mainClass = embedded
    ? "mx-auto max-w-3xl px-4 pb-6 pt-4"
    : "mx-auto max-w-3xl px-4 pb-8 pt-28";
  const dimClass = busy ? "opacity-50" : "";
  const header = embedded ? null : (
    <div className="mb-6 flex items-center justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t("cubolt.title")}</h1>
        <p className="mt-1 text-sm opacity-70">{t("cubolt.heading")}</p>
      </div>
    </div>
  );

  if (supported === null) {
    return (
      <main className={mainClass}>
        {header}
        <div className={PANEL_CLASS}>{t("cubolt.checking")}</div>
      </main>
    );
  }

  if (!supported) {
    return (
      <main className={mainClass}>
        {header}
        <div className={`${PANEL_CLASS} text-red-700 dark:text-red-300`}>
          {t("cubolt.unavailable")}
        </div>
      </main>
    );
  }

  // The synchronous table build blocks the main thread; pulse the bar.
  const loadingModule =
    !tablesReady && busy && (stageWeights === null || coordBuilding);
  const overallPercent =
    !tablesReady && busy
      ? Math.round(overallProgress(progress, slice, stageWeights) * 100)
      : 0;

  return (
    <main className={mainClass}>
      {header}
      <div className="space-y-4">
        <div className={PANEL_CLASS}>
          <div className={`mb-2 font-bold ${dimClass}`}>
            {t("cubolt.scramble")}
          </div>
          {fixedScramble === null ? (
            <input
              type="text"
              aria-label={t("cubolt.scramble")}
              value={scramble}
              disabled={busy}
              onChange={(e) => setScramble(cappedScramble(e.target.value))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !busy) {
                  run();
                }
              }}
              className={`${FIELD_CLASS} w-full font-mono disabled:opacity-50`}
              spellCheck={false}
            />
          ) : (
            <code className="block font-mono text-sm break-all">
              {scramble || "-"}
            </code>
          )}
        </div>

        <div className={PANEL_CLASS}>
          <div
            id="cubolt-subgroup-label"
            className={`mb-2 font-bold ${dimClass}`}
          >
            {t("cubolt.subgroup")}:{" "}
            <code className="font-mono">{subgroup}</code>
          </div>
          <div
            role="group"
            aria-labelledby="cubolt-subgroup-label"
            className="grid max-w-md grid-cols-6 gap-x-2 gap-y-1"
          >
            {SUBGROUP_LETTERS.map((letter) => (
              <label
                key={letter}
                className={`flex items-center gap-1 font-mono text-sm ${dimClass}`}
              >
                <input
                  type="checkbox"
                  checked={subgroup.includes(letter)}
                  disabled={busy}
                  onChange={() => toggleSubgroupLetter(letter)}
                  className={CHECKBOX_CLASS}
                />
                {letter}
              </label>
            ))}
          </div>
        </div>

        <div className={`${PANEL_CLASS} flex flex-wrap items-center gap-5`}>
          <label className={`flex items-center gap-2 ${dimClass}`}>
            <span className="font-bold">{t("cubolt.depth")}</span>
            <input
              type="number"
              min={1}
              max={MAX_CUBOLT_DEPTH}
              value={depthText}
              disabled={busy}
              onChange={(e) => {
                const next = cappedIntegerText(
                  e.target.value,
                  MAX_CUBOLT_DEPTH,
                );
                setDepthText(next);
                if (next !== "") {
                  setMaxDepth(clampInput(next, maxDepth, MAX_CUBOLT_DEPTH));
                }
              }}
              onBlur={() => {
                const next = clampInput(depthText, maxDepth, MAX_CUBOLT_DEPTH);
                setDepthText(String(next));
                setMaxDepth(next);
              }}
              className={`${FIELD_CLASS} w-16`}
            />
          </label>
          <label className={`flex items-center gap-2 text-sm ${dimClass}`}>
            <input
              type="checkbox"
              checked={onlyOptimal}
              disabled={busy}
              onChange={(e) => setOnlyOptimal(e.target.checked)}
              className={CHECKBOX_CLASS}
            />
            {t("cubolt.onlyOptimal")}
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={run}
            disabled={busy || clearingCache}
            className={BUTTON_CLASS}
          >
            {solveLabel}
          </button>
          {busy && (
            <button type="button" onClick={stopRun} className={BUTTON_CLASS}>
              {t("cubolt.stop")}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              clearCache().catch(() => undefined);
            }}
            disabled={busy || clearingCache}
            title={t("cubolt.clearCacheHint")}
            className={`${BUTTON_CLASS} ml-auto`}
          >
            {clearingCache ? t("cubolt.clearingCache") : t("cubolt.clearCache")}
          </button>
        </div>

        {!tablesReady && busy && (
          <div className={`${PANEL_CLASS} space-y-2`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="font-bold">{t("cubolt.preparing")}</div>
              {stageLabel && (
                <div className="text-xs opacity-60" aria-live="polite">
                  {t(`cubolt.stageStatus.${stageLabel}`, {
                    defaultValue: stageLabel,
                  })}
                </div>
              )}
            </div>
            <div className="text-xs opacity-60">
              {t(cachedTables ? "cubolt.cachedBuild" : "cubolt.firstBuild")}
            </div>
            <div className="flex items-center gap-2 text-xs">
              <div
                role="progressbar"
                aria-valuenow={loadingModule ? undefined : overallPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                className={`h-2 flex-1 overflow-hidden rounded-full bg-gray-300 dark:bg-gray-600 ${
                  loadingModule
                    ? "animate-pulse motion-reduce:animate-none"
                    : ""
                }`}
              >
                <div
                  className="bg-primary h-full rounded-full"
                  style={{ width: `${overallPercent}%` }}
                />
              </div>
              <span className="w-10 shrink-0 text-right opacity-70">
                {loadingModule ? "…" : `${overallPercent}%`}
              </span>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className={`${PANEL_CLASS} text-red-700 dark:text-red-300`}
          >
            {t("cubolt.error")}: {t(error)}
          </div>
        )}

        <Notice show={stopped}>{t("cubolt.stopped")}</Notice>
        <Notice show={Boolean(cacheNotice)}>{t(cacheNotice)}</Notice>
        <Notice show={Boolean(copyNotice)}>{t(copyNotice)}</Notice>

        {meta && (
          <div className="flex flex-wrap gap-2 text-sm">
            <span className={PILL_CLASS}>
              {t("cubolt.optimalDepth")}: {meta.depth >= 0 ? meta.depth : "-"}
            </span>
            <span className={PILL_CLASS}>
              {t("cubolt.nodes")}: {meta.nodes.toLocaleString(i18n.language)}
            </span>
            <span className={PILL_CLASS}>
              {t("cubolt.seconds")}:{" "}
              {busy && statClock ? (
                <LiveSeconds base={statClock} />
              ) : (
                meta.seconds.toFixed(2)
              )}
              s
            </span>
          </div>
        )}

        {meta && solutions.length === 0 && (
          <div className="text-sm opacity-70">{t("cubolt.noSolution")}</div>
        )}

        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {!busy && !error && meta !== null
            ? t("cubolt.solveComplete", { total: solutions.length })
            : ""}
        </div>

        {solutions.length > 0 && (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold">{t("cubolt.solution")}</h2>
              <div className="flex items-center gap-2">
                <span className="text-sm tabular-nums opacity-60">
                  <span className="inline-block min-w-[5ch] text-right">
                    {solutions.length}
                  </span>{" "}
                  {t("cubolt.results")}
                </span>
                {displaySolutions.length < solutions.length && (
                  <span className="text-xs opacity-60">
                    {t("cubolt.showingFirst", {
                      shown: displaySolutions.length,
                    })}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => handleCopy(solutions.join("\n"))}
                  className={SMALL_BUTTON_CLASS}
                >
                  {copied ? t("cubolt.copied") : t("cubolt.copyAll")}
                </button>
                <button
                  type="button"
                  onClick={exportSolutions}
                  className={SMALL_BUTTON_CLASS}
                >
                  {t("cubolt.export")}
                </button>
              </div>
            </div>
            <SolutionList
              items={displaySolutions}
              label={t("cubolt.solution")}
            />
          </div>
        )}
      </div>
    </main>
  );
}

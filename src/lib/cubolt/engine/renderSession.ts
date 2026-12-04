// Wasm-backed renderer: batch notations, return one canonical set.

import { N_MOVE } from "../algorithm/coreConstants";
import {
  compareStandard,
  sortStandard,
  standardEntry,
  type StandardEntry,
  COL_KEY,
  COL_INV,
} from "./render";
import { renderWasmBytes } from "../generated/render_wasm_bytes";

interface RenderSessionOptions {
  subgroup: string;
  /** cube.tail (rend_boost). */
  tail: number;
  keepShortest: boolean;
  /** rend_maxcount: search depth, not solution length. */
  maxDepth: number;
}

export interface RenderSession {
  /** Absorb packed [len, cols...] records into the canonical set. */
  addFlat(flat: Int32Array, solRev: boolean): void;
  /** The complete canonical `standard` set, with each maneuver's shortest spelling. */
  finish(): string[];
}

interface RenderWasmExports {
  memory: WebAssembly.Memory;
  rb_subgroup_buf(): number;
  rb_cols(n: number): number;
  rb_init(maxcount: number, boost: number, keepShortest: number): void;
  rb_process(n: number): number;
  rb_new_texts(): void;
  rb_new_ptr(): number;
  rb_new_len(): number;
  rb_oom(): number;
  rb_clean(): number;
  rb_final(): void;
  rb_final_ptr(): number;
  rb_final_len(): number;
}

let compiled: Promise<WebAssembly.Module> | undefined;
function wasmModule(): Promise<WebAssembly.Module> {
  compiled ??= (() => {
    // Decode the wasm bytes once; the CSP sync/async fallbacks reuse it.
    const bytes = renderWasmBytes();
    try {
      return Promise.resolve(new WebAssembly.Module(bytes));
    } catch {
      // Strict CSP blocks synchronous compilation; retry with the async API.
      return WebAssembly.compile(bytes);
    }
  })().catch((error: unknown) => {
    compiled = undefined;
    throw error;
  });
  return compiled;
}

const REV_CK = new Int32Array(N_MOVE);
for (let c = 0; c < N_MOVE; c++) REV_CK[c] = COL_KEY[COL_INV[c]];

function mergeSorted(a: StandardEntry[], b: StandardEntry[]): StandardEntry[] {
  const out: StandardEntry[] = new Array(a.length + b.length);
  let i = 0;
  let j = 0;
  let k = 0;
  while (i < a.length && j < b.length) {
    out[k++] = compareStandard(a[i], b[j]) <= 0 ? a[i++] : b[j++];
  }
  while (i < a.length) out[k++] = a[i++];
  while (j < b.length) out[k++] = b[j++];
  return out;
}

function wasmSession(
  mod: WebAssembly.Module,
  opts: RenderSessionOptions,
): RenderSession | null {
  let exports: RenderWasmExports;
  let memory: WebAssembly.Memory;
  try {
    const inst = new WebAssembly.Instance(mod, {});
    const raw = inst.exports as unknown as RenderWasmExports;
    if (
      typeof raw.rb_init !== "function" ||
      typeof raw.rb_clean !== "function" ||
      !(raw.memory instanceof WebAssembly.Memory)
    )
      return null;
    exports = raw;
    memory = raw.memory;
  } catch {
    return null;
  }
  const decoder = new TextDecoder();
  let entryCount = 0;
  let sorted: StandardEntry[] | null = null;
  let sortedTexts: string[] | null = null;
  let finalTexts: string[] | null = null;
  const invalidate = (): void => {
    sortedTexts = null;
    finalTexts = null;
  };
  const assertOk = (): void => {
    if (exports.rb_oom() !== 0)
      throw new Error("cubolt renderer ran out of memory");
  };
  const subPtr = exports.rb_subgroup_buf() >>> 0;
  const sub = new Uint8Array(memory.buffer, subPtr, opts.subgroup.length + 1);
  for (let i = 0; i < opts.subgroup.length; i++)
    sub[i] = opts.subgroup.charCodeAt(i);
  sub[opts.subgroup.length] = 0;
  exports.rb_init(opts.maxDepth, opts.tail, opts.keepShortest ? 1 : 0);
  assertOk();
  // Memory may grow inside wasm calls; always take fresh views.
  const read = (ptr: number, len: number): string[] => {
    if (len === 0) return [];
    // Skip the trailing newline.
    const s = decoder.decode(new Uint8Array(memory.buffer, ptr >>> 0, len - 1));
    return s.split("\n");
  };
  // addFlat fills an rb_cols buffer, then submits it in one cross-boundary call.
  const submit = (total: number): void => {
    const added = exports.rb_process(total);
    assertOk();
    if (added === 0) {
      // A replacement of an older representative still invalidates cached text.
      if (exports.rb_clean() === 0) invalidate();
      return;
    }
    exports.rb_new_texts();
    assertOk();
    const fresh = read(exports.rb_new_ptr(), exports.rb_new_len());
    const entries = fresh.map((t, i) => standardEntry(t, entryCount + i));
    entryCount += fresh.length;
    entries.sort(compareStandard);
    sorted = sorted === null ? entries : mergeSorted(sorted, entries);
    invalidate();
  };
  const addFlat = (flat: Int32Array, solRev: boolean): void => {
    if (flat.length === 0) return;
    const ptr = exports.rb_cols(flat.length) >>> 0;
    assertOk();
    const view = new Int32Array(memory.buffer, ptr, flat.length);
    let k = 0;
    for (let off = 0; off < flat.length;) {
      const len = flat[off++];
      if (solRev) {
        for (let i = off + len - 1; i >= off; i--) view[k++] = REV_CK[flat[i]];
      } else {
        for (let i = off; i < off + len; i++) view[k++] = COL_KEY[flat[i]];
      }
      off += len;
      view[k++] = -1; // separator; with 0 columns this is a valid zero-column solution
    }
    submit(flat.length);
  };
  return {
    addFlat,
    finish() {
      assertOk();
      if (finalTexts !== null) return finalTexts;
      if (exports.rb_clean() === 1) {
        if (sortedTexts === null)
          sortedTexts = sorted === null ? [] : sorted.map((e) => e.text);
        finalTexts = sortedTexts;
      } else {
        exports.rb_final();
        assertOk();
        finalTexts = sortStandard(
          read(exports.rb_final_ptr(), exports.rb_final_len()),
        );
      }
      return finalTexts;
    },
  };
}

export async function createRenderSession(
  opts: RenderSessionOptions,
): Promise<RenderSession> {
  const mod = await wasmModule();
  const session = wasmSession(mod, opts);
  if (session === null) throw new Error("cubolt render wasm unavailable");
  return session;
}

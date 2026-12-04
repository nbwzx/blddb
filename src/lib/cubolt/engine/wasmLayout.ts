// Shared linear-memory layout constants and helpers for the cubolt wasm modules.

// A WebAssembly memory page is 64 KiB; all page-aligned sizing derives from this.
export const WASM_PAGE = 65536;

const OUTPUT_ALIGN = WASM_PAGE;
const OUTPUT_HEADROOM = 1024 * 1024;

export const align4 = (n: number): number => Math.ceil(n / 4) * 4;
export const align16 = (n: number): number => Math.ceil(n / 16) * 16;

// First output byte past the wasm's own heap, page-aligned with headroom.
export const wasmOutputBase = (heapBase: number): number =>
  Math.ceil(heapBase / OUTPUT_ALIGN) * OUTPUT_ALIGN + OUTPUT_HEADROOM;

// Heap accessors shared by every det-tables wasm export surface.
export interface WasmHeapExports {
  memory: WebAssembly.Memory;
  cubolt_heap_base(): number;
}

// Shared wasm instance plumbing, free of the generated blobs so any bundle can import it.

export type WasmFn = (...a: number[]) => number;

/** Resolve a logical export through the -O3 minified-name map (falls back to the logical name). */
export function wasmExportFn(
  raw: Record<string, unknown>,
  map: Record<string, string>,
  logical: string,
  label: string,
): WasmFn {
  const key = map[logical] ?? logical;
  const fn = raw[key];
  if (typeof fn !== "function")
    throw new Error(`${label} wasm export "${logical}" (${key}) is missing`);
  return fn as WasmFn;
}

/** WASI import for deterministic table wasm: any proc_exit is a build failure. */
export function wasiExitImports(): WebAssembly.Imports {
  return {
    wasi_snapshot_preview1: {
      proc_exit: () => {
        throw new Error("cubolt tables wasm exited unexpectedly");
      },
    },
  };
}

/** Build an import object by kind: memory in, functions default to no-op unless overridden by name. */
export function wasmImportObject(
  imports: readonly WebAssembly.ModuleImportDescriptor[],
  memory: WebAssembly.Memory,
  overrides: Record<string, (...a: never[]) => unknown> = {},
): WebAssembly.Imports {
  const out: Record<string, Record<string, unknown>> = {};
  for (const d of imports) {
    (out[d.module] ??= {})[d.name] =
      d.kind === "memory" ? memory : (overrides[d.name] ?? (() => 0));
  }
  return out as WebAssembly.Imports;
}

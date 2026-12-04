// One phase1x24 build thread: shared wasm memory, private stack, step/pack on demand.

import {
  CUBOLT_TABLES_BUILD_EXPORTS,
  CUBOLT_TABLES_BUILD_IMPORTS,
} from "../../generated/phase1x24_wasm_bytes";
import { wasmExportFn, wasmImportObject, type WasmFn } from "../wasmInstance";
import { errText, post } from "./err";

interface InitMsg {
  type: "init";
  memory: WebAssembly.Memory;
  module: WebAssembly.Module;
  index: number;
  threads: number;
  stackTop: number;
}
interface OpMsg {
  type: "op";
  id: number;
  op: "malloc" | "begin" | "step" | "advance" | "pack" | "end" | "free";
  ftm?: number;
  n?: number;
}
type InMsg = InitMsg | OpMsg;

const fns: Record<string, WasmFn> = {};
let outPtr = 0;
let index = 0;
let threads = 1;

function init(m: InitMsg): void {
  let setThreadState: WasmFn = () => 0;
  const overrides: Record<string, (...a: never[]) => unknown> = {
    [CUBOLT_TABLES_BUILD_IMPORTS.setThreadState]: (...a: number[]) =>
      setThreadState(...a),
    [CUBOLT_TABLES_BUILD_IMPORTS.progress]: (frac: number) =>
      post({ type: "progress", frac }),
  };
  const imports = wasmImportObject(
    WebAssembly.Module.imports(m.module),
    m.memory,
    overrides,
  );
  const raw = new WebAssembly.Instance(m.module, imports).exports as Record<
    string,
    unknown
  >;
  const get = (logical: string): WasmFn =>
    wasmExportFn(raw, CUBOLT_TABLES_BUILD_EXPORTS, logical, "phase1x24 build");
  for (const key of [
    "_cubolt_build_phase1x24_begin",
    "_cubolt_build_phase1x24_step",
    "_cubolt_build_phase1x24_advance",
    "_cubolt_build_phase1x24_pack",
    "_cubolt_build_phase1x24_end",
    "_malloc",
    "_free",
    "___set_thread_state",
  ]) {
    fns[key] = get(key);
  }
  setThreadState = fns.___set_thread_state;

  // Relocate the per-instance stack pointer inside shared memory.
  const spName =
    CUBOLT_TABLES_BUILD_EXPORTS.___stack_pointer ?? "___stack_pointer";
  const sp = raw[spName];
  if (!(sp instanceof WebAssembly.Global))
    throw new Error(
      "phase1x24 build wasm has no exported __stack_pointer global",
    );
  sp.value = m.stackTop;
  index = m.index;
  threads = m.threads;
}

self.onmessage = async (e: MessageEvent<InMsg>) => {
  const m = e.data;
  if (m?.type === "init") {
    try {
      init(m);
      post({ type: "ready" });
    } catch (err) {
      post({ type: "initError", message: errText(err) });
    }
    return;
  }
  if (m?.type !== "op") return;
  try {
    let r = 0;
    switch (m.op) {
      case "malloc":
        outPtr = fns._malloc(m.n ?? 0) >>> 0;
        r = outPtr;
        break;
      case "begin":
        r = fns._cubolt_build_phase1x24_begin(m.ftm ?? 0, outPtr, threads);
        break;
      case "step":
        fns._cubolt_build_phase1x24_step(index);
        break;
      case "advance":
        r = fns._cubolt_build_phase1x24_advance();
        break;
      case "pack":
        fns._cubolt_build_phase1x24_pack(index, threads);
        break;
      case "end":
        fns._cubolt_build_phase1x24_end();
        break;
      case "free":
        fns._free(outPtr);
        outPtr = 0;
        break;
    }
    post({ type: "result", id: m.id, r });
  } catch (err) {
    post({ type: "result", id: m.id, error: errText(err) });
  }
};

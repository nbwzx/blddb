// ct_prun worker: host supplies module and tables; wasm runs the BFS off-thread.

import { CT_PRUN_RAW_BYTES } from "../../tables/tableSizes";
import { createCtPrunBuilder, type CtPrunWasmExports } from "../ctPrunBuilder";
import { wasiExitImports } from "../wasmInstance";
import { errText, post } from "./err";

interface BuildMsg {
  type: "build";
  ftm: boolean;
  module: WebAssembly.Module;
  moveTwist: Int16Array;
  moveCorners: Int32Array;
  twistConj: Int16Array;
}

function build(msg: BuildMsg): Uint8Array {
  const instance = new WebAssembly.Instance(msg.module, wasiExitImports());
  const builder = createCtPrunBuilder(
    instance.exports as unknown as CtPrunWasmExports,
    msg.ftm,
    msg.moveTwist,
    msg.moveCorners,
    msg.twistConj,
  );
  for (;;) {
    const added = builder.step();
    if (added === -1) break;
    if (added === -2)
      throw new Error(
        `ct_prun BFS stalled at depth ${builder.depth()}: table incomplete`,
      );
    post({
      type: "progress",
      frac: builder.done() / CT_PRUN_RAW_BYTES,
    });
  }
  return builder.result();
}

self.onmessage = (e: MessageEvent<BuildMsg>) => {
  if (e.data?.type !== "build") return;
  try {
    const bytes = build(e.data);
    post({ type: "done", bytes }, [bytes.buffer]);
  } catch (err) {
    post({ type: "error", message: errText(err) });
  }
};

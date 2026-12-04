// Metric selection shared by the UI and solver without importing the full engine.
export const DEFAULT_CUBOLT_SUBGROUP = "URFDLB";
export const DEFAULT_MAX_DEPTH = 13;
// engine.h: MAX_DEPTH is MOVE_CAP - 1, and MOVE_CAP is 64.
export const MAX_CUBOLT_DEPTH = 63;
// C lists every solution up to the depth; this is only a safety ceiling.
export const CUBOLT_SOLUTION_CAP = 1000000;
// The UI renders and receives at most this many streamed solutions; the final result stays uncapped.
export const MAX_DISPLAY_SOLUTIONS = 2000;
export const MAX_CUBOLT_SCRAMBLE_TOKENS = 2000;
export const MAX_CUBOLT_SCRAMBLE_CHARS = MAX_CUBOLT_SCRAMBLE_TOKENS * 12;
// Only-optimal keeps probing raw solutions until one is spellable in the subgroup.
export const OPT_PROBE_CAP = 256;
// Raw columns collected for one render set, independent of the answer cap.
export const RAW_COLUMN_CAP = 100000;
const SLICE_RE = /[EMS]/;
export function jobSliceMode(subgroup: string): boolean {
  return SLICE_RE.test(subgroup);
}

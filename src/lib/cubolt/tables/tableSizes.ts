// Shared table byte sizes; kept apart so worker bundles need no table builders.

import { N_CORNERS_CLASS, N_TWIST } from "../algorithm/coreConstants";

export const PHASE1_PRUN_BYTES = 666538114;
export const CT_PRUN_RAW_BYTES = N_CORNERS_CLASS * N_TWIST;
export const CT_PRUN_PACKED_BYTES = CT_PRUN_RAW_BYTES >> 1;

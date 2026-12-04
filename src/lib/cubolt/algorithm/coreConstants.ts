// Pure cubolt sizes; safe to import from worker bundles without table builders.

export const N_MOVE_PER_AXIS = 9;
export const N_MOVE = 27;
export const N_MOVE_FTM = 18;
export const N_FLIP = 2048;
export const N_TWIST = 2187;
export const N_SLICE_SORTED = 11880;
export const N_CORNERS = 40320;
export const N_CORNERS_CLASS = 2768;
export const N_SYM = 48;
export const N_SYM_D4H = 16;
export const CT_CLSYM_BYTES = N_CORNERS * 4;
export const FS24_CLSYM_BYTES = N_FLIP * N_SLICE_SORTED * 4;

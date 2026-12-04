// Whole-cube rotation spelling for cubolt's fixed-center search.

import { FL_PERM, REND_LET } from "./cubeFace";

// Letter ids: 0..5 URFDLB, 6..8 EMS, 9..11 xyz, 12..17 wides.
export const R_E = 6;
export const R_X = 9;
export const R_WU = 12;

// ROT_TAIL[rot]: token codes (letter<<2|amount); "x2 y2" folds to "z2".
const ROT_TAIL: number[][] = [
  [],
  [41],
  [42],
  [43],
  [37],
  [37, 41],
  [37, 42],
  [37, 43],
  [38],
  [38, 41],
  [46],
  [38, 43],
  [39],
  [39, 41],
  [39, 42],
  [39, 43],
  [45],
  [45, 41],
  [45, 42],
  [45, 43],
  [47],
  [47, 41],
  [47, 42],
  [47, 43],
];

// 54-sticker rotation permutations; lazy to avoid the cubeFace import cycle.
let rotSolved: number[][] | null = null;

function buildRotations(): number[][] {
  const CUBE_SOLVED = Array.from({ length: 54 }, (_, g) => g);
  const out: number[][] = [];
  for (let s = 0; s < 24; s++) {
    let arr = CUBE_SOLVED.slice();
    for (const c of ROT_TAIL[s]) {
      const mv = c >> 2; // letter id 9/10/11 (x/y/z)
      const amt = c & 3; // 1..3
      const perm = FL_PERM[mv][amt];
      const next = new Array<number>(54);
      for (let g = 0; g < 54; g++) next[g] = arr[perm[g]];
      arr = next;
    }
    out.push(arr);
  }
  return out;
}

function rotSolvedTable(): number[][] {
  if (rotSolved === null) rotSolved = buildRotations();
  return rotSolved;
}

/** cube_canonical: rotation index whose centers match `face`, or -1. */
export function cubeCanonical(face: number[]): number {
  const rots = rotSolvedTable();
  const to = [-1, -1, -1, -1, -1, -1];
  for (let g = 0; g < 6; g++) {
    const c = face[9 * g + 4];
    if (c < 0 || c > 5 || to[c] >= 0) return -1;
    to[c] = g;
  }
  for (let r = 0; r < 24; r++) {
    const rot = rots[r];
    let eq = true;
    for (let g = 0; g < 6; g++) {
      if (Math.floor(rot[9 * g + 4] / 9) !== to[g]) {
        eq = false;
        break;
      }
    }
    if (eq) return r;
  }
  return -1;
}

// rend_resolve: compose rotation rot with token c; centers suffice to identify it.
function composeRotation(s: number, c: number): number {
  const rots = rotSolvedTable();
  const rc = rots[rotOfToken(c)];
  const a = rots[s];
  for (let r = 0; r < 24; r++) {
    const cand = rots[r];
    let eq = true;
    for (let g = 0; g < 6; g++) {
      const center = 9 * g + 4;
      if (cand[center] !== a[rc[center]]) {
        eq = false;
        break;
      }
    }
    if (eq) return r;
  }
  return -1;
}

// Only single-token tails are primitive rotations; longer tails share their first token.
const tokenToRot: Map<number, number> = (() => {
  const m = new Map<number, number>();
  for (let r = 0; r < 24; r++) {
    if (ROT_TAIL[r].length === 1) m.set(ROT_TAIL[r][0], r);
  }
  return m;
})();

function rotOfToken(c: number): number {
  const r = tokenToRot.get(c);
  if (r === undefined)
    throw new Error(`rotation token ${c} is not a single whole-cube turn`);
  return r;
}

/** True when the subgroup spells every token of ROT_TAIL[rot]. */
function rendRotFits(rot: number, rots: number): boolean {
  for (const c of ROT_TAIL[rot]) {
    const ax = (c >> 2) - R_X; // 0,1,2 for x,y,z
    if (!(rots & (1 << ax))) return false;
  }
  return true;
}

let spellRots = -1;
let rendTailOk: boolean[] = new Array(24).fill(false);

/** rend_tail_init: shortest spelling per rotation, cached by `rots` mask. */
function rotationSpellingFor(rots: number): void {
  if (rots === spellRots) return;
  spellRots = rots;
  rendTailOk = new Array(24).fill(false);
  for (let r = 0; r < 24; r++) {
    if (rendRotFits(r, rots)) rendTailOk[r] = true;
  }
  // Breadth first to the shortest spelling, and stopped at the three tokens a tail holds.
  const code: number[] = [];
  for (let ax = 0; ax < 3; ax++) {
    if (rots & (1 << ax))
      for (let a = 1; a <= 3; a++) code.push((R_X + ax) * 4 + a);
  }
  const prev = new Array<number>(24).fill(-1);
  const depth = new Array<number>(24).fill(0);
  const queue: number[] = [0];
  prev[0] = 0;
  let qh = 0,
    qt = 1;
  while (qh < qt) {
    const s = queue[qh++];
    if (depth[s] === 3) continue;
    for (const c of code) {
      const t = composeRotation(s, c);
      if (prev[t] >= 0) continue;
      prev[t] = s;
      depth[t] = depth[s] + 1;
      queue[qt++] = t;
    }
  }
  for (let r = 1; r < 24; r++) {
    if (!rendTailOk[r] && prev[r] >= 0) rendTailOk[r] = true;
  }
}

/** True when the subgroup can spell rot. */
function rotationSpellable(rot: number): boolean {
  return rot === 0 || rendTailOk[rot];
}

// Slice/wide letters carry their own frame; matching is case-sensitive like C strchr.
function hasFrameCarriers(subgroup: string): boolean {
  for (const ch of subgroup) {
    const q = REND_LET.indexOf(ch);
    if ((q >= R_E && q < R_X) || q >= R_WU) return true;
  }
  return false;
}

// Refuse held turns with no carrier or xyz spelling; no tables are mapped before this check.
export function heldTurnCannotBeWritten(
  subgroup: string,
  tail: number,
): boolean {
  if (tail === 0) return false;
  rotationSpellingFor(subgroupRotMask(subgroup));
  if (rotationSpellable(tail)) return false;
  return !hasFrameCarriers(subgroup);
}

function subgroupRotMask(subgroup: string): number {
  let rots = 0;
  for (const ch of subgroup.toUpperCase()) {
    if (ch === "X") rots |= 1 << 0;
    else if (ch === "Y") rots |= 1 << 1;
    else if (ch === "Z") rots |= 1 << 2;
  }
  return rots;
}

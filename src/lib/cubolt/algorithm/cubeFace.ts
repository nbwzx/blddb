// Cubolt facelet model (cube.h / core.h).

import { identityCube, type Cube } from "./core";
import { cubeCanonical } from "./rotation";

export const REND_LET = "URFDLBEMSxyzurfdlb";
const REND_AX_SL = [6, 7, 8]; // E M S  (slice per axis 0,1,2)
const REND_AX_AF = [0, 1, 2]; // U R F  (leading face per axis)
const REND_AX_SGN = [1, 1, -1];

// In face order U R F D L B (9 facelets each).
const CUBE_SOLVED = "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB";
const CENTER_TO_FACE = new Array<number>(6);
const FACE_NEXT = new Array<number>(54);

const CORNER_FACELET: number[][] = [
  [8, 9, 20],
  [6, 18, 38],
  [0, 36, 47],
  [2, 45, 11],
  [29, 26, 15],
  [27, 44, 24],
  [33, 53, 42],
  [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10],
  [7, 19],
  [3, 37],
  [1, 46],
  [32, 16],
  [28, 25],
  [30, 43],
  [34, 52],
  [23, 12],
  [21, 41],
  [50, 39],
  [48, 14],
];
const CORNER_COLOR: number[][] = [
  [0, 1, 2],
  [0, 2, 4],
  [0, 4, 5],
  [0, 5, 1],
  [3, 2, 1],
  [3, 4, 2],
  [3, 5, 4],
  [3, 1, 5],
];
const EDGE_COLOR: number[][] = [
  [0, 1],
  [0, 2],
  [0, 4],
  [0, 5],
  [3, 1],
  [3, 2],
  [3, 4],
  [3, 5],
  [2, 1],
  [2, 4],
  [5, 4],
  [5, 1],
];

function cubeFace(c: string): number {
  const p = REND_LET.indexOf(c);
  return p >= 0 && p < 6 ? p : -1;
}

const SOLVED_FACE = Array.from(CUBE_SOLVED, (ch) => cubeFace(ch));

function toCubieCube(f: number[], cc: Cube): void {
  for (let i = 0; i < 8; i++) {
    cc.cp[i] = -1 as i8;
    cc.co[i] = 0 as i8;
  }
  for (let i = 0; i < 12; i++) {
    cc.ep[i] = -1 as i8;
    cc.eo[i] = 0 as i8;
  }

  for (let i = 0; i < 8; i++) {
    const fac = CORNER_FACELET[i];
    let ori = 2; // no U/D facelet on this corner: ori stays 2
    for (let t = 0; t < 3; t++)
      if (f[fac[t]] === 0 || f[fac[t]] === 3) {
        ori = t;
        break;
      }
    const col1 = f[fac[(ori + 1) % 3]];
    const col2 = f[fac[(ori + 2) % 3]];
    for (let j = 0; j < 8; j++)
      if (
        f[fac[ori]] === CORNER_COLOR[j][0] &&
        col1 === CORNER_COLOR[j][1] &&
        col2 === CORNER_COLOR[j][2]
      ) {
        cc.cp[i] = j as i8;
        cc.co[i] = ori as i8;
        break;
      }
  }
  for (let i = 0; i < 12; i++) {
    const a = f[EDGE_FACELET[i][0]];
    const b = f[EDGE_FACELET[i][1]];
    for (let j = 0; j < 12; j++) {
      if (a === EDGE_COLOR[j][0] && b === EDGE_COLOR[j][1]) {
        cc.ep[i] = j as i8;
        cc.eo[i] = 0 as i8;
        break;
      }
      if (a === EDGE_COLOR[j][1] && b === EDGE_COLOR[j][0]) {
        cc.ep[i] = j as i8;
        cc.eo[i] = 1 as i8;
        break;
      }
    }
  }
}

// Inverse facelet permutation of a quarter turn: perm[g] = the source sticker landing at g.
const FL_MOVE_PERM: number[][] = [
  [
    6, 3, 0, 7, 4, 1, 8, 5, 2, 45, 46, 47, 12, 13, 14, 15, 16, 17, 9, 10, 11,
    21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 18, 19, 20, 39,
    40, 41, 42, 43, 44, 36, 37, 38, 48, 49, 50, 51, 52, 53,
  ],
  [
    0, 1, 20, 3, 4, 23, 6, 7, 26, 15, 12, 9, 16, 13, 10, 17, 14, 11, 18, 19, 29,
    21, 22, 32, 24, 25, 35, 27, 28, 51, 30, 31, 48, 33, 34, 45, 36, 37, 38, 39,
    40, 41, 42, 43, 44, 8, 46, 47, 5, 49, 50, 2, 52, 53,
  ],
  [
    0, 1, 2, 3, 4, 5, 44, 41, 38, 6, 10, 11, 7, 13, 14, 8, 16, 17, 24, 21, 18,
    25, 22, 19, 26, 23, 20, 15, 12, 9, 30, 31, 32, 33, 34, 35, 36, 37, 27, 39,
    40, 28, 42, 43, 29, 45, 46, 47, 48, 49, 50, 51, 52, 53,
  ],
  [
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 24, 25, 26, 18, 19, 20,
    21, 22, 23, 42, 43, 44, 33, 30, 27, 34, 31, 28, 35, 32, 29, 36, 37, 38, 39,
    40, 41, 51, 52, 53, 45, 46, 47, 48, 49, 50, 15, 16, 17,
  ],
  [
    53, 1, 2, 50, 4, 5, 47, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 0, 19, 20,
    3, 22, 23, 6, 25, 26, 18, 28, 29, 21, 31, 32, 24, 34, 35, 42, 39, 36, 43,
    40, 37, 44, 41, 38, 45, 46, 33, 48, 49, 30, 51, 52, 27,
  ],
  [
    11, 14, 17, 3, 4, 5, 6, 7, 8, 9, 10, 35, 12, 13, 34, 15, 16, 33, 18, 19, 20,
    21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 36, 39, 42, 2, 37, 38, 1,
    40, 41, 0, 43, 44, 51, 48, 45, 52, 49, 46, 53, 50, 47,
  ],
  /* E */ [
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 21, 22, 23, 15, 16, 17, 18, 19, 20,
    39, 40, 41, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 48,
    49, 50, 42, 43, 44, 45, 46, 47, 12, 13, 14, 51, 52, 53,
  ],
  /* M */ [
    0, 52, 2, 3, 49, 5, 6, 46, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 1, 20,
    21, 4, 23, 24, 7, 26, 27, 19, 29, 30, 22, 32, 33, 25, 35, 36, 37, 38, 39,
    40, 41, 42, 43, 44, 45, 34, 47, 48, 31, 50, 51, 28, 53,
  ],
  /* S */ [
    0, 1, 2, 43, 40, 37, 6, 7, 8, 9, 3, 11, 12, 4, 14, 15, 5, 17, 18, 19, 20,
    21, 22, 23, 24, 25, 26, 27, 28, 29, 16, 13, 10, 33, 34, 35, 36, 30, 38, 39,
    31, 41, 42, 32, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53,
  ],
  /* x */ [
    18, 19, 20, 21, 22, 23, 24, 25, 26, 15, 12, 9, 16, 13, 10, 17, 14, 11, 27,
    28, 29, 30, 31, 32, 33, 34, 35, 53, 52, 51, 50, 49, 48, 47, 46, 45, 38, 41,
    44, 37, 40, 43, 36, 39, 42, 8, 7, 6, 5, 4, 3, 2, 1, 0,
  ],
  /* y */ [
    6, 3, 0, 7, 4, 1, 8, 5, 2, 45, 46, 47, 48, 49, 50, 51, 52, 53, 9, 10, 11,
    12, 13, 14, 15, 16, 17, 29, 32, 35, 28, 31, 34, 27, 30, 33, 18, 19, 20, 21,
    22, 23, 24, 25, 26, 36, 37, 38, 39, 40, 41, 42, 43, 44,
  ],
  /* z */ [
    42, 39, 36, 43, 40, 37, 44, 41, 38, 6, 3, 0, 7, 4, 1, 8, 5, 2, 24, 21, 18,
    25, 22, 19, 26, 23, 20, 15, 12, 9, 16, 13, 10, 17, 14, 11, 33, 30, 27, 34,
    31, 28, 35, 32, 29, 47, 50, 53, 46, 49, 52, 45, 48, 51,
  ],
];

// FL_PERM[L][a][g]: source facelet landing at g; a=0 is identity, 12..17 are wides.
export const FL_PERM: number[][][] = (() => {
  const P: number[][][] = [];
  for (let L = 0; L < 12; L++) {
    P[L] = [];
    P[L][0] = Array.from({ length: 54 }, (_, g) => g);
    for (let a = 1; a <= 3; a++) {
      P[L][a] = new Array(54);
      for (let g = 0; g < 54; g++) P[L][a][g] = P[L][a - 1][FL_MOVE_PERM[L][g]];
    }
  }
  for (let L = 12; L < 18; L++) {
    const f = L - 12; // face index 0..5
    const ax = f % 3;
    const flip = (f === REND_AX_AF[ax]) !== REND_AX_SGN[ax] < 0;
    P[L] = [];
    P[L][0] = Array.from({ length: 54 }, (_, g) => g);
    for (let a = 1; a <= 3; a++) {
      P[L][a] = new Array(54);
      const b = flip ? (4 - a) % 4 : a;
      for (let g = 0; g < 54; g++)
        P[L][a][g] = P[f][a][P[REND_AX_SL[ax]][b][g]];
    }
  }
  return P;
})();

// Base letter ids: URFDLB first (id = face number), then EMS, then xyz.
const BASE_LETTER: Record<string, number> = {
  U: 0,
  R: 1,
  F: 2,
  D: 3,
  L: 4,
  B: 5,
  E: 6,
  M: 7,
  S: 8,
  x: 9,
  y: 10,
  z: 11,
};

// Renamed so its centers read U R F D L B; tail takes the rotation away.
function canonicalizeFacelets(face: number[]): number[] {
  CENTER_TO_FACE.fill(-1); // color -> the face whose center carries it
  for (let g = 0; g < 6; g++) {
    const c = face[9 * g + 4];
    if (c < 0 || c > 5 || CENTER_TO_FACE[c] >= 0)
      throw new Error("cube centers are not the six face colors");
    CENTER_TO_FACE[c] = g;
  }
  const out = new Array<number>(54);
  for (let i = 0; i < 54; i++) {
    const c = face[i];
    if (c < 0 || c > 5)
      throw new Error("cube has a sticker that is not a face color");
    out[i] = CENTER_TO_FACE[c];
  }
  return out;
}

/** Parse a WCA-style scramble into a cubie cube; unknown turns throw. */
export function cubeFromScramble(scramble: string): Cube {
  const face = SOLVED_FACE.slice(); // color-index facelets, length 54
  let i = 0;
  for (;;) {
    while (i < scramble.length && " \t\n\r".includes(scramble[i])) i++;
    if (i >= scramble.length) break;
    const c = scramble[i++];
    let letter: string;
    let wide = false;
    if (c >= "a" && c <= "z") {
      if ("mes".includes(c)) letter = c.toUpperCase();
      else if ("urfdlb".includes(c)) {
        letter = c.toUpperCase();
        wide = true;
      } else if ("xyz".includes(c)) letter = c;
      else throw new Error(`unknown turn '${c}' in scramble "${scramble}"`);
    } else if ("URFDLBMES".includes(c)) {
      letter = c;
    } else {
      throw new Error(`unknown turn '${c}' in scramble "${scramble}"`);
    }
    const base = BASE_LETTER[letter];
    if (base === undefined)
      throw new Error(`unknown turn '${c}' in scramble "${scramble}"`);

    let cnt = 0,
      has = false,
      prime = false,
      primes = 0,
      widened = 0,
      turned = 0;
    while (i < scramble.length) {
      const ch = scramble[i];
      if (ch === "w" || ch === "W") {
        if (!"URFDLB".includes(letter)) {
          turned = 2;
          i++;
          break;
        }
        wide = true;
        widened++;
        i++;
      } else if (ch === "'") {
        prime = !prime;
        primes++;
        i++;
      } else if (ch >= "0" && ch <= "9") {
        if (prime && has) {
          turned = 1;
          i++;
          break;
        }
        cnt = (cnt * 10 + Number(ch)) % 4;
        has = true;
        i++;
      } else break;
    }
    if (primes > 1 || widened > 1) {
      throw new Error(
        `turn '${c}' repeats a modifier in scramble "${scramble}"`,
      );
    }
    if (turned === 1)
      throw new Error(
        `'${c}': two counts for one turn in scramble "${scramble}"`,
      );
    if (turned === 2)
      throw new Error(`'w' has no meaning on '${c}' in scramble "${scramble}"`);
    let amt = has ? cnt : 1;
    if (prime) amt = (4 - amt) % 4;
    if (amt === 0) continue;

    const L = wide ? 12 + base : base; // 12..17 are the wide moves
    if (wide && base > 5)
      throw new Error(
        `wide modifier on non-face turn '${letter}' in scramble "${scramble}"`,
      );

    const perm = FL_PERM[L][amt];
    for (let g = 0; g < 54; g++) FACE_NEXT[g] = face[perm[g]];
    for (let g = 0; g < 54; g++) face[g] = FACE_NEXT[g];
  }
  const tail = cubeCanonical(face);
  const cc = identityCube();
  toCubieCube(canonicalizeFacelets(face), cc);
  cc.rotatedCenters = tail !== 0;
  cc.tail = tail;
  return cc;
}

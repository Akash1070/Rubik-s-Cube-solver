// Rubik's Cube solver: a from-scratch two-phase (Kociemba-style) search with
// strong pruning tables, run as an anytime search that keeps shortening its
// answer until its deterministic node budget is spent.
//
// Cube notation (Kociemba's facelet order, faces U R F D L B, moves as the
// kit's cube.mjs defines them) is the task's; the search below is our own.
//
//   node /bot/main.ts            reads /input/<id>/cube.txt, writes /output/<id>/solution.txt

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
// Work is budgeted in search nodes, never by the clock, so every run of a set
// answers identically. 20M nodes per search keeps a 10-cube set near 25 s on one core.
const NODE_CAP = 20000000;

// ---------------------------------------------------------------- the cube's moves

const FACES = 'URFDLB';
const fi = (face: string, n: number) => 9 * FACES.indexOf(face) + n - 1;

const CORNER_FACELET = [
  [fi('U', 9), fi('R', 1), fi('F', 3)], [fi('U', 7), fi('F', 1), fi('L', 3)],
  [fi('U', 1), fi('L', 1), fi('B', 3)], [fi('U', 3), fi('B', 1), fi('R', 3)],
  [fi('D', 3), fi('F', 9), fi('R', 7)], [fi('D', 1), fi('L', 9), fi('F', 7)],
  [fi('D', 7), fi('B', 9), fi('L', 7)], [fi('D', 9), fi('R', 9), fi('B', 7)],
];
const EDGE_FACELET = [
  [fi('U', 6), fi('R', 2)], [fi('U', 8), fi('F', 2)], [fi('U', 4), fi('L', 2)], [fi('U', 2), fi('B', 2)],
  [fi('D', 6), fi('R', 8)], [fi('D', 2), fi('F', 8)], [fi('D', 4), fi('L', 8)], [fi('D', 8), fi('B', 8)],
  [fi('F', 6), fi('R', 4)], [fi('F', 4), fi('L', 6)], [fi('B', 6), fi('L', 4)], [fi('B', 4), fi('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six face turns: piece at `to` comes from cp[to]; orientation adds co[to].
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Move number m = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
const MOV_CP = new Uint8Array(18 * 8);
const MOV_CO = new Uint8Array(18 * 8);
const MOV_EP = new Uint8Array(18 * 12);
const MOV_EO = new Uint8Array(18 * 12);
for (let face = 0; face < 6; face++) {
  let cp = BASIC[face].cp.slice();
  let co = BASIC[face].co.slice();
  let ep = BASIC[face].ep.slice();
  let eo = BASIC[face].eo.slice();
  for (let power = 0; power < 3; power++) {
    const m = face * 3 + power;
    for (let i = 0; i < 8; i++) {
      MOV_CP[m * 8 + i] = cp[i];
      MOV_CO[m * 8 + i] = co[i];
    }
    for (let i = 0; i < 12; i++) {
      MOV_EP[m * 12 + i] = ep[i];
      MOV_EO[m * 12 + i] = eo[i];
    }
    // cur = cur * base
    const ncp = new Array(8);
    const nco = new Array(8);
    const nep = new Array(12);
    const neo = new Array(12);
    const b = BASIC[face];
    for (let to = 0; to < 8; to++) {
      const from = b.cp[to];
      ncp[to] = cp[from];
      nco[to] = (co[from] + b.co[to]) % 3;
    }
    for (let to = 0; to < 12; to++) {
      const from = b.ep[to];
      nep[to] = ep[from];
      neo[to] = (eo[from] + b.eo[to]) % 2;
    }
    cp = ncp;
    co = nco;
    ep = nep;
    eo = neo;
  }
}

const MOVE_NAME: string[] = [];
for (let face = 0; face < 6; face++) {
  for (let power = 0; power < 3; power++) MOVE_NAME.push(FACES[face] + ['', '2', "'"][power]);
}

// ---------------------------------------------------------------- facelets -> cubies

function parseCube(s: string) {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------- coordinates

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_CPERM = 40320;
const N_EPERM = 40320;
const N_SPERM = 24;

function getTwist(co: Uint8Array): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function setTwist(co: Uint8Array, t: number): void {
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    s += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (s % 3)) % 3;
}
function getFlip(eo: Uint8Array): number {
  let t = 0;
  for (let i = 0; i < 11; i++) t = t * 2 + eo[i];
  return t;
}
function setFlip(eo: Uint8Array, t: number): void {
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = t & 1;
    s += eo[i];
    t >>= 1;
  }
  eo[11] = s & 1;
}

// Slice coordinate: which positions hold the four middle-slice edges (8..11).
const SLICE_MASK_TO_RANK = new Uint16Array(4096);
const SLICE_RANK_TO_MASK = new Uint16Array(N_SLICE);
{
  let r = 0;
  for (let mask = 0; mask < 4096; mask++) {
    let bits = 0;
    let x = mask;
    while (x) {
      bits += x & 1;
      x >>= 1;
    }
    if (bits === 4) {
      SLICE_MASK_TO_RANK[mask] = r;
      SLICE_RANK_TO_MASK[r] = mask;
      r++;
    }
  }
}
const GOAL_SLICE = SLICE_MASK_TO_RANK[0b111100000000];

function getSlice(ep: Uint8Array): number {
  let mask = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) mask |= 1 << i;
  return SLICE_MASK_TO_RANK[mask];
}

// Permutation rank/unrank (Lehmer code).
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permRank(p: Uint8Array, n: number): number {
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}
function permUnrank(rank: number, n: number, out: Uint8Array, offset: number): void {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (rank / f) | 0;
    rank -= k * f;
    out[offset + i] = avail[k];
    avail.splice(k, 1);
  }
}

function getCPerm(cp: Uint8Array): number {
  return permRank(cp, 8);
}
function getEPerm(ep: Uint8Array): number {
  return permRank(ep, 8);
}
function getSPerm(ep: Uint8Array): number {
  const t = new Uint8Array(4);
  for (let i = 0; i < 4; i++) t[i] = ep[8 + i] - 8;
  return permRank(t, 4);
}

// ---------------------------------------------------------------- coordinate move tables

const TWIST_MOVE = new Uint16Array(N_TWIST * 18);
const FLIP_MOVE = new Uint16Array(N_FLIP * 18);
const SLICE_MOVE = new Uint16Array(N_SLICE * 18);
const CPERM_MOVE = new Uint16Array(N_CPERM * 18);
const EPERM_MOVE = new Uint16Array(N_EPERM * 18);
const SPERM_MOVE = new Uint8Array(N_SPERM * 18);

const MOVES_2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

const sc = new Uint8Array(8);
const sco = new Uint8Array(8);
const sep = new Uint8Array(12);
const seo = new Uint8Array(12);
const tmpC = new Uint8Array(8);
const tmpCo = new Uint8Array(8);
const tmpE = new Uint8Array(12);
const tmpEo = new Uint8Array(12);

function applyMove(cp: Uint8Array, co: Uint8Array, ep: Uint8Array, eo: Uint8Array, m: number): void {
  const mb = m * 8;
  const me = m * 12;
  for (let to = 0; to < 8; to++) {
    const from = MOV_CP[mb + to];
    tmpC[to] = cp[from];
    tmpCo[to] = (co[from] + MOV_CO[mb + to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = MOV_EP[me + to];
    tmpE[to] = ep[from];
    tmpEo[to] = (eo[from] + MOV_EO[me + to]) % 2;
  }
  cp.set(tmpC);
  co.set(tmpCo);
  ep.set(tmpE);
  eo.set(tmpEo);
}

{
  for (let t = 0; t < N_TWIST; t++) {
    sc.fill(0);
    setTwist(sco, t);
    for (let m = 0; m < 18; m++) {
      applyMove(sc, sco, sep, seo, m);
      TWIST_MOVE[t * 18 + m] = getTwist(sco);
      sco.set(new Uint8Array(8));
      setTwist(sco, t);
      sc.set(new Uint8Array(8));
    }
  }
}

{
  for (let t = 0; t < N_FLIP; t++) {
    for (let m = 0; m < 18; m++) {
      sc.fill(0);
      sco.fill(0);
      sep.fill(0);
      seo.fill(0);
      setFlip(seo, t);
      applyMove(sc, sco, sep, seo, m);
      FLIP_MOVE[t * 18 + m] = getFlip(seo);
    }
  }
}

{
  for (let s = 0; s < N_SLICE; s++) {
    const mask = SLICE_RANK_TO_MASK[s];
    let slicePiece = 8;
    let normalPiece = 0;
    for (let i = 0; i < 12; i++) {
      if (mask & (1 << i)) sep[i] = slicePiece++;
      else sep[i] = normalPiece++;
    }
    for (let m = 0; m < 18; m++) {
      sc.fill(0);
      sco.fill(0);
      seo.fill(0);
      // permute into tmp
      for (let to = 0; to < 12; to++) tmpE[to] = sep[MOV_EP[m * 12 + to]];
      SLICE_MOVE[s * 18 + m] = getSlice(tmpE);
    }
  }
}

{
  for (let r = 0; r < N_CPERM; r++) {
    permUnrank(r, 8, sc, 0);
    sco.fill(0);
    for (const m of MOVES_2) {
      for (let to = 0; to < 8; to++) tmpC[to] = sc[MOV_CP[m * 8 + to]];
      CPERM_MOVE[r * 18 + m] = getCPerm(tmpC);
    }
  }
}

{
  for (let r = 0; r < N_EPERM; r++) {
    permUnrank(r, 8, sep, 0);
    for (let i = 0; i < 4; i++) sep[8 + i] = 8 + i;
    for (const m of MOVES_2) {
      for (let to = 0; to < 12; to++) tmpE[to] = sep[MOV_EP[m * 12 + to]];
      EPERM_MOVE[r * 18 + m] = getEPerm(tmpE);
    }
  }
}

{
  for (let r = 0; r < N_SPERM; r++) {
    const t = new Uint8Array(4);
    permUnrank(r, 4, t, 0);
    for (let i = 0; i < 4; i++) sep[8 + i] = 8 + t[i];
    for (const m of MOVES_2) {
      for (let to = 0; to < 12; to++) tmpE[to] = sep[MOV_EP[m * 12 + to]];
      SPERM_MOVE[r * 18 + m] = getSPerm(tmpE);
    }
  }
}

// ---------------------------------------------------------------- pruning tables

function bfs(na: number, nb: number, moveA: Uint16Array, moveB: Uint16Array, moves: number[], goalA: number, goalB: number): Uint8Array {
  const size = na * nb;
  const dist = new Uint8Array(size).fill(255);
  const q = new Int32Array(size);
  const goal = goalA * nb + goalB;
  dist[goal] = 0;
  q[0] = goal;
  let head = 0;
  let tail = 1;
  const n = moves.length;
  while (head < tail) {
    const idx = q[head++];
    const a = (idx / nb) | 0;
    const b = idx - a * nb;
    const d = dist[idx] + 1;
    const abase = a * 18;
    const bbase = b * 18;
    for (let k = 0; k < n; k++) {
      const m = moves[k];
      const ni = moveA[abase + m] * nb + moveB[bbase + m];
      if (dist[ni] === 255) {
        dist[ni] = d;
        q[tail++] = ni;
      }
    }
  }
  return dist;
}

const ALL_MOVES: number[] = [];
for (let m = 0; m < 18; m++) ALL_MOVES.push(m);

const P1A = bfs(N_TWIST, N_SLICE, TWIST_MOVE, SLICE_MOVE, ALL_MOVES, 0, GOAL_SLICE);
const P1B = bfs(N_FLIP, N_SLICE, FLIP_MOVE, SLICE_MOVE, ALL_MOVES, 0, GOAL_SLICE);
const P2A = bfs(N_CPERM, N_SPERM, CPERM_MOVE, SPERM_MOVE, MOVES_2, 0, 0);
const P2B = bfs(N_EPERM, N_SPERM, EPERM_MOVE, SPERM_MOVE, MOVES_2, 0, 0);

const h1 = (twist: number, flip: number, slice: number): number => {
  const a = P1A[twist * N_SLICE + slice];
  const b = P1B[flip * N_SLICE + slice];
  return a > b ? a : b;
};
const h2 = (cp: number, ep: number, sp: number): number => {
  const a = P2A[cp * N_SPERM + sp];
  const b = P2B[ep * N_SPERM + sp];
  return a > b ? a : b;
};

// ---------------------------------------------------------------- search

const OPPSITE = [3, 4, 5, 0, 1, 2];
const P1_MAX = 12;
const D2_MAX = 18;

class Budget extends Error {}

let nodes = 0;
let nodeCap = 0;

const path1 = new Uint8Array(32);
const path2 = new Uint8Array(32);
let bestLen = 99;
let bestSolution: number[] = [];

// Scratch cube state rebuilt from the root and the phase-1 path at each leaf.
let rootCp = new Uint8Array(8);
let rootCo = new Uint8Array(8);
let rootEp = new Uint8Array(12);
let rootEo = new Uint8Array(12);
const leafCp = new Uint8Array(8);
const leafCo = new Uint8Array(8);
const leafEp = new Uint8Array(12);
const leafEo = new Uint8Array(12);

function rebuild(depth: number): void {
  leafCp.set(rootCp);
  leafCo.set(rootCo);
  leafEp.set(rootEp);
  leafEo.set(rootEo);
  for (let i = 0; i < depth; i++) applyMove(leafCp, leafCo, leafEp, leafEo, path1[i]);
}

function dfs2(cp: number, ep: number, sp: number, depth: number, limit: number, lastFace: number): boolean {
  if (++nodes > nodeCap) throw new Budget();
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depth >= limit) return false;
  if (depth + h2(cp, ep, sp) > limit) return false;
  const cpBase = cp * 18;
  const epBase = ep * 18;
  const spBase = sp * 18;
  for (let k = 0; k < 10; k++) {
    const m = MOVES_2[k];
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (face === OPPSITE[lastFace] && face < lastFace) continue;
    path2[depth] = m;
    if (dfs2(CPERM_MOVE[cpBase + m], EPERM_MOVE[epBase + m], SPERM_MOVE[spBase + m], depth + 1, limit, face)) return true;
  }
  return false;
}

/** The shortest phase-2 solution of this G1 state within `limit` moves, or null. Its paths land in path2. */
function solvePhase2(cp: number, ep: number, sp: number, limit: number): number {
  const lo = h2(cp, ep, sp);
  for (let d = lo; d <= limit && d <= D2_MAX; d++) {
    if (dfs2(cp, ep, sp, 0, d, -1)) return d;
  }
  return -1;
}

function tryLeaf(depth: number): void {
  rebuild(depth);
  const cp = getCPerm(leafCp);
  const ep = getEPerm(leafEp);
  const sp = getSPerm(leafEp);
  const bound = h2(cp, ep, sp);
  if (depth + bound >= bestLen) return;
  const limit = bestLen - 1 - depth;
  const d2 = solvePhase2(cp, ep, sp, limit);
  if (d2 < 0) return;
  bestLen = depth + d2;
  const sol: number[] = [];
  for (let i = 0; i < depth; i++) sol.push(path1[i]);
  for (let i = 0; i < d2; i++) sol.push(path2[i]);
  bestSolution = sol;
}

function dfs1(twist: number, flip: number, slice: number, depth: number, maxDepth: number, lastFace: number): void {
  if (++nodes > nodeCap) throw new Budget();
  if (twist === 0 && flip === 0 && slice === GOAL_SLICE) tryLeaf(depth);
  if (depth >= maxDepth) return;
  const hh = h1(twist, flip, slice);
  if (depth + hh > maxDepth) return;
  if (depth + hh >= bestLen) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (face === OPPSITE[lastFace] && face < lastFace) continue;
    path1[depth] = m;
    dfs1(TWIST_MOVE[twist * 18 + m], FLIP_MOVE[flip * 18 + m], SLICE_MOVE[slice * 18 + m], depth + 1, maxDepth, face);
  }
}

const turnsOf = (m: number): number => (m % 3) + 1;
const moveFor = (face: number, turns: number): number => face * 3 + [0, 1, 2][turns - 1];

/**
 * Shorten a move sequence without changing its effect: consecutive turns of one face
 * combine into at most one move, and X Y X turns into Y when Y sits on the opposite
 * face (opposite faces commute).
 */
function reduce(sol: number[]): number[] {
  const s = sol.slice();
  for (let guard = 0; guard < 64; guard++) {
    let changed = false;
    for (let i = 0; i + 1 < s.length; i++) {
      const face = (s[i] / 3) | 0;
      if (((s[i + 1] / 3) | 0) !== face) continue;
      const turns = (turnsOf(s[i]) + turnsOf(s[i + 1])) % 4;
      s.splice(i, 2, ...(turns === 0 ? [] : [moveFor(face, turns)]));
      changed = true;
      i--;
    }
    if (changed) continue;
    for (let i = 0; i + 2 < s.length; i++) {
      const face = (s[i] / 3) | 0;
      if (((s[i + 2] / 3) | 0) !== face) continue;
      if (((s[i + 1] / 3) | 0) !== OPPSITE[face]) continue;
      const turns = (turnsOf(s[i]) + turnsOf(s[i + 2])) % 4;
      s.splice(i, 3, s[i + 1], ...(turns === 0 ? [] : [moveFor(face, turns)]));
      changed = true;
      break;
    }
    if (!changed) break;
  }
  return s;
}
const normalize = reduce;

function solve(cube: { cp: Uint8Array; co: Uint8Array; ep: Uint8Array; eo: Uint8Array }, cap: number): number[] {
  rootCp = Uint8Array.from(cube.cp);
  rootCo = Uint8Array.from(cube.co);
  rootEp = Uint8Array.from(cube.ep);
  rootEo = Uint8Array.from(cube.eo);
  const twist = getTwist(rootCo);
  const flip = getFlip(rootEo);
  const slice = getSlice(rootEp);
  if (twist === 0 && flip === 0 && slice === GOAL_SLICE && getCPerm(rootCp) === 0 && getEPerm(rootEp) === 0 && getSPerm(rootEp) === 0)
    return [];

  nodes = 0;
  nodeCap = cap;
  bestLen = 99;
  bestSolution = [];
  const start = h1(twist, flip, slice);
  try {
    // Iterative deepening on the phase-1 depth; at every G1 state reached, phase 2 is
    // solved optimally. Once a length is known, both searches are pruned by it, so each
    // further depth only looks for something strictly shorter.
    for (let maxDepth = start; maxDepth <= P1_MAX; maxDepth++) dfs1(twist, flip, slice, 0, maxDepth, -1);
  } catch (e) {
    if (!(e instanceof Budget)) throw e;
  }
  if (bestSolution.length === 0) {
    // No solution within the budget (should not happen): answer with the best found in a
    // second, unrestricted pass so the instance is never left unanswered.
    nodes = 0;
    nodeCap = cap * 4;
    bestLen = 99;
    try {
      for (let maxDepth = start; maxDepth <= P1_MAX; maxDepth++) dfs1(twist, flip, slice, 0, maxDepth, -1);
    } catch (e) {
      if (!(e instanceof Budget)) throw e;
    }
  }
  return normalize(bestSolution);
}

// ---------------------------------------------------------------- main

/** The inverse cube: its solution, reversed and inverted, solves this one. */
function invert(cube: { cp: Uint8Array; co: Uint8Array; ep: Uint8Array; eo: Uint8Array }) {
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) {
    cp[cube.cp[i]] = i;
    co[cube.cp[i]] = (3 - cube.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    ep[cube.ep[i]] = i;
    eo[cube.ep[i]] = cube.eo[i];
  }
  return { cp, co, ep, eo };
}

/** The inverse of a move sequence: reversed, each move's power inverted. */
function invertSolution(sol: number[]): number[] {
  const out: number[] = [];
  for (let i = sol.length - 1; i >= 0; i--) {
    const m = sol[i];
    out.push(((m / 3) | 0) * 3 + [2, 1, 0][m % 3]);
  }
  return out;
}

const ids = readdirSync(INPUT).sort();
const cap = NODE_CAP;
for (const id of ids) {
  const text = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim();
  const cube = parseCube(text);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  let sol = solve(cube, cap);
  const inv = solve(invert(cube), cap);
  const invSol = reduce(invertSolution(inv));
  if (invSol.length > 0 && (sol.length === 0 || invSol.length < sol.length)) sol = invSol;
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), sol.map((m) => MOVE_NAME[m]).join(' ') + '\n');
}

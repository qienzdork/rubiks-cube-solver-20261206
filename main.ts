// Rubik's Cube solver — an original two-phase solver written from scratch.
// Phase 1 drives the cube into the subgroup G1 (all edges and corners oriented,
// E-slice edges in the E slice); phase 2 finishes it with quarter turns of U/D
// and half turns of R/L/F/B. Both phases are IDA* over coordinate pruning
// tables that this program builds itself at startup by breadth-first search.
// The search budget is a fixed NODE COUNT per cube, never wall time, so two
// executions write byte-identical output. Node 22, no dependencies, no network.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) for (const s of ['', '2', "'"]) MOVE_NAMES.push(FACES[f] + s);
// Move number m = face * 3 + power (0 = quarter clockwise, 1 = half, 2 = counter).

// The six face turns as cubie permutations (the task's own definition of the
// cube: corners URF UFL ULB UBR DFR DLF DBL DRB, edges UR UF UL UB DR DF DL
// DB FR FL BL BR). newCp[to] = cp[cpMove[to]], newCo[to] = (co[cpMove[to]] +
// coMove[to]) % 3, and likewise for the edges.
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Compose the six face turns into all 18 moves (quarter, half, counter).
const MCp = new Array(18);
const MCo = new Array(18);
const MEp = new Array(18);
const MEo = new Array(18);
for (let f = 0; f < 6; f++) {
  for (let p = 0; p < 3; p++) {
    const m = f * 3 + p;
    let cp = [0, 1, 2, 3, 4, 5, 6, 7];
    let co = [0, 0, 0, 0, 0, 0, 0, 0];
    let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let k = 0; k <= p; k++) {
      const ncp = new Array(8);
      const nco = new Array(8);
      for (let i = 0; i < 8; i++) {
        ncp[i] = cp[BASIC_CP[f][i]];
        nco[i] = (co[BASIC_CP[f][i]] + BASIC_CO[f][i]) % 3;
      }
      const nep = new Array(12);
      const neo = new Array(12);
      for (let i = 0; i < 12; i++) {
        nep[i] = ep[BASIC_EP[f][i]];
        neo[i] = (eo[BASIC_EP[f][i]] + BASIC_EO[f][i]) % 2;
      }
      cp = ncp; co = nco; ep = nep; eo = neo;
    }
    MCp[m] = cp; MCo[m] = co; MEp[m] = ep; MEo[m] = eo;
  }
}

// Facelet layout: 54 letters, faces U R F D L B, nine facelets each, row by
// row as seen from outside with U up. Corner/edge facelet positions.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Parse a 54-letter facelet string into cubie form, or null when invalid.
// A corner's orientation is which of its three facelets carries the U/D colour.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const key = s[CORNER_FACELET[i][ori]] + s[CORNER_FACELET[i][(ori + 1) % 3]] + s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.indexOf(key);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.indexOf(b + a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  const cube = { cp, co, ep, eo };
  if (toFacelets(cube) !== s) return null;
  return cube;
}

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  }
  return out.join('');
}

// Apply move m to a cubie cube, in place (temp arrays hold the result).
function applyMove(c, m) {
  const p = MCp[m];
  const q = MCo[m];
  const r = MEp[m];
  const t = MEo[m];
  const ncp = new Array(8);
  const nco = new Array(8);
  for (let i = 0; i < 8; i++) {
    ncp[i] = c.cp[p[i]];
    nco[i] = (c.co[p[i]] + q[i]) % 3;
  }
  const nep = new Array(12);
  const neo = new Array(12);
  for (let i = 0; i < 12; i++) {
    nep[i] = c.ep[r[i]];
    neo[i] = (c.eo[r[i]] + t[i]) % 2;
  }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
  return c;
}

function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// ---- Coordinates ----
// Phase 1: twist (corner orientation, 3^7), flip (edge orientation, 2^11),
// slice (which 4 of the 12 edge slots hold E-slice edges, C(12,4) = 495).
// Phase 2: corner permutation (8!), U/D edge permutation (8!), E-slice
// permutation (4!). Solved state is coordinate 0 in every case.
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

function twistOf(co) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
function flipOf(eo) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}
// Combination rank of the 4 E-edge slots, shifted so the solved set is 0.
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  let rank = 0;
  for (let i = 0; i < 4; i++) rank += cnk(pos[i], i + 1);
  return 494 - rank;
}
function slicePositions(s) {
  let target = 494 - s;
  const pos = [0, 0, 0, 0];
  for (let i = 3; i >= 0; i--) {
    let p = i;
    while (cnk(p + 1, i + 1) <= target) p++;
    pos[i] = p;
    target -= cnk(p, i + 1);
  }
  return pos;
}
// Lehmer code of a permutation (values 0..n-1).
function permCoord(p) {
  const n = p.length;
  let c = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) cnt++;
    c += cnt * FACT[n - 1 - i];
  }
  return c;
}
function permFromCoord(c, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = Math.floor(c / f);
    c -= d * f;
    p[i] = avail.splice(d, 1)[0];
  }
  return p;
}
function cpOf(cp) { return permCoord(cp); }
function ep8Of(ep) { return permCoord(ep.slice(0, 8)); }
function mpOf(ep) { return permCoord(ep.slice(8).map((v) => v - 8)); }

// ---- Coordinate move tables ----
// Phase-1 tables over all 18 moves.
const TWIST_MOVE = new Uint16Array(2187 * 18);
const FLIP_MOVE = new Uint16Array(2048 * 18);
const SLICE_MOVE = new Uint16Array(495 * 18);
for (let t = 0; t < 2187; t++) {
  const co = new Array(8);
  let x = t;
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = x % 3; sum += co[i]; x = Math.floor(x / 3); }
  co[7] = (3 - (sum % 3)) % 3;
  for (let m = 0; m < 18; m++) {
    const nco = new Array(8);
    for (let i = 0; i < 8; i++) nco[i] = (co[MCp[m][i]] + MCo[m][i]) % 3;
    TWIST_MOVE[t * 18 + m] = twistOf(nco);
  }
}
for (let f = 0; f < 2048; f++) {
  const eo = new Array(12);
  let x = f;
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = x % 2; sum += eo[i]; x = Math.floor(x / 2); }
  eo[11] = sum % 2;
  for (let m = 0; m < 18; m++) {
    const neo = new Array(12);
    for (let i = 0; i < 12; i++) neo[i] = (eo[MEp[m][i]] + MEo[m][i]) % 2;
    FLIP_MOVE[f * 18 + m] = flipOf(neo);
  }
}
for (let s = 0; s < 495; s++) {
  const pos = slicePositions(s);
  const ep = new Array(12);
  let e = 0;
  let ne = 8;
  for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? ne++ : e++;
  for (let m = 0; m < 18; m++) {
    const nep = new Array(12);
    for (let i = 0; i < 12; i++) nep[i] = ep[MEp[m][i]];
    SLICE_MOVE[s * 18 + m] = sliceOf(nep);
  }
}
// Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2 (quarter turns of U/D, half turns else).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const CP_MOVE = new Uint16Array(40320 * 10);
const EP_MOVE = new Uint16Array(40320 * 10);
const MP_MOVE = new Uint8Array(24 * 10);
for (let c = 0; c < 40320; c++) {
  const cp = permFromCoord(c, 8);
  for (let k = 0; k < 10; k++) {
    const m = P2_MOVES[k];
    const ncp = new Array(8);
    for (let i = 0; i < 8; i++) ncp[i] = cp[MCp[m][i]];
    CP_MOVE[c * 10 + k] = permCoord(ncp);
  }
}
for (let e = 0; e < 40320; e++) {
  const ep = permFromCoord(e, 8);
  for (let k = 0; k < 10; k++) {
    const m = P2_MOVES[k];
    const nep = new Array(8);
    for (let i = 0; i < 8; i++) nep[i] = ep[MEp[m][i]];
    EP_MOVE[e * 10 + k] = permCoord(nep);
  }
}
for (let v = 0; v < 24; v++) {
  const mp = permFromCoord(v, 4);
  for (let k = 0; k < 10; k++) {
    const m = P2_MOVES[k];
    // E-slice slots are 8..11; a phase-2 move maps slot i to MEp[m][i].
    const nmp = new Array(4);
    for (let i = 0; i < 4; i++) nmp[i] = mp[MEp[m][8 + i] - 8];
    MP_MOVE[v * 10 + k] = permCoord(nmp);
  }
}

// ---- Pruning tables (breadth-first search from the solved coordinate) ----
// A table entry is the exact distance inside its coordinate subspace, hence
// an admissible heuristic for the full search (never overestimates).
function bfsSingle(move, size, nMoves) {
  const prun = new Uint8Array(size).fill(255);
  prun[0] = 0;
  const q = new Int32Array(size);
  let head = 0;
  let tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const cur = q[head++];
    const d = prun[cur] + 1;
    const base = cur * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const nxt = move[base + m];
      if (prun[nxt] === 255) {
        prun[nxt] = d;
        q[tail++] = nxt;
      }
    }
  }
  return prun;
}
function bfsCombined(moveA, sizeA, moveB, sizeB, nMoves) {
  const size = sizeA * sizeB;
  const prun = new Uint8Array(size).fill(255);
  prun[0] = 0;
  const q = new Int32Array(size);
  let head = 0;
  let tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const cur = q[head++];
    const d = prun[cur] + 1;
    const a = Math.floor(cur / sizeB);
    const b = cur % sizeB;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const nxt = moveA[baseA + m] * sizeB + moveB[baseB + m];
      if (prun[nxt] === 255) {
        prun[nxt] = d;
        q[tail++] = nxt;
      }
    }
  }
  return prun;
}

const TWIST_PRUN = bfsSingle(TWIST_MOVE, 2187, 18);
const FLIP_PRUN = bfsSingle(FLIP_MOVE, 2048, 18);
const SLICE_PRUN = bfsSingle(SLICE_MOVE, 495, 18);
const FLIP_SLICE_PRUN = bfsCombined(FLIP_MOVE, 2048, SLICE_MOVE, 495, 18);
const TWIST_SLICE_PRUN = bfsCombined(TWIST_MOVE, 2187, SLICE_MOVE, 495, 18);
const CP_PRUN = bfsSingle(CP_MOVE, 40320, 10);
const EP_PRUN = bfsSingle(EP_MOVE, 40320, 10);
const MP_PRUN = bfsSingle(MP_MOVE, 24, 10);
const CP_MP_PRUN = bfsCombined(CP_MOVE, 40320, MP_MOVE, 24, 10);
const EP_MP_PRUN = bfsCombined(EP_MOVE, 40320, MP_MOVE, 24, 10);

function h1(twist, flip, slice) {
  const a = FLIP_SLICE_PRUN[flip * 495 + slice];
  const b = TWIST_SLICE_PRUN[twist * 495 + slice];
  return a > b ? a : b;
}
function h2(cp, ep, mp) {
  let h = CP_PRUN[cp];
  const e = EP_PRUN[ep];
  if (e > h) h = e;
  const m = MP_PRUN[mp];
  if (m > h) h = m;
  const cs = CP_MP_PRUN[cp * 24 + mp];
  if (cs > h) h = cs;
  const es = EP_MP_PRUN[ep * 24 + mp];
  if (es > h) h = es;
  return h;
}

// ---- Search ----
// Budgets are node counts, fixed per cube, so the search is deterministic.
const PER_CUBE_NODES = 30000000;
const P1_PER_DEPTH = 100000;
let S_p2CallCap = 120000; // max nodes in one phase-2 call (raised in rescue)

let S_nodes = 0;
let S_budget = 0;
let S_limit = 0; // node ceiling for the current phase-2 call
let S_bestLen = Infinity;
let S_bestSeq = null;
let S_cube = null;
let S_p1Count = 0;
let S_p1Cap = 0;
let S_p2Depth = -1;
let S_p2Cap = 12; // absolute ceiling on phase-2 depth for this round
let S_collect = false;
let S_states = []; // collected phase-1 solutions: { path, cube, d1 }

// Phase-2 IDA* over (corner perm, U/D edge perm, E-slice perm). Moves are
// tried in the fixed P2_MOVES order; consecutive moves never share a face,
// and three in a row never share an axis (both are redundant in the metric).
function dfs2(cp, ep, mp, depth, maxDepth, path, lastFace, lastAxis, lastLastAxis) {
  if (S_nodes >= S_limit) return false;
  S_nodes++;
  if (cp === 0 && ep === 0 && mp === 0) {
    S_p2Depth = depth;
    return true;
  }
  if (depth === maxDepth) return false;
  if (h2(cp, ep, mp) > maxDepth - depth) return false;
  for (let k = 0; k < 10; k++) {
    const m = P2_MOVES[k];
    const face = (m / 3) | 0;
    const axis = face % 3;
    if (face === lastFace) continue;
    if (axis === lastAxis && axis === lastLastAxis) continue;
    path[depth] = m;
    if (dfs2(CP_MOVE[cp * 10 + k], EP_MOVE[ep * 10 + k], MP_MOVE[mp * 10 + k], depth + 1, maxDepth, path, face, axis, lastAxis)) return true;
    if (S_nodes >= S_limit) return false;
  }
  return false;
}

// Given a phase-1 solution (path of length d1), search phase 2 for the
// shortest completion that can still beat the incumbent total. The depth
// cap S_p2Cap bounds one call; a per-call node cap keeps a single bad state
// from eating the cube's budget.
function searchPhase2(cubeAfterP1, d1, path1) {
  const cp = cpOf(cubeAfterP1.cp);
  const ep = ep8Of(cubeAfterP1.ep);
  const mp = mpOf(cubeAfterP1.ep);
  const lo = h2(cp, ep, mp);
  let limit = S_p2Cap;
  if (S_bestLen !== Infinity) limit = Math.min(limit, S_bestLen - 1 - d1);
  if (limit < lo) return;
  const savedLimit = S_limit;
  S_limit = Math.min(S_budget, S_nodes + S_p2CallCap);
  const path2 = new Array(20);
  for (let lim = lo; lim <= limit; lim++) {
    S_p2Depth = -1;
    if (dfs2(cp, ep, mp, 0, lim, path2, -1, -1, -1)) {
      const total = d1 + S_p2Depth;
      if (total < S_bestLen) {
        S_bestLen = total;
        S_bestSeq = path1.concat(path2.slice(0, S_p2Depth));
      }
      S_limit = savedLimit;
      return;
    }
    if (S_nodes >= S_limit) break;
  }
  S_limit = savedLimit;
}

// Enumerate phase-1 solutions of exactly `target` moves, up to S_p1Cap of
// them. In collect mode the solutions are stored for later probing; otherwise
// phase 2 runs on each as it is found. Same-face / same-axis pruning as phase 2.
function enumP1(twist, flip, slice, depth, target, path, lastFace, lastAxis, lastLastAxis) {
  if (S_nodes >= S_budget || S_p1Count >= S_p1Cap) return;
  S_nodes++;
  if (depth === target) {
    if (twist === 0 && flip === 0 && slice === 0) {
      S_p1Count++;
      const c2 = cloneCube(S_cube);
      for (let i = 0; i < target; i++) applyMove(c2, path[i]);
      if (S_collect) {
        S_states.push({ path: path.slice(0, target), cube: c2, d1: target });
      } else {
        searchPhase2(c2, target, path.slice(0, target));
      }
    }
    return;
  }
  if (h1(twist, flip, slice) > target - depth) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    const axis = face % 3;
    if (face === lastFace) continue;
    if (axis === lastAxis && axis === lastLastAxis) continue;
    path[depth] = m;
    enumP1(TWIST_MOVE[twist * 18 + m], FLIP_MOVE[flip * 18 + m], SLICE_MOVE[slice * 18 + m], depth + 1, target, path, face, axis, lastAxis);
    if (S_nodes >= S_budget || S_p1Count >= S_p1Cap) return;
  }
}

// One enumeration pass over `depths` (in the given order), probing phase 2
// on each phase-1 solution as it is found. Stops when the per-depth state
// cap or the node budget is reached. Returns true when the budget is spent.
function sweepDepths(twist, flip, slice, path, depths, perDepth, cap) {
  S_collect = false;
  S_p2Cap = cap;
  for (const d1 of depths) {
    S_p1Count = 0;
    S_p1Cap = perDepth;
    enumP1(twist, flip, slice, 0, d1, path, -1, -1, -1);
    if (S_nodes >= S_budget) return true;
  }
  return false;
}

function solveCube(cube) {
  S_cube = cube;
  S_nodes = 0;
  S_budget = PER_CUBE_NODES;
  S_limit = S_budget;
  S_bestLen = Infinity;
  S_bestSeq = null;
  S_states = [];
  const twist = twistOf(cube.co);
  const flip = flipOf(cube.eo);
  const slice = sliceOf(cube.ep);
  const path = new Array(13);
  // Minimal phase-1 depth (first solution only, collected not probed).
  let d1min = -1;
  for (let t = h1(twist, flip, slice); t <= 12; t++) {
    S_p1Count = 0;
    S_p1Cap = 1;
    S_collect = true;
    S_p2Cap = 12;
    enumP1(twist, flip, slice, 0, t, path, -1, -1, -1);
    if (S_p1Count > 0) { d1min = t; break; }
    if (S_nodes >= S_budget) break;
  }
  if (d1min >= 0) {
    // Depths deepest-first: the best totals come from deep phase 1 with a
    // short phase 2, so the deepest depth gets the budget first.
    const depths = [];
    for (let d = Math.min(12, d1min + 3); d >= d1min; d--) depths.push(d);
    // One continuous pass: probe with a phase-2 cap of 11; the best-driven
    // limit tightens each probe as the incumbent improves, and the per-depth
    // node shares spread the budget over the depths.
    sweepDepths(twist, flip, slice, path, depths, P1_PER_DEPTH, 11);
    // If nothing was found, raise the cap (rare).
    if (S_bestSeq === null && S_nodes < S_budget) {
      sweepDepths(twist, flip, slice, path, depths, P1_PER_DEPTH, 14);
    }
  }
  // Rescue: if nothing was found at all, spend a larger fixed budget on the
  // minimal depth with the full phase-2 cap.
  if (S_bestSeq === null) {
    S_nodes = 0;
    S_budget = 10000000;
    S_limit = S_budget;
    S_p2CallCap = 10000000;
    S_collect = false;
    S_p2Cap = 18;
    for (let t = h1(twist, flip, slice); t <= 12; t++) {
      S_p1Count = 0;
      S_p1Cap = 1;
      enumP1(twist, flip, slice, 0, t, path, -1, -1, -1);
      if (S_p1Count > 0) break;
      if (S_nodes >= S_budget) break;
    }
  }
  return S_bestSeq;
}

// ---- Driver ----
// Reads /input/<id>/cube.txt for every instance, writes the move string to
// /output/<id>/solution.txt, creating each /output/<id>/ itself. /output
// itself is never deleted. A cube that cannot be parsed still gets an (empty)
// answer file so the run never fails on one instance.
const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(INPUT).sort()) {
  let sol = '';
  try {
    const text = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(text);
    if (cube !== null) {
      const seq = solveCube(cube);
      if (seq !== null) sol = seq.map((m) => MOVE_NAMES[m]).join(' ');
    }
  } catch (e) {
    sol = '';
  }
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), sol + '\n');
}

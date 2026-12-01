// Two-phase Rubik's Cube solver (Kociemba's algorithm), searching total
// solution length from a lower bound upward so short solutions win.
// Deterministic: search is bounded by node counts, never by the clock.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const NODE_BUDGET = 2000000;

// Corner order: URF UFL ULB UBR DFR DLF DBL DRB
// Edge order:   UR UF UL UB DR DF DL DB FR FL BL BR
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = [
  [0, 1, 2], [0, 2, 4], [0, 4, 5], [0, 5, 1],
  [3, 2, 1], [3, 4, 2], [3, 5, 4], [3, 1, 5],
];
const EDGE_COLOR = [
  [0, 1], [0, 2], [0, 4], [0, 5],
  [3, 1], [3, 2], [3, 4], [3, 5],
  [2, 1], [2, 4], [5, 4], [5, 1],
];

// Quarter turns U, R, F, D, L, B as cubie moves.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

function applyMove(c, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[m.cp[i]]; co[i] = (c.co[m.cp[i]] + m.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[m.ep[i]]; eo[i] = (c.eo[m.ep[i]] + m.eo[i]) % 2; }
  return { cp, co, ep, eo };
}

// All 18 moves: index = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
const MOVES = [];
for (let f = 0; f < 6; f++) {
  let cur = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  for (let p = 0; p < 3; p++) { cur = applyMove(cur, BASIC[f]); MOVES.push(cur); }
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

function fromFacelets(s) {
  const col = [...s].map((ch) => FACES.indexOf(ch));
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const f = CORNER_FACELET[i].map((x) => col[x]);
    for (let j = 0; j < 8; j++) {
      if (CORNER_COLOR[j].every((c) => f.includes(c))) {
        cp[i] = j;
        co[i] = f.indexOf(CORNER_COLOR[j][0]);
        break;
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    const f = EDGE_FACELET[i].map((x) => col[x]);
    for (let j = 0; j < 12; j++) {
      if (EDGE_COLOR[j].every((c) => f.includes(c))) {
        ep[i] = j;
        eo[i] = f[0] === EDGE_COLOR[j][0] ? 0 : 1;
        break;
      }
    }
  }
  return { cp, co, ep, eo };
}

// ---- Phase 1 coordinates ----
const Cnk = (n, k) => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
};
function sliceEncode(ep) {
  let rank = 0, k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { rank += Cnk(i, ++k); }
  return rank;
}
function sliceDecode(rank) {
  const pos = [];
  let r = rank;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (Cnk(p + 1, k) <= r) p++;
    pos.push(p);
    r -= Cnk(p, k);
  }
  return pos.reverse();
}
const SLICE_GOAL = sliceEncode([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
const twistEncode = (co) => { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; };
const flipEncode = (eo) => { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + eo[i]; return t; };

const twistMove = new Uint16Array(2187 * 18);
const flipMove = new Uint16Array(2048 * 18);
const sliceMove = new Uint16Array(495 * 18);
for (let t = 0; t < 2187; t++) {
  const co = new Array(8);
  let x = t, sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = x % 3; sum += co[i]; x = (x / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  for (let m = 0; m < 18; m++) {
    const mv = MOVES[m], nco = new Array(8);
    for (let i = 0; i < 8; i++) nco[i] = (co[mv.cp[i]] + mv.co[i]) % 3;
    twistMove[t * 18 + m] = twistEncode(nco);
  }
}
for (let t = 0; t < 2048; t++) {
  const eo = new Array(12);
  let x = t, sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = x % 2; sum += eo[i]; x >>= 1; }
  eo[11] = sum % 2;
  for (let m = 0; m < 18; m++) {
    const mv = MOVES[m], neo = new Array(12);
    for (let i = 0; i < 12; i++) neo[i] = (eo[mv.ep[i]] + mv.eo[i]) % 2;
    flipMove[t * 18 + m] = flipEncode(neo);
  }
}
for (let s = 0; s < 495; s++) {
  const pos = new Set(sliceDecode(s));
  for (let m = 0; m < 18; m++) {
    const mv = MOVES[m], ep = new Array(12).fill(0);
    for (let i = 0; i < 12; i++) ep[i] = pos.has(mv.ep[i]) ? 8 : 0;
    sliceMove[s * 18 + m] = sliceEncode(ep);
  }
}

function bfs(size, start, expand) {
  const dist = new Uint8Array(size).fill(255);
  const q = new Int32Array(size);
  let head = 0, tail = 0;
  dist[start] = 0;
  q[tail++] = start;
  while (head < tail) {
    const cur = q[head++];
    const d = dist[cur] + 1;
    expand(cur, (nxt) => {
      if (dist[nxt] === 255) { dist[nxt] = d; q[tail++] = nxt; }
    });
  }
  return dist;
}
const pruneSF = bfs(495 * 2048, SLICE_GOAL * 2048, (cur, push) => {
  const s = (cur / 2048) | 0, f = cur % 2048;
  for (let m = 0; m < 18; m++) push(sliceMove[s * 18 + m] * 2048 + flipMove[f * 18 + m]);
});
const pruneST = bfs(495 * 2187, SLICE_GOAL * 2187, (cur, push) => {
  const s = (cur / 2187) | 0, t = cur % 2187;
  for (let m = 0; m < 18; m++) push(sliceMove[s * 18 + m] * 2187 + twistMove[t * 18 + m]);
});
const lb1 = (tw, fl, sl) => Math.max(pruneSF[sl * 2048 + fl], pruneST[sl * 2187 + tw]);

// ---- Phase 2 coordinates ----
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permEncode(p) {
  let rank = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    rank += smaller * FACT[p.length - 1 - i];
  }
  return rank;
}
function permDecode(rank, n) {
  const p = [], avail = Array.from({ length: n }, (_, i) => i);
  let r = rank;
  for (let i = n - 1; i >= 0; i--) {
    const idx = (r / FACT[i]) | 0;
    r -= idx * FACT[i];
    p.push(avail.splice(idx, 1)[0]);
  }
  return p;
}
const P2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U U2 U' D D2 D' R2 F2 L2 B2
const cornerMove = new Uint16Array(40320 * 10);
const edgeMove = new Uint16Array(40320 * 10);
const slicePermMove = new Uint8Array(24 * 10);
for (let r = 0; r < 40320; r++) {
  const cp = permDecode(r, 8), ep = permDecode(r, 8);
  for (let k = 0; k < 10; k++) {
    const mv = MOVES[P2[k]];
    cornerMove[r * 10 + k] = permEncode(cp.map((_, i) => cp[mv.cp[i]]));
    edgeMove[r * 10 + k] = permEncode(ep.map((_, i) => ep[mv.ep[i]]));
  }
}
for (let r = 0; r < 24; r++) {
  const sp = permDecode(r, 4);
  for (let k = 0; k < 10; k++) {
    const mv = MOVES[P2[k]];
    slicePermMove[r * 10 + k] = permEncode(sp.map((_, i) => sp[mv.ep[8 + i] - 8]));
  }
}
const pruneCS = bfs(40320 * 24, 0, (cur, push) => {
  const c = (cur / 24) | 0, s = cur % 24;
  for (let k = 0; k < 10; k++) push(cornerMove[c * 10 + k] * 24 + slicePermMove[s * 10 + k]);
});
const pruneES = bfs(40320 * 24, 0, (cur, push) => {
  const e = (cur / 24) | 0, s = cur % 24;
  for (let k = 0; k < 10; k++) push(edgeMove[e * 10 + k] * 24 + slicePermMove[s * 10 + k]);
});
const lb2 = (c, e, s) => Math.max(pruneCS[c * 24 + s], pruneES[e * 24 + s]);

// ---- Search ----
let nodes = 0;
let overBudget = false;
const path2 = [];
function dfs2(c, e, s, remaining, prevFace, depth) {
  if (c === 0 && e === 0 && s === 0) return true;
  if (remaining === 0) return false;
  if (lb2(c, e, s) > remaining) return false;
  if (++nodes > NODE_BUDGET) { overBudget = true; return false; }
  for (let k = 0; k < 10; k++) {
    const m = P2[k], face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face % 3 === prevFace % 3 && face < prevFace) continue;
    path2[depth] = m;
    if (dfs2(cornerMove[c * 10 + k], edgeMove[e * 10 + k], slicePermMove[s * 10 + k], remaining - 1, face, depth + 1)) return true;
    if (overBudget) return false;
  }
  return false;
}

function solveCube(cube) {
  const isSolved = cube.cp.every((v, i) => v === i) && cube.co.every((v) => v === 0)
    && cube.ep.every((v, i) => v === i) && cube.eo.every((v) => v === 0);
  if (isSolved) return [];
  const tw0 = twistEncode(cube.co), fl0 = flipEncode(cube.eo), sl0 = sliceEncode(cube.ep);
  const path1 = [];
  let solution = null;
  let bestTotal = 25;

  function phase2Optimal(cc, ee, ss, maxDepth) {
    for (let d = lb2(cc, ee, ss); d <= maxDepth; d++) {
      if (dfs2(cc, ee, ss, d, -1, 0)) {
        const out = [];
        let c = cc, e = ee, s = ss;
        for (let i = 0; i < d; i++) {
          const m = path2[i];
          out.push(m);
          const k = P2.indexOf(m);
          c = cornerMove[c * 10 + k]; e = edgeMove[e * 10 + k]; s = slicePermMove[s * 10 + k];
          if (c === 0 && e === 0 && s === 0) break;
        }
        return out;
      }
      if (overBudget) return null;
    }
    return null;
  }

  function dfs1(tw, fl, sl, remaining, prevFace, depth) {
    const lb = lb1(tw, fl, sl);
    if (lb > remaining) return;
    if (depth + lb >= bestTotal) return;
    if (remaining === 0) {
      if (tw === 0 && fl === 0 && sl === SLICE_GOAL) {
        let c = cube;
        for (let i = 0; i < depth; i++) c = applyMove(c, MOVES[path1[i]]);
        const cc = permEncode(c.cp);
        const ee = permEncode(c.ep.slice(0, 8));
        const ss = permEncode(c.ep.slice(8).map((v) => v - 8));
        if (depth + lb2(cc, ee, ss) < bestTotal) {
          const p2 = phase2Optimal(cc, ee, ss, bestTotal - depth - 1);
          if (p2) {
            bestTotal = depth + p2.length;
            solution = [...path1.slice(0, depth), ...p2];
          }
        }
      }
      return;
    }
    if (tw === 0 && fl === 0 && sl === SLICE_GOAL) return;
    if (++nodes > NODE_BUDGET) { overBudget = true; return; }
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      if (prevFace >= 0 && face % 3 === prevFace % 3 && face < prevFace) continue;
      path1[depth] = m;
      dfs1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], remaining - 1, face, depth + 1);
      if (overBudget) return;
    }
  }

  nodes = 0;
  overBudget = false;
  const startLB = lb1(tw0, fl0, sl0);
  for (let d1 = startLB; d1 < bestTotal && d1 <= 16; d1++) {
    dfs1(tw0, fl0, sl0, d1, -1, 0);
    if (overBudget) break;
  }
  if (!solution) {
    nodes = 0;
    overBudget = false;
    bestTotal = 40;
    for (let d1 = startLB; d1 <= 16 && !solution; d1++) {
      dfs1(tw0, fl0, sl0, d1, -1, 0);
    }
  }
  if (!solution) return [];
  // Merge adjacent same-face moves (phase boundary can create them).
  const merged = [];
  for (const m of solution) {
    const face = (m / 3) | 0, power = (m % 3) + 1;
    const last = merged[merged.length - 1];
    if (last && last.face === face) {
      last.power = (last.power + power) % 4;
      if (last.power === 0) merged.pop();
    } else merged.push({ face, power });
  }
  return merged.map(({ face, power }) => face * 3 + (power - 1));
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const moves = solveCube(fromFacelets(s));
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}

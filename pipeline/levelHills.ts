/**
 * Levels the ground across every road. The heights in `data/ground.json` are a smooth hillside, so a street
 * that runs along a slope would lean to one side. Real streets are cut into the hill instead: they go up and
 * down along their way, level from curb to curb, and the blocks between them take up the difference.
 *
 * It's the smooth surface (cubic B-spline, as in src/geometry/hills.ts) on a finer grid that fits best, by
 * least squares, to all of this at once: no slope across a road, from sidewalk to sidewalk; few sudden bends
 * along it; the hillside as it was. Where a bigger road crosses a smaller one, the smaller gives way. C5's works
 * and the parking decks keep the ground they stand on, which is level already.
 */
import { decksOf } from '../src/geometry/parkingDecks';
import { distanceToRing, distanceToSegment, pointInRing } from '../src/geometry/polygon';
import type { MapData, Point, Ring, Road } from '../src/map/types';
import type { GroundFile } from './hills';

/** The finer grid's cell (m), and how far apart along a road it's leveled (m). */
const CELL = 10;
const STEP = 5;
/** How much each counts: level across, bending along a road, how steep the road was, the ground's own shape (under C5's works, under the decks), bending anywhere. */
const PULL = { across: 6, along: 150, climb: 4, shape: 0.012, works: 0.5, decks: 8, bend: 50 };
/** Where across the road (from the middle, 1: a meter past its edge). */
const ACROSS = [-1, -0.5, 0, 0.5, 1];

interface Spot { x: number; y: number; tx: number; ty: number; half: number; rank: number; w: number }

function spots(road: Road): Spot[] {
  const p = road.points;
  const at = [0];
  for (let i = 1; i < p.length; i++) at.push(at[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  const long = at[at.length - 1];
  if (long < 1) return [];
  const point = (d: number): Point => {
    const q = Math.min(long, Math.max(0, d));
    let i = 1;
    while (i < p.length - 1 && at[i] < q) i++;
    const t = (q - at[i - 1]) / (at[i] - at[i - 1] || 1);
    return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t];
  };
  const n = Math.max(1, Math.floor(long / STEP));
  const rank = road.cls === 'major' ? 3 : road.cls === 'minor' ? 2 : 1;
  return Array.from({ length: n + 1 }, (_, k) => {
    const d = (k * long) / n;
    const [[x, y], a, b] = [point(d), point(d - 3), point(d + 3)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { x, y, tx: (b[0] - a[0]) / l, ty: (b[1] - a[1]) / l, half: road.w / 2, rank, w: rank === 3 ? 1.6 : rank === 2 ? 1 : 0.6 };
  });
}

/** Smaller roads give way where a bigger one runs across. */
function giveWay(all: Spot[]) {
  const size = 40;
  const key = (i: number, j: number) => i * 4096 + j;
  for (const big of [3, 2]) {
    const near = new Map<number, Spot[]>();
    for (const s of all) if (s.rank === big) { const k = key(Math.floor(s.x / size), Math.floor(s.y / size)); near.set(k, [...(near.get(k) ?? []), s]); }
    for (const s of all) {
      if (s.rank >= big) continue;
      let [best, to] = [Infinity, null as Spot | null];
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of near.get(key(Math.floor(s.x / size) + i, Math.floor(s.y / size) + j)) ?? []) {
        const d = Math.hypot(o.x - s.x, o.y - s.y);
        if (d < best) [best, to] = [d, o];
      }
      if (to && Math.abs(s.tx * to.ty - s.ty * to.tx) > 0.35) s.w *= 0.05 + 0.95 * Math.min(1, Math.max(0, (best - to.half - 1) / 8));
    }
  }
}

const spline = (f: number) => { const e = 1 - f; return [[e ** 3 / 6, (4 - 6 * f * f + 3 * f ** 3) / 6, (1 + 3 * f + 3 * f * f - 3 * f ** 3) / 6, f ** 3 / 6], [(-e * e) / 2, (3 * f * f - 4 * f) / 2, (1 + 2 * f - 3 * f * f) / 2, (f * f) / 2], [e, 3 * f - 2, 1 - 3 * f, f]]; };

export function levelHills(ground: GroundFile, map: MapData): GroundFile {
  const [nx, ny] = [Math.floor(((ground.nx - 1) * ground.s) / CELL) + 1, Math.floor(((ground.ny - 1) * ground.s) / CELL) + 1];
  const n = nx * ny;
  const { x0, y0 } = ground;
  // The hillside as it was, at the finer grid's points (m).
  const base = new Float64Array(n);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const [u, v] = [(i * CELL) / ground.s, (j * CELL) / ground.s];
    const [a, b] = [Math.min(ground.nx - 3, Math.max(1, Math.floor(u))), Math.min(ground.ny - 3, Math.max(1, Math.floor(v)))];
    const [p, q] = [spline(u - a)[0], spline(v - b)[0]];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) base[j * nx + i] += (ground.h[b - 1 + r][a - 1 + c] * p[c] * q[r]) / 100;
  }

  /** Wishes about the ground itself, then about how it's moved. */
  const wishes = [0, 1].map(() => ({ at: [] as number[], share: [] as number[] }));
  /** One wish: these shares of the 16 heights round (x, y) come to 0. */
  const wish = ({ at, share: to }: (typeof wishes)[0], x: number, y: number, k: number, share: (p: number[][], q: number[][], c: number, r: number) => number) => {
    const [u, v] = [(x - x0) / CELL, (y - y0) / CELL];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    if (i < 1 || j < 1 || i > nx - 3 || j > ny - 3) return;
    const [p, q] = [spline(u - i), spline(v - j)];
    at.push((j - 1) * nx + i - 1);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) to.push(k * share(p, q, c, r));
  };
  const [lie, moves] = wishes;
  const all = map.roads.filter((r) => r.cls !== 'path').flatMap(spots);
  giveWay(all);
  for (const { x, y, tx, ty, half, w } of all) {
    for (const o of ACROSS) wish(lie, x - ty * o * (half + 1), y + tx * o * (half + 1), (PULL.across * w) / CELL, (p, q, c, r) => -ty * p[1][c] * q[0][r] + tx * p[0][c] * q[1][r]);
    wish(moves, x, y, (PULL.climb * w) / CELL, (p, q, c, r) => tx * p[1][c] * q[0][r] + ty * p[0][c] * q[1][r]);
    wish(lie, x, y, (PULL.along * w) / CELL ** 2, (p, q, c, r) => tx * tx * p[2][c] * q[0][r] + 2 * tx * ty * p[1][c] * q[1][r] + ty * ty * p[0][c] * q[2][r]);
  }
  const packed = wishes.map((l) => ({ at: Int32Array.from(l.at), share: Float64Array.from(l.share) }));

  // What keeps its ground.
  const decks: Ring[] = decksOf(map).map((d) => d.ring);
  const works = map.roads.filter((r) => r.part && r.part !== 'bridge');
  const own = new Float64Array(n);
  /** Which deck each point stands under, or -1: they come out level. */
  const under = new Int8Array(n).fill(-1);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p: Point = [x0 + i * CELL, y0 + j * CELL];
    const deck = decks.findIndex((d) => pointInRing(p, d) || distanceToRing(p, d) < 14);
    const c5 = deck < 0 && works.some((r) => r.points.some((b, k) => k > 0 && distanceToSegment(p, r.points[k - 1], b) < r.w / 2 + 4));
    under[j * nx + i] = deck;
    own[j * nx + i] = (deck >= 0 ? PULL.decks : c5 ? PULL.works : PULL.shape) ** 2;
  }

  // Solved for how far each height moves from the hillside, by conjugate gradients.
  const bend = (PULL.bend / CELL ** 2) ** 2;
  /** out += the wishes' matrix times z. */
  const times = (z: Float64Array, out: Float64Array) => {
    for (let k = 0; k < n; k++) out[k] = own[k] * z[k];
    for (const l of packed) lean(l, z, out);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (i > 0 && i < nx - 1) { const v = bend * (z[k - 1] - 2 * z[k] + z[k + 1]); out[k - 1] += v; out[k] -= 2 * v; out[k + 1] += v; }
      if (j > 0 && j < ny - 1) { const v = bend * (z[k - nx] - 2 * z[k] + z[k + nx]); out[k - nx] += v; out[k] -= 2 * v; out[k + nx] += v; }
      if (i > 0 && j > 0) { const v = 2 * bend * (z[k] - z[k - 1] - z[k - nx] + z[k - nx - 1]); out[k] += v; out[k - 1] -= v; out[k - nx] -= v; out[k - nx - 1] += v; }
    }
  };
  const lean = ({ at, share }: (typeof packed)[0], z: Float64Array, out: Float64Array) => {
    for (let m = 0; m < at.length; m++) {
      const s = m * 16;
      let v = 0;
      for (let r = 0; r < 4; r++) { const [o, q] = [at[m] + r * nx, s + r * 4]; v += share[q] * z[o] + share[q + 1] * z[o + 1] + share[q + 2] * z[o + 2] + share[q + 3] * z[o + 3]; }
      for (let r = 0; r < 4; r++) { const [o, q] = [at[m] + r * nx, s + r * 4]; out[o] += share[q] * v; out[o + 1] += share[q + 1] * v; out[o + 2] += share[q + 2] * v; out[o + 3] += share[q + 3] * v; }
    }
  };
  const size = new Float64Array(n);
  for (let k = 0; k < n; k++) size[k] = own[k] + bend * 20;
  for (const { at, share } of packed) for (let m = 0; m < at.length; m++) for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) size[at[m] + r * nx + c] += share[m * 16 + r * 4 + c] ** 2;
  const [moved, left, ask] = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  lean(packed[0], base, left);
  const floors = decks.map((_, d) => { const h = [...base].filter((__, k) => under[k] === d); return h.reduce((a, b) => a + b, 0) / (h.length || 1); });
  for (let k = 0; k < n; k++) left[k] = -left[k] + (under[k] >= 0 ? own[k] * (floors[under[k]] - base[k]) : 0);
  const dir = Float64Array.from(left, (v, k) => v / size[k]);
  let was = 0;
  for (let k = 0; k < n; k++) was += left[k] * dir[k];
  const first = was;
  for (let turn = 0; turn < 1500 && was > first * 1e-6; turn++) {
    times(dir, ask);
    let on = 0;
    for (let k = 0; k < n; k++) on += dir[k] * ask[k];
    const step = was / on;
    let now = 0;
    for (let k = 0; k < n; k++) { moved[k] += step * dir[k]; left[k] -= step * ask[k]; now += (left[k] * left[k]) / size[k]; }
    for (let k = 0; k < n; k++) dir[k] = left[k] / size[k] + (now / was) * dir[k];
    was = now;
  }
  const h = Array.from({ length: ny }, (_, j) => Array.from({ length: nx }, (__, i) => Math.round((base[j * nx + i] + moved[j * nx + i]) * 100)));
  return { x0, y0, s: CELL, nx, ny, h };
}

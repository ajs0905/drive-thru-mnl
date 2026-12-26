/**
 * The real ground under the city: how high each spot of the map lies (MapData.hills). All other
 * heights in the game (a road's `z`, the cut of C5, a deck, a car) are over the street, not over the
 * sea, so nothing that works with them has to know about hills: what's drawn is lifted by this
 * (geometry/meshBuilder.ts, scene/hillShader.ts), and a car is pulled down the slope it stands on
 * (`hillPull`, physics/car.ts).
 *
 * A smooth surface through a grid of heights (cubic B-spline), so slopes never change with a jolt.
 * Past the grid it eases back to level ground over `EASE` m, where the filler city stands.
 */
import type { HillGrid, Ring } from '../map/types';

/** How far past the grid the ground takes to come back to 0 (m). */
const EASE = 480;

/** The grid with its easing rim, in meters; `n` counts changes. */
export const HILLS = { on: false, n: 0, x0: 0, y0: 0, s: 1, nx: 0, ny: 0, h: new Float32Array(0) };
let from: HillGrid | undefined;
let strength = 1;

/** Takes the map's hills (none: flat). `k` makes them steeper or gentler. */
export function setHills(grid?: HillGrid, k = 1) {
  if (grid === from && k === strength) return;
  [from, strength] = [grid, k];
  HILLS.n++;
  HILLS.on = !!grid && k !== 0;
  if (!grid || !HILLS.on) return;
  const m = Math.ceil(EASE / grid.s) + 2;
  const at: number[] = [];
  for (let j = 0; j < grid.ny; j++) for (let i = 0, v = 0, step = 0; i < grid.nx; i++) {
    const d = grid.h[j * grid.nx + i];
    if (i) v += step += d;
    else v = d;
    at.push(v);
  }
  const [nx, ny] = [grid.nx + 2 * m, grid.ny + 2 * m];
  const h = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const [a, b] = [Math.min(grid.nx - 1, Math.max(0, i - m)), Math.min(grid.ny - 1, Math.max(0, j - m))];
    const t = Math.max(0, 1 - (Math.hypot(i - m - a, j - m - b) * grid.s) / EASE);
    h[j * nx + i] = (at[b * grid.nx + a] / 100) * k * t * t * (3 - 2 * t);
  }
  Object.assign(HILLS, { x0: grid.x0 - m * grid.s, y0: grid.y0 - m * grid.s, s: grid.s, nx, ny, h });
}

/** Height and slope (east, north) at a map point. The same object every time: read it before asking again. */
const spot = { h: 0, east: 0, north: 0 };
export function hill(x: number, y: number): Readonly<typeof spot> {
  spot.h = spot.east = spot.north = 0;
  if (!HILLS.on) return spot;
  const [u, v] = [(x - HILLS.x0) / HILLS.s, (y - HILLS.y0) / HILLS.s];
  const [i, j] = [Math.floor(u), Math.floor(v)];
  if (!(i > 0 && j > 0 && i < HILLS.nx - 2 && j < HILLS.ny - 2)) return spot;
  const [f, g] = [u - i, v - j];
  const [f2, g2, e, d] = [f * f, g * g, 1 - f, 1 - g];
  const [a0, a1, a2, a3] = [(e * e * e) / 6, (4 - 6 * f2 + 3 * f2 * f) / 6, (1 + 3 * f + 3 * f2 - 3 * f2 * f) / 6, (f2 * f) / 6];
  const [b0, b1, b2, b3] = [(-e * e) / 2, (3 * f2 - 4 * f) / 2, (1 + 2 * f - 3 * f2) / 2, f2 / 2];
  const across = [(d * d * d) / 6, (4 - 6 * g2 + 3 * g2 * g) / 6, (1 + 3 * g + 3 * g2 - 3 * g2 * g) / 6, (g2 * g) / 6];
  const slope = [(-d * d) / 2, (3 * g2 - 4 * g) / 2, (1 + 2 * g - 3 * g2) / 2, g2 / 2];
  const h = HILLS.h;
  for (let k = 0; k < 4; k++) {
    const o = (j - 1 + k) * HILLS.nx + i - 1;
    const row = h[o] * a0 + h[o + 1] * a1 + h[o + 2] * a2 + h[o + 3] * a3;
    spot.h += row * across[k];
    spot.north += row * slope[k];
    spot.east += (h[o] * b0 + h[o + 1] * b1 + h[o + 2] * b2 + h[o + 3] * b3) * across[k];
  }
  spot.east /= HILLS.s;
  spot.north /= HILLS.s;
  return spot;
}
/** Only the height: asked for so often while the city is built that it's written out. */
export function hillAt(x: number, y: number): number {
  if (!HILLS.on) return 0;
  const u = (x - HILLS.x0) / HILLS.s;
  const v = (y - HILLS.y0) / HILLS.s;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const nx = HILLS.nx;
  if (!(i > 0 && j > 0 && i < nx - 2 && j < HILLS.ny - 2)) return 0;
  const f = u - i;
  const g = v - j;
  const f2 = f * f;
  const g2 = g * g;
  const e = 1 - f;
  const d = 1 - g;
  const a0 = e * e * e;
  const a3 = f2 * f;
  const a1 = 4 - 6 * f2 + 3 * a3;
  const a2 = 6 - a0 - a1 - a3;
  const b0 = d * d * d;
  const b3 = g2 * g;
  const b1 = 4 - 6 * g2 + 3 * b3;
  const b2 = 6 - b0 - b1 - b3;
  const h = HILLS.h;
  const o = (j - 1) * nx + i - 1;
  const p = o + nx;
  const q = p + nx;
  const r = q + nx;
  return ((h[o] * a0 + h[o + 1] * a1 + h[o + 2] * a2 + h[o + 3] * a3) * b0 + (h[p] * a0 + h[p + 1] * a1 + h[p + 2] * a2 + h[p + 3] * a3) * b1 + (h[q] * a0 + h[q + 1] * a1 + h[q + 2] * a2 + h[q + 3] * a3) * b2 + (h[r] * a0 + h[r + 1] * a1 + h[r + 2] * a2 + h[r + 3] * a3) * b3) / 36;
}

/**
 * A building stands level: its floor, as a height over the sea, and how far its foot reaches down to the
 * ground on the low side. The floor lies nearer the high side, so shops aren't buried.
 */
export function levelFloor(ring: Ring): { y: number; drop: number } {
  if (!HILLS.on || !ring.length) return { y: 0, drop: 0 };
  let [lo, hi] = [Infinity, -Infinity];
  for (const p of ring) { const h = hillAt(p[0], p[1]); lo = Math.min(lo, h); hi = Math.max(hi, h); }
  const y = lo + (hi - lo) * 0.7;
  return { y, drop: y - lo };
}

/** How far each way a moving car feels the ground's bend (s): 0.05 s at 30 m/s is 1.5 m, about a wheelbase in all. */
const FEEL = 0.05;
/**
 * What the ground does to something moving at (vx, vy) there, in m/s^2: `down` the slope (east, north) while it
 * stands on it, and how much the ground drops away under it (`away`, over a crest) or comes up (less than 0, in a dip).
 */
export function hillPull(x: number, y: number, vx: number, vy: number): { east: number; north: number; away: number } {
  const at = hill(x, y);
  const [east, north] = [-9.81 * at.east, -9.81 * at.north];
  const v2 = vx * vx + vy * vy;
  if (!HILLS.on || v2 < 1) return { east, north, away: 0 };
  const a = hill(x + vx * FEEL, y + vy * FEEL);
  const one = a.east * vx + a.north * vy;
  const b = hill(x - vx * FEEL, y - vy * FEEL);
  return { east, north, away: -(one - b.east * vx - b.north * vy) / (2 * FEEL) };
}

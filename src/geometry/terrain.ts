/** The ground's height at a map point: 0 (street level) except where the map has `terrain` (pipeline/levels.ts). */
import type { Point, Terrain } from '../map/types';

export function groundAt(t: Terrain | undefined, [x, y]: Point): number {
  if (!t) return 0;
  const [u, v] = [(x - t.x0) / t.s, (y - t.y0) / t.s];
  if (u < 0 || v < 0 || u >= t.nx - 1 || v >= t.ny - 1) return 0;
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const [f, g] = [u - i, v - j];
  const k = j * t.nx + i;
  return (t.h[k] * (1 - f) + t.h[k + 1] * f) * (1 - g) + (t.h[k + t.nx] * (1 - f) + t.h[k + t.nx + 1] * f) * g;
}

/** The terrain's outer box on the map: outside it the ground is flat. */
export const terrainBox = (t: Terrain) => ({ minX: t.x0, minY: t.y0, maxX: t.x0 + (t.nx - 1) * t.s, maxY: t.y0 + (t.ny - 1) * t.s });

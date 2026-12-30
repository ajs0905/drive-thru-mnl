/**
 * How near C5's roads each spot of the city is, as a small picture: the city's asphalt is C5's worn
 * one right beside them and goes over into its own bit by bit from there (scene/roadMaterial.ts),
 * so there's no edge where the two touch, along a road or across it.
 */
import { DataTexture, LinearFilter, RedFormat, Vector4 } from 'three';
import { distanceToSegment } from '../geometry/polygon';
import type { MapData, Point } from '../map/types';

/** All C5's up to `full` m from its asphalt, all the city's from `none` on; the picture has a dot every `cell` m. */
export const NEAR = { full: 7, none: 60, cell: 6 };

export interface WorksNear { map: DataTexture; /** Where it lies: west, south, width, height (m). */ box: Vector4 }

/** 1 right beside C5's roads, 0 far away. */
export function nearness(d: number): number {
  const t = Math.max(0, Math.min(1, (NEAR.none - d) / (NEAR.none - NEAR.full)));
  return t * t * (3 - 2 * t);
}

export function worksNear(map: Pick<MapData, 'roads'>): WorksNear | null {
  // Only where they lie on the street, not down in the cut or up on a bridge.
  const pieces: { a: Point; b: Point; half: number }[] = [];
  for (const r of map.roads) if (r.part) for (let i = 1; i < r.points.length; i++) if (Math.min(Math.abs(r.z?.[i - 1] ?? 0), Math.abs(r.z?.[i] ?? 0)) < 0.6) pieces.push({ a: r.points[i - 1], b: r.points[i], half: r.w / 2 });
  if (!pieces.length) return null;
  const [xs, ys] = [pieces.flatMap((p) => [p.a[0], p.b[0]]), pieces.flatMap((p) => [p.a[1], p.b[1]])];
  const edge = NEAR.none + 20;
  const [x0, y0] = [Math.min(...xs) - edge, Math.min(...ys) - edge];
  const [nx, ny] = [Math.ceil((Math.max(...xs) + edge - x0) / NEAR.cell), Math.ceil((Math.max(...ys) + edge - y0) / NEAR.cell)];
  const far = new Float32Array(nx * ny).fill(NEAR.none);
  for (const { a, b, half } of pieces) {
    const out = NEAR.none + half;
    const from = (v: number, o: number) => Math.max(0, Math.floor((v - out - o) / NEAR.cell));
    const to = (v: number, o: number, n: number) => Math.min(n - 1, Math.ceil((v + out - o) / NEAR.cell));
    for (let j = from(Math.min(a[1], b[1]), y0); j <= to(Math.max(a[1], b[1]), y0, ny); j++) for (let i = from(Math.min(a[0], b[0]), x0); i <= to(Math.max(a[0], b[0]), x0, nx); i++) {
      const d = distanceToSegment([x0 + (i + 0.5) * NEAR.cell, y0 + (j + 0.5) * NEAR.cell], a, b) - half;
      if (d < far[j * nx + i]) far[j * nx + i] = d;
    }
  }
  const t = new DataTexture(Uint8Array.from(far, (d) => Math.round(nearness(d) * 255)), nx, ny, RedFormat);
  t.magFilter = t.minFilter = LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return { map: t, box: new Vector4(x0, y0, nx * NEAR.cell, ny * NEAR.cell) };
}

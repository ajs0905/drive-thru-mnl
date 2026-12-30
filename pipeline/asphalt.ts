/**
 * Where the drawn asphalt of the generated streets is, for the map check: on the ground it's
 * one outline (`map.streets`), not a band of a road's width along its line.
 */
import { distanceToRing, pointInRing, ringBounds } from '../src/geometry/polygon';
import { unpack } from '../src/map/streets';
import type { MapData, Point, Road } from '../src/map/types';

/** Made by the road generator: drawn from `map.streets`, not from its own line and width. */
export const made = (map: Pick<MapData, 'streets'>, r: Road) => !!map.streets && !r.scenery && !r.part && r.cls !== 'path';

/** How far (m) a point on the ground is in from the edge of the generated streets' asphalt; 0 off it. */
export function asphaltDepth(map: Pick<MapData, 'streets'>): (p: Point) => number {
  const cell = 40;
  const cells = new Map<string, Point[][][]>();
  for (const list of [map.streets?.main ?? [], map.streets?.side ?? []]) for (const packed of list) {
    const rings = packed.map((r) => unpack(r) as Point[]);
    const b = ringBounds(rings[0]);
    for (let x = Math.floor(b.minX / cell); x <= Math.floor(b.maxX / cell); x++) for (let y = Math.floor(b.minY / cell); y <= Math.floor(b.maxY / cell); y++) {
      const k = `${x},${y}`;
      cells.set(k, [...(cells.get(k) ?? []), rings]);
    }
  }
  return (p) => {
    let depth = 0;
    for (const rings of cells.get(`${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`) ?? []) {
      if (!pointInRing(p, rings[0]) || rings.slice(1).some((h) => pointInRing(p, h))) continue;
      depth = Math.max(depth, Math.min(...rings.map((r) => distanceToRing(p, r))));
    }
    return depth;
  };
}

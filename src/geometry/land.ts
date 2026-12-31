/** The raised land inside the playable area as solid ground: sidewalks, blocks, parks and paths, the curbs' slopes and the ramps. Pure. */
import earcut from 'earcut';
import type { MapData, Point } from '../map/types';
import { unpack } from '../map/streets';
import { Ramps } from './ramps';
import { offsetPolyline } from './road';
import { STREET_Y } from './streets';

/** How far the land lies over the asphalt (m). A curb's solid slope is longer than the drawn one, so a wheel rolls up it: from `out` m into the street to `over` m behind its edge. */
export const LAND = { rise: STREET_Y.walk - STREET_Y.road, out: 0.12, over: 0.25, low: 0.015 } as const;

type V = [number, number, number];

/** Every triangle faces up. */
export function addLand(tri: (a: V, b: V, c: V) => void, map: Partial<Pick<MapData, 'streets' | 'areas'>>) {
  const s = map.streets;
  if (!s?.ramps) return;
  const ramps = new Ramps(s.ramps);
  const top = STREET_Y.walk;
  const low = STREET_Y.road + LAND.low;
  const at = (p: Point, sloped: boolean): V => [p[0], sloped ? top + (low - top) * ramps.down(p) : top, -p[1]];
  const up = (a: V, b: V, c: V) => ((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]) > 0 ? tri(a, b, c) : tri(a, c, b));
  const shape = (rings: Point[][], sloped = false) => {
    const holes: number[] = [];
    let n = 0;
    rings.forEach((r, i) => { if (i) holes.push(n); n += r.length; });
    const all = rings.flat();
    const idx = earcut(all.flat(), holes.length ? holes : undefined, 2);
    for (let i = 0; i < idx.length; i += 3) up(at(all[idx[i]], sloped), at(all[idx[i + 1]], sloped), at(all[idx[i + 2]], sloped));
  };
  for (const list of [s.walk, s.ground, s.ways ?? [], s.green ?? []]) for (const q of list) shape(q.map(unpack));
  for (const q of s.slopes ?? []) shape(q.map(unpack), true);
  for (const a of map.areas ?? []) if (a.level && a.rings[0]?.length) shape(a.rings);

  // The curbs, asphalt on the left.
  for (const list of s.curb) {
    const p = ramps.split(unpack(list));
    if (p.length < 2) continue;
    const { left } = offsetPolyline(p, LAND.out);
    const { right } = offsetPolyline(p, LAND.over);
    if (left.length !== p.length || right.length !== p.length) continue;
    if (Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 0.02) {
      const [l, r] = [offsetPolyline([p[p.length - 2], p[0], p[1]], LAND.out).left, offsetPolyline([p[p.length - 2], p[0], p[1]], LAND.over).right];
      if (l.length === 3) left[0] = left[left.length - 1] = l[1];
      if (r.length === 3) right[0] = right[right.length - 1] = r[1];
    }
    const foot = (q: Point): V => [q[0], STREET_Y.road - 0.01, -q[1]];
    for (let i = 1; i < p.length; i++) {
      const [a, b, c, d] = [foot(left[i - 1]), foot(left[i]), at(right[i], true), at(right[i - 1], true)];
      up(a, b, c);
      up(a, c, d);
    }
  }
}

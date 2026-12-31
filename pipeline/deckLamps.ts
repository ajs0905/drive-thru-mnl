/**
 * Street lights up on the flyovers and their ramps, as C5's flyover has them (levels.ts): on the barrier's outer side,
 * one every so many meters, the arm over the lanes. Where two decks run side by side they stand on the sides away from
 * each other; none under another deck, nor right at another street light. A ramp needs its own: the light of the street
 * beside it doesn't reach up there.
 */
import { distanceToSegment, pointInRing } from '../src/geometry/polygon';
import { halfOf } from '../src/geometry/road';
import { SegmentGrid } from '../src/geometry/spatialGrid';
import type { Dressing, MapData, Point, Road } from '../src/map/types';

const LAMP = { every: 32, /** Out from the asphalt's edge (m). */ out: 0.62, /** From this height on (m). */ from: 0.6, /** Not this close to another one (m). */ near: 14, pole: 5, /** Over the asphalt, the top of a pole (m). */ tall: 10 };
const round4 = (v: number) => Math.round(v * 1e4) / 1e4;
const cm = (v: number) => Math.round(v * 100) / 100;

export function deckLamps(map: MapData): Dressing[] {
  const up = map.roads.filter((r) => r.z && !r.part && !r.scenery && r.cls !== 'path' && Math.max(...r.z) > LAMP.from);
  const grid = new SegmentGrid<{ r: Road; z: number }>(30);
  for (const r of map.roads) if (r.z && r.cls !== 'path') for (let i = 1; i < r.points.length; i++) grid.insert(r.points[i - 1], r.points[i], { r, z: Math.max(r.z[i - 1], r.z[i]) });
  const lights = (map.dressing ?? []).filter((d) => d.k === 'streetlight' || d.k === 'signal');
  const out: Dressing[] = [];
  // Pieces of one flyover count on from each other.
  const carry = new Map<string, number>();
  const end = (p: Point) => p.map((v) => v.toFixed(1)).join();
  for (const r of up) {
    const half = halfOf(r);
    let at = 0;
    let next = carry.get(end(r.points[0])) ?? LAMP.every / 2;
    for (let i = 1; i < r.points.length; i++) {
      const [a, b] = [r.points[i - 1], r.points[i]];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (; next <= at + len; next += LAMP.every) {
        const t = (next - at) / (len || 1);
        const z = r.z![i - 1] + (r.z![i] - r.z![i - 1]) * t;
        const rise = (r.z![i] - r.z![i - 1]) / (len || 1);
        if (z < LAMP.from) continue;
        const [ux, uy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
        const c: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        if (map.playable && !pointInRing(c, map.playable)) continue;
        const o = (typeof half === 'number' ? half : half(c)) + LAMP.out;
        const spots = [1, -1].map((side) => {
          const p: Point = [cm(c[0] + uy * o * side), cm(c[1] - ux * o * side)];
          let beside = Infinity;
          let over = false;
          for (const { a: q, b: w, item } of grid.query(p, p, 14)) {
            if (item.r === r) continue;
            const d = distanceToSegment(p, q, w) - item.r.w / 2;
            if (item.z > z + 2 && item.z < z + LAMP.tall + 2 && d < 2.5) over = true;
            if (Math.abs(item.z - z) < 2) beside = Math.min(beside, d);
          }
          return { side, p, beside, over };
        });
        // The right side, unless another deck runs there.
        const free = spots.filter((s) => !s.over && s.beside > 0.5).sort((x, y) => (Math.min(y.beside, 6) - Math.min(x.beside, 6)) || y.side - x.side)[0];
        if (!free) continue;
        const apart = (d: Dressing) => Math.hypot(d.p[0] - free.p[0], d.p[1] - free.p[1]);
        if (out.some((d) => apart(d) < LAMP.near) || lights.some((d) => apart(d) < LAMP.pole)) continue;
        out.push({ k: 'streetlight', p: free.p, rot: cm(Math.atan2(ux * free.side, -uy * free.side)), y: cm(z), far: cm(2 * o - LAMP.out + 0.3), ...(Math.abs(rise) > 0.004 && { tilt: [round4(ux * rise), round4(uy * rise)] as Point }) });
      }
      at += len;
    }
    carry.set(end(r.points[r.points.length - 1]), next - at);
  }
  return out;
}

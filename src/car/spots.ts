/** Places a link can start the car at, for testing (`?at=`). */
import type { MapData } from '../map/types';
import type { Spawn } from './spawn';

/** `c5`: on the service road by SM Aura, about 120 m before where it's dug up; or any place as `x,y,degrees,height`. */
export function spotFromLink(map: Pick<MapData, 'roads' | 'roadworks'>, name: string | null): Spawn | null {
  // Anywhere: x, y, heading (degrees), height.
  const at = name?.split(',').map(Number);
  if (at && at.length >= 3 && at.every(Number.isFinite)) return { p: [at[0], at[1]], heading: (at[2] * Math.PI) / 180, z: at[3] ?? 0 };
  const works = map.roadworks?.find((w) => w.kind === 'plastic');
  const road = name === 'c5' && works && map.roads.filter((r) => r.part === 'service').map((r) => ({ r, d: Math.min(...r.points.map((p) => Math.hypot(p[0] - works.p[0], p[1] - works.p[1]))) })).sort((a, b) => a.d - b.d)[0]?.r;
  if (!road || !works) return null;
  let near = 0;
  road.points.forEach((p, i) => { if (Math.hypot(p[0] - works.p[0], p[1] - works.p[1]) < Math.hypot(road.points[near][0] - works.p[0], road.points[near][1] - works.p[1])) near = i; });
  let i = near;
  for (let back = 0; i > 0 && back < 120; i--) back += Math.hypot(road.points[i][0] - road.points[i - 1][0], road.points[i][1] - road.points[i - 1][1]);
  const [a, b] = [road.points[i], road.points[i + 1]];
  return { p: a, heading: Math.atan2(b[1] - a[1], b[0] - a[0]), z: road.z?.[i] ?? 0 };
}

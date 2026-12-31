/** A footbridge's stairs that come down in a street: they get shorter, and so steeper, to land in front of it, or go when there's no room for that. */
import type { Point, Road } from '../../src/map/types';

export const STAIRS = {
  /** What's left between the last step and the asphalt (m). */
  clear: 0.6,
  /** The steepest they may get (height over length). */
  steep: 0.8,
  /** What's left of a walkway without them goes when it's shorter than this (m). */
  stub: 6,
} as const;

const cm = (v: number) => Math.round(v * 100) / 100;
const long = (p: Point[]) => p.reduce((s, q, i) => (i ? s + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);

/** The stairs with their foot in front of the street; null when there's no room; the same ones when nothing's in the way. */
export function landed(r: Road, inStreet: (p: Point) => boolean): Road | null {
  if (r.highway !== 'steps' || !r.z || r.scenery) return r;
  const n = r.points.length;
  const down = r.z[n - 1] <= r.z[0];
  const foot = down ? n - 1 : 0;
  if (r.z[foot] >= 0.5 || !inStreet(r.points[foot])) return r;
  const line = down ? r.points : [...r.points].reverse();
  const top = Math.max(...r.z);
  // From the top down: how far they can go before the street.
  const at: Point[] = [line[0]];
  let free = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let hit = false;
    for (let s = 0; s <= d && !hit; s += 0.1) hit = inStreet([a[0] + ((b[0] - a[0]) * s) / d, a[1] + ((b[1] - a[1]) * s) / d]) && ((free += s), true);
    if (hit) break;
    free += d;
    at.push(b);
  }
  const length = free - STAIRS.clear;
  if (length <= 0 || top / length > STAIRS.steep) return null;
  // Cut there, coming down evenly.
  const points: Point[] = [line[0]];
  let run = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (run + d >= length) { const t = (length - run) / d; points.push([cm(a[0] + (b[0] - a[0]) * t), cm(a[1] + (b[1] - a[1]) * t)]); break; }
    run += d;
    points.push(b);
  }
  const z = points.map((_, i) => cm(top * (1 - Math.min(1, long(points.slice(0, i + 1)) / length))));
  z[z.length - 1] = 0;
  return { ...r, points: down ? points : points.reverse(), z: down ? z : z.reverse() };
}

/** All stairs landed, and the short bits of walkway that hung on ones that went. */
export function landStairs(paths: Road[], inStreet: (p: Point) => boolean): { paths: Road[]; cut: number; gone: number } {
  let [cut, gone] = [0, 0];
  const lost = new Set<string>();
  const key = (p: Point) => `${p[0]},${p[1]}`;
  const kept = paths.flatMap((r) => {
    const l = landed(r, inStreet);
    if (l === r) return [r];
    if (l) { cut++; return [l]; }
    gone++;
    for (const p of [r.points[0], r.points[r.points.length - 1]]) lost.add(key(p));
    return [];
  });
  const uses = new Map<string, number>();
  for (const r of kept) for (const p of r.points) uses.set(key(p), (uses.get(key(p)) ?? 0) + 1);
  const loose = (p: Point) => lost.has(key(p)) && uses.get(key(p)) === 1;
  return { paths: kept.filter((r) => !(r.cls === 'path' && r.z && Math.max(...r.z) > 1 && long(r.points) < STAIRS.stub && (loose(r.points[0]) || loose(r.points[r.points.length - 1])))), cut, gone };
}

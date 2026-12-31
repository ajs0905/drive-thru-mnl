/**
 * Nothing solid is left standing in an open street's lanes: guard rails and walls whose mapped line
 * runs into a road (fitted wider than OSM's line) are cut open there, and concrete blocks across an
 * avenue's side ramps go. Where a flyover's piers stand along the middle of a two-way road, a low
 * raised island joins them, so they're something to drive beside, not something in the way.
 */
import { distanceToSegment } from '../src/geometry/polygon';
import { SegmentGrid } from '../src/geometry/spatialGrid';
import type { Barrier, Fixture, Pillar, Point, Road } from '../src/map/types';

const CLEAR = {
  /** A barrier may reach this far (m) into a road; the leftover pieces are at least `least` m long. */
  into: 0.35,
  least: 1.5,
  step: 0.5,
  /** How thick a deck is, with a hand of room under it (m). */
  deck: 1.4,
  /** Nor this near a deck's edge (m). */
  beside: 0.9,
  /** Piers this near the middle of a road (m), at most `apart` m from each other along it, stand on one island, `past` m longer at both ends. */
  middle: 1,
  apart: 45,
  past: 3,
  /** The island's height (m): its top is 16 cm over the road. */
  height: 0.36,
};

export interface ClearStats { cut: number; blocks: number; islands: number }

const open = (r: Road) => r.cls !== 'path' && !r.scenery;

export function clearRoads(roads: Road[], input: { barriers: Barrier[]; fixtures: Fixture[]; pillars: Pillar[] }): { barriers: Barrier[]; fixtures: Fixture[]; stats: ClearStats } {
  const stats: ClearStats = { cut: 0, blocks: 0, islands: 0 };
  const grid = new SegmentGrid<{ r: Road; z: [number, number] }>(30);
  for (const r of roads) if (open(r)) for (let i = 1; i < r.points.length; i++) grid.insert(r.points[i - 1], r.points[i], { r, z: [r.z?.[i - 1] ?? 0, r.z?.[i] ?? 0] });
  /** How far inside a road's edge a spot is (m; less than 0 outside), for something this tall: it may stand under a deck, but not reach up into it. */
  const deep = (p: Point, big: boolean, tall: number) => {
    let most = -Infinity;
    for (const { a, b, item: { r, z } } of grid.query(p, p, 12)) {
      if (big && r.cls === 'service') continue;
      const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1;
      const up = z[0] + (z[1] - z[0]) * Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l));
      if (up < -1 || tall < up - CLEAR.deck) continue;
      // Beside a deck too: its barrier stands there, and a car would climb the wall's top.
      most = Math.max(most, Math.max(r.w, ...(r.ws ?? [])) / 2 + (up > 0.5 ? CLEAR.beside : 0) - distanceToSegment(p, a, b));
    }
    return most;
  };

  const barriers = input.barriers.flatMap((b): Barrier[] => {
    // A lot's gate across its own driveway stays shut.
    if (b.scenery || b.id.endsWith('/gate')) return [b];
    const parts: Point[][] = [];
    let run: Point[] = [];
    let hit = false;
    const flush = () => { if (run.length > 1) parts.push(run); run = []; };
    for (let i = 1; i < b.points.length; i++) {
      const [p, q] = [b.points[i - 1], b.points[i]];
      const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / CLEAR.step));
      for (let k = i === 1 ? 0 : 1; k <= n; k++) {
        const at: Point = [Math.round((p[0] + ((q[0] - p[0]) * k) / n) * 100) / 100, Math.round((p[1] + ((q[1] - p[1]) * k) / n) * 100) / 100];
        if (deep(at, true, b.h) > CLEAR.into) { hit = true; flush(); } else run.push(at);
      }
    }
    if (!hit) return [b];
    flush();
    stats.cut++;
    const long = (l: Point[]) => l.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0);
    return parts.filter((l) => long(l) >= CLEAR.least).map((l, i) => ({ ...b, id: `${b.id}/${i}`, points: straight(l) }));
  });

  const fixtures = input.fixtures.filter((f) => {
    if (f.kind !== 'block') return true;
    const inside = deep(f.p, true, 0.9) > 0;
    if (inside) stats.blocks++;
    return !inside;
  });

  for (const r of roads) {
    if (!open(r) || r.oneway || r.part || r.z?.some((z) => Math.abs(z) > 0.5)) continue;
    const acc = [0];
    for (let i = 1; i < r.points.length; i++) acc.push(acc[i - 1] + Math.hypot(r.points[i][0] - r.points[i - 1][0], r.points[i][1] - r.points[i - 1][1]));
    const long = acc[acc.length - 1];
    const at: number[] = [];
    for (const { p, size } of input.pillars) for (let i = 1; i < r.points.length; i++) {
      const [a, b] = [r.points[i - 1], r.points[i]];
      if (size < 1 || distanceToSegment(p, a, b) > CLEAR.middle) continue;
      const l = acc[i] - acc[i - 1] || 1;
      at.push(acc[i - 1] + Math.max(0, Math.min(l, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l)));
      break;
    }
    if (at.length < 2) continue;
    at.sort((x, y) => x - y);
    const [lo, hi] = [Math.max(0, r.trim?.[0] ?? 0) + 5, long - Math.max(0, r.trim?.[1] ?? 0) - 5];
    let from = 0;
    for (let i = 1; i <= at.length; i++) {
      if (i < at.length && at[i] - at[i - 1] <= CLEAR.apart) continue;
      const [s, e] = [Math.max(lo, at[from] - CLEAR.past), Math.min(hi, at[i - 1] + CLEAR.past)];
      from = i;
      if (e - s < 6) continue;
      const point = (d: number): Point => { let k = 1; while (k < acc.length - 1 && acc[k] < d) k++; const t = (d - acc[k - 1]) / (acc[k] - acc[k - 1] || 1); const [a, b] = [r.points[k - 1], r.points[k]]; return [Math.round((a[0] + (b[0] - a[0]) * t) * 100) / 100, Math.round((a[1] + (b[1] - a[1]) * t) * 100) / 100]; };
      barriers.push({ id: `${r.id}/island${i}`, kind: 'island', h: CLEAR.height, points: [point(s), ...r.points.filter((_, k) => acc[k] > s + 0.5 && acc[k] < e - 0.5), point(e)] });
      stats.islands++;
    }
  }
  return { barriers, fixtures, stats };
}

/** Without the points in between on straight stretches. */
function straight(l: Point[]): Point[] {
  const out = [l[0]];
  for (let i = 1; i < l.length - 1; i++) {
    const [a, b, c] = [out[out.length - 1], l[i], l[i + 1]];
    if (Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / (Math.hypot(c[0] - a[0], c[1] - a[1]) || 1) > 0.02) out.push(b);
  }
  out.push(l[l.length - 1]);
  return out;
}

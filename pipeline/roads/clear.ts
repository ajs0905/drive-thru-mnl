/** The last word on the streets: nothing solid stands on the asphalt. What's just over the curb moves behind it, the rest goes. */
import type { MapData, Point } from '../../src/map/types';
import { dist, simplify, type P } from '../../src/geometry/line';
import { cutLines, Inside, type surface } from './surface';

/** Behind the curb by `back` m; from at most `reach` m inside. Cranes and gates belong over a road. */
const CLEAR = { back: 0.55, near: 0.25, reach: 3 };
const OVER = new Set(['gate', 'boom', 'crane']);
export interface Cleared { moved: Record<string, number>; gone: Record<string, number>; walls: number }

export function clearStreets(map: MapData, sf: ReturnType<typeof surface>): { map: MapData; stats: Cleared } {
  const stats: Cleared = { moved: {}, gone: {}, walls: 0 };
  const [on, road] = [new Inside(sf.all), new Inside(sf.main)];
  const cell = 6;
  const edges = new Map<string, [P, P][]>();
  for (const q of sf.all) q.forEach((a, i) => {
    const b = q[(i + 1) % q.length];
    const n = Math.max(1, Math.ceil(dist(a, b) / cell));
    const seen = new Set<string>();
    for (let k = 0; k <= n; k++) seen.add(`${Math.floor((a[0] + ((b[0] - a[0]) * k) / n) / cell)},${Math.floor((a[1] + ((b[1] - a[1]) * k) / n) / cell)}`);
    for (const k of seen) { const l = edges.get(k); if (l) l.push([a, b]); else edges.set(k, [[a, b]]); }
  });
  /** The nearest spot on the asphalt's edge. */
  const edge = (p: P): { p: P; d: number } | null => {
    let best: { p: P; d: number } | null = null;
    const [x, y] = p.map((v) => Math.floor(v / cell));
    for (let i = x - 1; i <= x + 1; i++) for (let j = y - 1; j <= y + 1; j++) for (const [a, b] of edges.get(`${i},${j}`) ?? []) {
      const l = dist(a, b) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l));
      const q: P = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const d = dist(p, q);
      if (!best || d < best.d) best = { p: q, d };
    }
    return best;
  };
  const add = (r: Record<string, number>, k: string) => { r[k] = (r[k] ?? 0) + 1; };
  const houses = new Inside(map.buildings.filter((b) => !b.scenery && (b.minH ?? 0) < 2.5).map((b) => b.rings[0]));
  const inside = (p: Point) => houses.has(p);
  /** A gate's or a boom's posts: they may stand beside a road, never on one. */
  const ends = (t: { p: Point; rot?: number; span?: number }): Point[] => (t.span ? [-1, 1].map((v): Point => [t.p[0] + (Math.cos(t.rot ?? 0) * v * t.span!) / 2, t.p[1] + (Math.sin(t.rot ?? 0) * v * t.span!) / 2]) : []);
  const settle = <T extends { p: Point }>(list: T[] | undefined, kind: (t: T) => string): T[] => (list ?? []).flatMap((t): T[] => {
    const k = kind(t);
    if (OVER.has(k)) { if (ends(t).some((p) => on.has(p) || inside(p)) || inside(t.p)) { add(stats.gone, k); return []; } return [t]; }
    const within = on.has(t.p);
    const e = edge(t.p);
    if (!within && (!e || e.d > CLEAR.near)) return [t];
    if (!e || (within && e.d > CLEAR.reach)) { add(stats.gone, k); return []; }
    // Straight out over the curb: away from the road.
    const way: P = e.d > 0.01 ? [(within ? e.p[0] - t.p[0] : t.p[0] - e.p[0]) / e.d, (within ? e.p[1] - t.p[1] : t.p[1] - e.p[1]) / e.d] : [0, 0];
    const p: Point = [Math.round((e.p[0] + way[0] * CLEAR.back) * 100) / 100, Math.round((e.p[1] + way[1] * CLEAR.back) * 100) / 100];
    if (on.has(p) || (!way[0] && !way[1])) { add(stats.gone, k); return []; }
    add(stats.moved, k);
    return [{ ...t, p }];
  });
  const barriers = (map.barriers ?? []).flatMap((b) => {
    if (b.id.endsWith('/gate') || b.kind === 'island' || !b.points.some((p, i) => road.has(p) || (i > 0 && road.has([(p[0] + b.points[i - 1][0]) / 2, (p[1] + b.points[i - 1][1]) / 2])))) return [b];
    stats.walls++;
    return cutLines([b.points], sf.main).map((l) => simplify(l, 0.02)).filter((l) => l.reduce((s, p, i) => (i ? s + dist(p, l[i - 1]) : 0), 0) > 1.5).map((l, i) => ({ ...b, id: i ? `${b.id}~${i}` : b.id, points: l.map(([x, y]): Point => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]) }));
  });
  return { map: { ...map, barriers, trees: settle(map.trees, () => 'tree'), fixtures: settle(map.fixtures, (f) => f.kind), dressing: settle(map.dressing, (d) => d.k) }, stats };
}

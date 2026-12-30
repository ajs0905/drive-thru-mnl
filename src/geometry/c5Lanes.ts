/**
 * C5's roads as whole lines, one per road from where it starts to where it ends, and everything
 * painted on them. The asphalt has no lines of its own (scene/civilMaterials.ts), so where two
 * roads meet the paint stops or goes on by the same rules as in the rest of the city.
 */
import type { MapData, Point, Road } from '../map/types';
import { MERGE } from './merges';
import { SegmentGrid } from './spatialGrid';

type P3 = [number, number, number];
const smooth = (t: number) => { const q = Math.max(0, Math.min(1, t)); return q * q * (3 - 2 * q); };
const key = (p: Point) => `${p[0]},${p[1]}`;
const lanesOf = (r: Road) => r.lanes ?? Math.max(1, Math.round((r.w - 1.5) / 3.6));

/** Roads that run side by side into a wider one with room for both: over how many meters they move apart. */
const ASIDE = 80;

/**
 * Where two roads of C5 end in one street as wide as both, the map draws both into its middle, one over the other.
 * Here each runs into its own share of it. Only for what's drawn and solid: routes keep the map's lines.
 */
export function sideBySide(roads: Road[]): { roads: Road[]; pairs: [Road, Road][] } {
  const moved = new Map<Road, Road>();
  const pairs: [Road, Road][] = [];
  const into = new Map<string, Road[]>();
  for (const r of roads) if (r.part && r.oneway) { const k = key(r.points[r.points.length - 1]); into.set(k, [...(into.get(k) ?? []), r]); }
  for (const one of roads) {
    if (one.cls === 'path' || !one.oneway || one.points.length < 2) continue;
    const two = into.get(key(one.points[0]));
    if (!two || two.length !== 2 || two.includes(one) || Math.abs(two[0].w + two[1].w - one.w) > 1.2) continue;
    // The one on the left comes from the left.
    const p = one.points[0];
    const way = heading(one.points);
    const [q, l]: [Point, number] = [[p[0] + Math.cos(way), p[1] + Math.sin(way)], 1];
    const n: Point = [-(q[1] - p[1]) / l, (q[0] - p[0]) / l];
    const side = (r: Road) => { const e = r.points[Math.max(0, r.points.length - 4)]; return (e[0] - p[0]) * n[0] + (e[1] - p[1]) * n[1]; };
    const [a, b] = side(two[0]) > side(two[1]) ? two : [two[1], two[0]];
    const over = (r: Road, by: number): Road => {
      const pts = r.points;
      const left = [0];
      for (let i = pts.length - 1; i > 0; i--) left.push(left[left.length - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      left.reverse();
      // One curve from its own line to its share of the street, the way the street goes there.
      let i0 = left.findIndex((d) => d <= ASIDE);
      if (i0 < 1) i0 = 1;
      const [f, g, end] = [pts[i0 - 1], pts[i0], pts[pts.length - 1]];
      const m = Math.hypot(g[0] - f[0], g[1] - f[1]) || 1;
      const to: Point = [end[0] + n[0] * by, end[1] + n[1] * by];
      const long = Math.hypot(to[0] - g[0], to[1] - g[1]);
      const at = (t: number): Point => { const [h0, h1, h2, h3] = [2 * t ** 3 - 3 * t * t + 1, t ** 3 - 2 * t * t + t, 3 * t * t - 2 * t ** 3, t ** 3 - t * t]; return [0, 1].map((e) => h0 * g[e] + h1 * ((g[e] - f[e]) / m) * long + h2 * to[e] + h3 * ((q[e] - p[e]) / l) * long) as Point; };
      return { ...r, points: pts.map((e, i) => (i <= i0 ? e : at(1 - left[i] / left[i0]))) };
    };
    const [x, y] = [over(a, (one.w - a.w) / 2), over(b, -(one.w - b.w) / 2)];
    moved.set(a, x);
    moved.set(b, y);
    pairs.push([x, y]);
  }
  return { roads: moved.size ? roads.map((r) => moved.get(r) ?? r) : roads, pairs };
}

/** The way a road goes from its start (or, coming the other way, from its end), over its first 20 m: a street's very first piece may only lead to the joint. */
function heading(points: Point[], fromEnd = false): number {
  const p = fromEnd ? [...points].reverse() : points;
  let [i, l] = [1, Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1])];
  while (i < p.length - 1 && l < 20) { i++; l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); }
  // A kink right at the joint isn't the street's way.
  const way = (k: number) => Math.atan2(p[k + 1][1] - p[k][1], p[k + 1][0] - p[k][0]);
  const kink = p.length > 2 && Math.abs(Math.sin(way(1) - way(0))) > 0.12;
  return kink ? way(1) : Math.atan2(p[i][1] - p[0][1], p[i][0] - p[0][0]);
}

/** Over how many meters a road of C5 bends to the way the street it runs on as goes. */
const BEND = 32;
/** Where a road of C5 runs on as a street just as wide that goes a little another way, C5's last meters bend to it: no corner in the asphalt, its lines or its walls. */
export function bendEnds(roads: Road[]): Road[] {
  const city = roads.filter((r) => !r.part && r.oneway && r.cls !== 'path' && r.points.length > 1);
  return roads.map((r) => {
    if (!r.part || !r.oneway || r.points.length < 3) return r;
    let [points, z] = [r.points, r.z];
    for (const end of [0, 1] as const) {
      const n = points.length;
      const [tip, before] = end ? [points[n - 1], points[n - 2]] : [points[0], points[1]];
      // Up on a flyover the two already turn into each other (pipeline/smoothDecks.ts).
      if ((z?.[end ? n - 1 : 0] ?? 0) > 0.5) continue;
      const h = Math.atan2(tip[1] - before[1], tip[0] - before[0]);
      const turn = (o: Road) => { const p = end ? o.points[0] : o.points[o.points.length - 1]; if (p[0] !== tip[0] || p[1] !== tip[1]) return null; const t = heading(o.points, !end); return Math.atan2(Math.sin(t - h), Math.cos(t - h)); };
      const on = city.find((o) => { const t = turn(o); return t !== null && Math.abs(o.w - r.w) < 0.6 && Math.abs(t) > 0.03 && Math.abs(t) < 0.6; });
      if (!on) continue;
      const way = h + turn(on)!;
      // From the tip back: where the bend starts, and every few meters of it.
      const back = end ? [...points].reverse() : points;
      const zs = z && (end ? [...z].reverse() : z);
      const at = [0];
      for (let i = 1; i < n; i++) at.push(at[i - 1] + Math.hypot(back[i][0] - back[i - 1][0], back[i][1] - back[i - 1][1]));
      const run = Math.min(BEND, at[n - 1] * 0.45);
      const along = (d: number) => { let i = 1; while (i < n - 1 && at[i] < d) i++; const t = (d - at[i - 1]) / (at[i] - at[i - 1] || 1); return { p: [0, 1].map((e) => back[i - 1][e] + (back[i][e] - back[i - 1][e]) * t) as Point, z: zs ? zs[i - 1] + (zs[i] - zs[i - 1]) * t : 0 }; };
      const [a, b] = [along(run).p, along(run + 1).p];
      const long = Math.hypot(a[0] - tip[0], a[1] - tip[1]);
      const steps = Math.max(4, Math.round(run / 4));
      const curve = Array.from({ length: steps }, (_, i): { p: Point; z: number } => {
        const t = i / steps;
        const [h0, h1, h2, h3] = [2 * t ** 3 - 3 * t * t + 1, t ** 3 - 2 * t * t + t, 3 * t * t - 2 * t ** 3, t ** 3 - t * t];
        const [m0, m1]: Point[] = [[-Math.cos(way) * long, -Math.sin(way) * long], [(b[0] - a[0]) * long, (b[1] - a[1]) * long]];
        return { p: [0, 1].map((e) => h0 * tip[e] + h1 * m0[e] + h2 * a[e] + h3 * m1[e]) as Point, z: along(t * run).z };
      });
      curve[0].p = tip;
      const list = [...curve, { ...along(run), p: a }, ...back.map((p, i) => ({ p, z: zs?.[i] ?? 0, d: at[i] })).filter((e) => e.d > run + 0.5)];
      if (end) list.reverse();
      points = list.map((e) => e.p);
      if (z) z = list.map((e) => e.z);
    }
    return points === r.points ? r : { ...r, points, ...(z && { z }) };
  });
}

const drawn = new WeakMap<object, ReturnType<typeof sideBySide>>();
/** The map's roads the way C5's are drawn, worked out once. */
export function drawnRoads(map: Pick<MapData, 'roads'>): ReturnType<typeof sideBySide> {
  let d = drawn.get(map.roads);
  if (!d) drawn.set(map.roads, (d = sideBySide(bendEnds(map.roads))));
  return d;
}

/** The way a road goes at its start, or at its end. */
const way = (r: Road, end: boolean) => { const [p, q] = end ? r.points.slice(-2) : r.points; return Math.atan2(q[1] - p[1], q[0] - p[0]); };

/** A road of C5 from start to end, over all the pieces the map cuts it into. */
export interface Lane {
  roads: Road[];
  path: P3[];
  /** Along it (m), how wide it is and how many lanes there. */
  at: number[];
  w: number[];
  /** Room beside its lanes on each side, up on a flyover (m). */
  room: number[];
  lanes: number[];
  /** Where each piece starts along it, and the whole length. */
  from: number[];
  /** The next point beyond its start and its end, on the street it comes from and goes on as: both are cut the same way across there. */
  beyond: [Point | null, Point | null];
}

/** How far along a road gets wider or narrower where its pieces don't match (m). */
const TAPER = 30;

/** Room beside the lanes up on a flyover, as the city's have it (pipeline/roads/network.ts `SHOULDER`): on each side (m), from how high to how high it grows in. */
const SHOULDER = { wide: 0.6, from: 0.9, full: 2 };

/** `city`: the streets they run on from and to. A road that starts out of a narrower one gets wider bit by bit. */
export function laneChains(parts: Road[], city: Road[] = []): Lane[] {
  const turn = (a: Road, b: Road) => { const [p, q] = [a.points.slice(-2), b.points.slice(0, 2)]; const [h, k] = [p, q].map(([s, e]) => Math.atan2(e[1] - s[1], e[0] - s[0])); return Math.abs(Math.atan2(Math.sin(h - k), Math.cos(h - k))); };
  const next = new Map<Road, Road>();
  const taken = new Set<Road>();
  for (const r of parts) {
    const on = parts.filter((o) => o !== r && o.part === r.part && !taken.has(o) && key(o.points[0]) === key(r.points[r.points.length - 1]) && turn(r, o) < (MERGE.angle * Math.PI) / 180).sort((a, b) => Math.abs(a.w - r.w) - Math.abs(b.w - r.w))[0];
    if (on) { next.set(r, on); taken.add(on); }
  }
  return parts.filter((r) => !taken.has(r)).map((first) => {
    const roads = [first];
    for (let r = first; next.has(r) && !roads.includes(next.get(r)!); ) roads.push((r = next.get(r)!));
    const path: P3[] = [];
    const at: number[] = [];
    const from: number[] = [];
    for (const r of roads) r.points.forEach((p, i) => {
      if (i === 0) from.push(at.length ? at[at.length - 1] : 0);
      if (i === 0 && path.length) return;
      const b = path[path.length - 1];
      at.push(b ? at[at.length - 1] + Math.hypot(p[0] - b[0], p[1] - b[1]) : 0);
      path.push([p[0], p[1], r.z?.[i] ?? 0]);
    });
    const long = at[at.length - 1];
    from.push(long);
    // The street it comes out of, and the one it goes on as.
    const straight = (o: Road, e: 0 | 1) => { const r = e ? roads[roads.length - 1] : roads[0]; const [p, q] = e ? [r.points[r.points.length - 1], o.points[0]] : [r.points[0], o.points[o.points.length - 1]]; return key(p) === key(q) && Math.abs(Math.atan2(Math.sin(way(o, !e) - way(r, !!e)), Math.cos(way(o, !e) - way(r, !!e)))) < 0.7; };
    const alone = (e: 0 | 1) => { const l = city.filter((o) => o.oneway && !o.part && o.cls !== 'path' && o.points.length > 1 && straight(o, e)); return l.length === 1 && !parts.some((o) => !roads.includes(o) && [o.points[0], o.points[o.points.length - 1]].some((p) => key(p) === key(l[0].points[e ? 0 : l[0].points.length - 1]))) ? l[0] : undefined; };
    const [before, after] = [alone(0), alone(1)];
    const next1 = (e: 0 | 1): Point | null => { const r = e ? roads[roads.length - 1] : roads[0]; const o = city.find((q) => !q.part && q.oneway && q.cls !== 'path' && q.points.length > 1 && Math.abs(q.w - r.w) < 0.6 && straight(q, e)); return o ? o.points[e ? 1 : o.points.length - 2] : null; };
    // Its width: each piece's own, and where the next one differs the wider one gives way over a stretch.
    const width = (s: number) => {
      let i = 0;
      while (i < roads.length - 1 && from[i + 1] <= s) i++;
      let w = roads[i].w;
      for (const [k, d] of [[i - 1, s - from[i]], [i + 1, from[i + 1] - s]] as const) if (roads[k] && roads[k].w < roads[i].w - 0.05) w = Math.min(w, roads[k].w + (roads[i].w - roads[k].w) * smooth(d / Math.min(TAPER, (from[i + 1] - from[i]) * 0.8)));
      for (const [o, d] of [[before, s], [after, long - s]] as const) if (o && o.w < w - 0.4) w = Math.min(w, o.w + (w - o.w) * smooth(d / Math.min(TAPER, long * 0.4)));
      return w;
    };
    const height = (s: number) => { let i = 1; while (i < at.length - 1 && at[i] < s) i++; const t = (s - at[i - 1]) / (at[i] - at[i - 1] || 1); return path[i - 1][2] + (path[i][2] - path[i - 1][2]) * t; };
    const room = (s: number) => (roads[0].part === 'flyover' ? SHOULDER.wide * smooth((height(s) - SHOULDER.from) / (SHOULDER.full - SHOULDER.from)) : 0);
    // Points where the width changes.
    const cuts = [...(before && before.w < roads[0].w - 0.4 ? [0, 1, 2, 3, 4, 5, 6].map((k) => (k * TAPER) / 6) : []), ...(after && after.w < roads[roads.length - 1].w - 0.4 ? [0, 1, 2, 3, 4, 5, 6].map((k) => long - (k * TAPER) / 6) : []), ...roads.flatMap((_, i) => (i && Math.abs(roads[i].w - roads[i - 1].w) > 0.05 ? Array.from({ length: 13 }, (_v, k) => from[i] + (k - 6) * (TAPER / 6)) : []))].filter((s) => s > 0.5 && s < long - 0.5);
    for (const s of cuts) { if (at.some((e) => Math.abs(e - s) < 0.4)) continue; let i = 1; while (at[i] < s) i++; const t = (s - at[i - 1]) / (at[i] - at[i - 1]); path.splice(i, 0, [0, 1, 2].map((e) => path[i - 1][e] + (path[i][e] - path[i - 1][e]) * t) as P3); at.splice(i, 0, s); }
    const lanes = at.map((s) => { let i = 0; while (i < roads.length - 1 && from[i + 1] <= s) i++; return lanesOf(roads[i]); });
    return { roads, path, at, w: at.map(width), room: at.map(room), lanes, from, beyond: [next1(0), next1(1)] };
  });
}

/** A point `s` along and `o` to the right, its height, and the road's half width there. */
export function onLane(c: Lane, s: number, o = 0): { p: P3; half: number; room: number; lanes: number } {
  let i = 1;
  while (i < c.at.length - 1 && c.at[i] < s) i++;
  const t = Math.max(0, Math.min(1, (s - c.at[i - 1]) / (c.at[i] - c.at[i - 1] || 1)));
  const right = (k: number): Point => { const [a, b] = [k ? c.path[k - 1] : c.beyond[0] ?? c.path[0], k < c.path.length - 1 ? c.path[k + 1] : c.beyond[1] ?? c.path[k]]; if (k === 0 || k === c.path.length - 1) { const p = c.path[k]; const [u, v] = [Math.hypot(p[0] - a[0], p[1] - a[1]) || 1, Math.hypot(b[0] - p[0], b[1] - p[1]) || 1]; const d = [(p[0] - a[0]) / u + (b[0] - p[0]) / v, (p[1] - a[1]) / u + (b[1] - p[1]) / v]; const l = Math.hypot(d[0], d[1]) || 1; return [d[1] / l, -d[0] / l]; } const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; };
  const [n, m] = [right(i - 1), right(i)];
  const [a, b] = [c.path[i - 1], c.path[i]];
  const w = c.w[i - 1] + (c.w[i] - c.w[i - 1]) * t;
  return { p: [a[0] + (b[0] - a[0]) * t + (n[0] + (m[0] - n[0]) * t) * o, a[1] + (b[1] - a[1]) * t + (n[1] + (m[1] - n[1]) * t) * o, a[2] + (b[2] - a[2]) * t], half: w / 2, room: c.room[i - 1] + (c.room[i] - c.room[i - 1]) * t, lanes: Math.abs(c.w[i] - c.w[i - 1]) > 0.05 ? 0 : c.lanes[i - 1] };
}

/** To the right of it at each point of its line, 1 m long. */
export const rightOf = (c: Lane): Point[] => c.at.map((s, i) => { const [p, q] = [c.path[i], onLane(c, s, 1).p]; return [q[0] - p[0], q[1] - p[1]]; });

/** Which roads lie under a point: not past the end of a road that stops there. */
export class Asphalt {
  private grid = new SegmentGrid<{ r: Road; z0: number; z1: number; open: [boolean, boolean] }>(30);
  constructor(roads: Road[]) {
    const ends = new Map<string, number>();
    for (const r of roads) for (const p of [r.points[0], r.points[r.points.length - 1]]) ends.set(key(p), (ends.get(key(p)) ?? 0) + 1);
    // A road that runs on under another number has no end there.
    const on = (r: Road, first: boolean) => { const p = first ? r.points[0] : r.points[r.points.length - 1]; const q = first ? r.points[1] : r.points[r.points.length - 2]; const h = Math.atan2(q[1] - p[1], q[0] - p[0]); return (ends.get(key(p)) ?? 0) > 1 && roads.some((o) => o !== r && ([0, 1] as const).some((e) => { const [a, b] = e ? [o.points[o.points.length - 1], o.points[o.points.length - 2]] : [o.points[0], o.points[1]]; return key(a) === key(p) && Math.cos(Math.atan2(b[1] - a[1], b[0] - a[0]) - h) < -0.75; })); };
    for (const r of roads) for (let i = 1; i < r.points.length; i++) this.grid.insert(r.points[i - 1], r.points[i], { r, z0: r.z?.[i - 1] ?? 0, z1: r.z?.[i] ?? 0, open: [i === 1 && !on(r, true), i === r.points.length - 1 && !on(r, false)] });
  }
  /** Is `p` on one of these roads at about height `z`, at least `inset` m inside its edges (outside them if below 0)? */
  under(p: Point, z: number, inset: number, not: (r: Road) => boolean, tall = 0.6): boolean {
    return this.grid.query(p, p, 16).some(({ a, b, item: { r, z0, z1, open } }) => {
      if (not(r)) return false;
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const l2 = dx * dx + dy * dy || 1;
      const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
      if ((t < 0 && open[0]) || (t > 1 && open[1])) return false;
      const k = Math.max(0, Math.min(1, t));
      return Math.abs(z0 + (z1 - z0) * k - z) < tall && Math.hypot(a[0] + dx * k - p[0], a[1] + dy * k - p[1]) <= r.w / 2 - inset;
    });
  }
}

export interface C5Paint {
  /** Lines without gaps and single dashes: their middle, how wide, and whether yellow. */
  lines: { p: P3[]; w: number; yellow: boolean }[];
  /** Arrows: the middle of each and the way it points. */
  arrows: { p: P3; way: Point }[];
}

/** Roads with the other way's traffic across a median on their left: yellow there. Ramps, flyovers and side lanes have white on both sides, as out there. */
export const MEDIAN = new Set(['sb', 'nb', 'bridge', 'service']);
/** From a road's edge to its edge line, and to its outer lane (m). */
const EDGE = 0.62;
const SHY = 0.75;
/** How many of a line's points, `STEP` m apart, are left out where it comes to a crossing. */
const [CLEAR, STEP] = [7, 0.5];
/** Dashes: one every `per` m, `on` m long. */
const DASH = { per: 8, on: 3 };

/** `skip`: ends of a road where a crossing's asphalt takes over (m, by piece); `taken`: lines that are painted already, where roads split and join; `round`: those of them that follow an island's curb round its corners; `joined`: does a road split off from another one of C5's at its start, or join one at its end; `onward`: how an edge line goes on along the city's curb to the city's own line, from its end and the way it runs there; `city`: is this spot asphalt of the city's own streets? */
export function c5Paint(chains: Lane[], asphalt: Asphalt, pairs: [Road, Road][], trims: (c: Lane) => [number, number], taken: P3[][], round: P3[][] = [], joined: (c: Lane) => [boolean, boolean] = () => [false, false], onward: (p: P3, way: Point, side: 1 | -1) => P3[] | null = () => null, city: (p: P3) => boolean = () => false): C5Paint {
  const out: C5Paint = { lines: [], arrows: [] };
  const grid = new SegmentGrid<number>(20);
  for (const l of taken) for (let i = 1; i < l.length; i++) grid.insert([l[i - 1][0], l[i - 1][1]], [l[i][0], l[i][1]], (l[i][2] + l[i - 1][2]) / 2);
  const near = (p: P3) => grid.query([p[0], p[1]], [p[0], p[1]], 0.6).some(({ a, b, item }) => { const [dx, dy] = [b[0] - a[0], b[1] - a[1]]; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.abs(item - p[2]) < 1 && Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]) < 0.55; });
  // Where an island's curb turns away from a road its line goes along: the road's own stops there instead of running on straight.
  const turned = (p: P3, out: P3) => { const l = Math.hypot(out[0] - p[0], out[1] - p[1]) || 1; for (let d = 0.6; d < 5; d += 0.4) { const q: Point = [p[0] + ((out[0] - p[0]) / l) * d, p[1] + ((out[1] - p[1]) / l) * d]; if (round.some((r) => r.some((e, i) => { const f = r[i - 1]; if (!f || Math.abs(e[2] - p[2]) > 1 || Math.abs(e[0] - q[0]) > 9 || Math.abs(e[1] - q[1]) > 9) return false; const [dx, dy] = [e[0] - f[0], e[1] - f[1]]; const t = Math.max(0, Math.min(1, ((q[0] - f[0]) * dx + (q[1] - f[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(f[0] + dx * t - q[0], f[1] + dy * t - q[1]) < 0.3; }))) return true; } return false; };
  for (const c of chains) {
    const own = (r: Road) => c.roads.includes(r);
    const [s0, s1] = trims(c);
    const [born, dies] = joined(c);
    /** Another road that runs along with this one for a while, before or after they part: no crossing. */
    const along = (p: P3, s: number, r: Road) => { const h = onLane(c, Math.min(c.at[c.at.length - 1], s + 0.5)).p; const g = onLane(c, Math.max(0, s - 0.5)).p; const way1 = Math.atan2(h[1] - g[1], h[0] - g[0]); let [d, w] = [Infinity, 0]; for (let i = 1; i < r.points.length; i++) { const [a, b] = [r.points[i - 1], r.points[i]]; const e = Math.hypot((a[0] + b[0]) / 2 - p[0], (a[1] + b[1]) / 2 - p[1]); if (e < d) [d, w] = [e, Math.atan2(b[1] - a[1], b[0] - a[0])]; } return Math.cos(w - way1) > 0.85; };
    const pair = pairs.find((q) => q.some(own));
    const other = pair && (own(pair[0]) ? pair[1] : pair[0]);
    const long = c.at[c.at.length - 1];
    // No scraps: a line between two openings is at least this long.
    const flush = (run: P3[], yellow: boolean) => { if (run.length > 1 && Math.hypot(run[run.length - 1][0] - run[0][0], run[run.length - 1][1] - run[0][1]) > 6) out.lines.push({ p: run, w: 0.14, yellow }); };
    // Small two-way streets: a dashed middle, no lines along the edges.
    for (const side of c.roads[0].part === 'lower' ? [] : ([-1, 1] as const)) {
      let run: P3[] = [];
      /** Where a crossing takes over its line stops short of it, before the curb turns the corner. */
      let skip = s0 > 0.5 && !born ? CLEAR : 0;
      /** Up to where another line goes on, so no gap stays between the two. */
      const link = (p: P3): P3[] => { let [d, q] = [1.7, null as P3 | null]; for (const l of taken) for (const e of [l[0], l[l.length - 1]]) if (e && Math.abs(e[2] - p[2]) < 1) { const g = Math.hypot(e[0] - p[0], e[1] - p[1]); if (g < d) [d, q] = [g, [e[0], e[1], p[2]]]; } return q ? [q] : []; };
      let open = false;
      /** Where it stopped because a road that runs along with this one reaches out a little farther for a few meters. */
      let held: P3 | null = null;
      const yellow = side < 0 && MEDIAN.has(c.roads[0].part!);
      const n = Math.max(2, Math.ceil((s1 - s0) / STEP));
      for (let i = 0; i <= n; i++) {
        const s = s0 + ((s1 - s0) * i) / n;
        const { half } = onLane(c, s);
        const { p } = onLane(c, s, side * (half - EDGE));
        const q = onLane(c, s, side * (half + 0.5)).p;
        // Beside the road it runs on with: a lane line between the two, and no edges.
        const shared = !!other && asphalt.under([q[0], q[1]], q[2], 0, (r) => r !== other);
        const stop = shared || near(p) || turned(p, q);
        // Out in a crossing there's asphalt on both its sides and nothing to follow.
        const bare = !stop && city(onLane(c, s, side * (half + 1.3)).p) && city(onLane(c, s, side * (half + 0.7)).p);
        const under = !stop && (bare || asphalt.under([p[0], p[1]], p[2], 0.25, own));
        const cross = under && !bare && asphalt.under([p[0], p[1]], p[2], 0.25, (r) => own(r) || along(p, s, r));
        if (stop || under) { if (run.length) held = under && !cross && !bare ? run[run.length - 1] : null; else if (stop || cross || bare) held = null; flush(cross ? run.slice(0, -CLEAR) : run.length ? [...run, ...link(run[run.length - 1])] : run, yellow); run = []; skip = cross ? CLEAR : 0; open = !cross; } else if (skip > 0) skip--; else { if (!run.length && held && Math.hypot(held[0] - p[0], held[1] - p[1]) < 30) run.push(held); else if (!run.length && open) run.push(...link(p)); held = null; run.push(p); open = false; }
      }
      const end = long - s1 > 0.5 && !dies;
      // To a crossing of the city's: round its corner or island to the line there, or short of it.
      const more = (at: 0 | 1): P3[] | null => { const s = at ? s1 : s0; const [a, b] = [onLane(c, s, side * (onLane(c, s).half - EDGE)).p, onLane(c, s + (at ? -1 : 1), side * (onLane(c, s).half - EDGE)).p]; return onward(a, [a[0] - b[0], a[1] - b[1]], (at ? side : -side) as 1 | -1); };
      const tail = end ? more(1) : null;
      flush(end ? (tail ? [...run, ...tail] : run.slice(0, -CLEAR)) : run, yellow);
      const head = s0 > 0.5 && !born ? more(0) : null;
      if (head) { const first = onLane(c, s0 + CLEAR * STEP, side * (onLane(c, s0).half - EDGE)).p; out.lines.push({ p: [first, ...head], w: 0.14, yellow }); }
    }
    const dash = (at: (s: number) => P3, a: number, on = DASH.on) => {
      const p = [0, 0.5, 1].map((t) => at(a + on * t));
      if (p.some((q) => near(q) || asphalt.under([q[0], q[1]], q[2], 0.25, (r) => own(r) || r === other))) return;
      out.lines.push({ p, w: 0.14, yellow: false });
    };
    for (let s = s0 + 2.5; s + DASH.on < s1 - 1; s += DASH.per) {
      const [a, b] = [onLane(c, s), onLane(c, s + DASH.on)];
      const lanes = a.lanes && b.lanes ? Math.min(a.lanes, b.lanes) : 0;
      for (let k = 1; k < lanes; k++) dash((e) => { const { half } = onLane(c, e); return onLane(c, e, -half + SHY + ((2 * half - 2 * SHY) * k) / lanes).p; }, s);
      if (other && own(pair![0]) && s > long - ASIDE) {
        const { half } = onLane(c, s);
        const q = onLane(c, s, half + 0.5).p;
        if (asphalt.under([q[0], q[1]], q[2], 0, (r) => r !== other)) dash((e) => onLane(c, e, half).p, s);
      }
    }
    // An arrow in the middle of the right lanes now and then, on the wide roads.
    for (let s = s0 + 45; s < s1 - 30; s += 90) {
      const { half, lanes } = onLane(c, s);
      if (lanes < 3) continue;
      for (const k of lanes > 3 ? [2, 3, 4] : [1]) {
        const o = -half + SHY + ((2 * half - 2 * SHY) * (k + 0.5)) / lanes;
        const [p, q] = [onLane(c, s, o).p, onLane(c, s + 1, o).p];
        if ([-6, 0, 6].some((d) => { const e = onLane(c, s + d, o).p; return near(e) || asphalt.under([e[0], e[1]], e[2], -1, own); })) continue;
        out.arrows.push({ p, way: [q[0] - p[0], q[1] - p[1]] });
      }
    }
  }
  return out;
}

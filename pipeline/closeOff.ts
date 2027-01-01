/**
 * Closes the open ground of the city to cars, so the streets stay the game: everything a car could leave the street onto that
 * isn't a park, a car park or a picked shortcut gets an edge right behind the sidewalk.
 *
 * - **City:** each block has one of two edges all the way round, so the two never meet: a row of bollards where it's mostly fronts,
 *   a steel railing between stone piers where it's mostly open ground. Blocks near each other lean the same way. A big lot with
 *   next to nothing on it gets the construction hoarding, until a building stands there.
 * - **Residential** (small houses all round): a plastered lot wall with steel gates in it.
 * - **Shortcuts:** picked blocks between towers (`CLOSE.cut.open`) keep a way through from one street to another: gaps in the
 *   same edge, a stone pier on each side.
 *
 * Runs last, on the finished map. What's taken (asphalt, sidewalks, parks, C5's cut) and what stands there (buildings, walls,
 * lamps, trees, pillars, stairs) is cut out of the land first and the edge is the outline of what's left, so nothing can run
 * through anything: where the outline follows something solid that is the edge, and no fence is put there. `clashes` checks
 * the result piece by piece, `leaks` looks for ground a car still gets onto.
 */
import { dressingCorners } from '../src/geometry/dressing';
import { distanceToSegment, pointInRing, ringArea, ringBounds } from '../src/geometry/polygon';
import { postsAlong } from '../src/geometry/barrier';
import { SegmentGrid } from '../src/geometry/spatialGrid';
import { STREET_Y } from '../src/geometry/streets';
import { CONCRETE_SIZE, edgeRoadblocks, footprint, roadblockCorners } from '../src/geometry/roadblocks';
import { unpack } from '../src/map/streets';
import type { Barrier, BarrierKind, Fixture, MapData, Point, Ring } from '../src/map/types';
import { area, both, cutLines, grow, group2, Inside, minus, simple, stroke, union, type Rings } from './roads/surface';

export const CLOSE = {
  /** The edge stands this far behind the sidewalk or the asphalt (m). */
  back: 0.5,
  /** Half the width of a gap no car fits through (m). */
  car: 0.85,
  /** Nothing is put this close to something solid (m): that's the edge there. */
  touch: 0.3,
  /** A front no farther behind the sidewalk than this is the edge itself (m). */
  strip: 4.2,
  /** Too small to bother (m2), and too thin (half its width, m) when it's no way in between buildings. */
  nook: 60, thin: 2.7,
  /** Runs shorter than this are left out (m), no car gets past what's beside them. */
  short: 1.1,
  /** Bollards, middle to middle. */
  bollards: 1.4,
  /** A building this near behind the edge makes it a front (m). */
  front: 9,
  /** One look per side of a block. A side ends where the edge turns by this much (radians) within `over` m; shorter ones than `least` go with what's beside them. */
  side: { turn: 0.6, over: 4, least: 10 },
  /** From a pier to the first bollard (m). */
  join: 0.9,
  /** Stone piers along a railing: at its ends and corners, and at most this far apart between them (m); how wide they are, and how far from the end of a run the last one stands. */
  pier: { every: 18, wide: 0.42, cap: 0.52, in: 0.12 },
  /** How much a block's neighbors (their edges within `near` m) count in what it gets, and how much of its edge houses have to have for lot walls to stay in it. */
  block: { near: 45, lean: 0.6, homes: 0.25 },
  /** Residential: buildings around are mostly smaller than this (m2). */
  house: 400,
  gate: { wide: 3.2, every: 17 },
  /** A lot with less than this share of its outline along buildings, and at least this big (m2), is empty. */
  empty: { share: 0.14, area: 3500 },
  /** How far a park's driveway may lie from the street it leads to (m). */
  drive: 16,
  /** How far a wall that stops short may run on (m). */
  tail: 9,
  /** Shortcuts: the gap's width, how wide the way through is at least (half, m), and about where the blocks are that keep one (`only`: with openings just there, not on every side). */
  cut: { gap: 8, way: 1.6, open: [{ at: [387, -161], only: [[558, -200], [377.2, -135.3]] }, { at: [-72, -291] }] as { at: Point; only?: Point[] }[] },
  /** Where a line of bollards turns off at its end within `end` m, it goes straight on to the next line (at most `join` m) or straight to the building. */
  tidy: { end: 7, join: 14, turn: 0.35 },
} as const;

export const CLOSE_HEIGHT = { railing: 1.25, hoarding: 2.4, lotwall: 2, steelgate: 2 } as const;

type Look = 'bollard' | 'railing' | 'hoarding' | 'lotwall';
export interface Closed { map: MapData; stats: { closed: number; pieces: number; meters: Record<string, number>; tidied: { joined: number; ends: number }; bollards: number; piers: number; blocks: { bollard: number; railing: number }; gates: number; tails: Point[]; cuts: { at: Point; area: number; gaps: number }[]; empty: { at: Point; area: number }[] } }

const ccw = (r: Ring): Ring => (area([r]) > 0 ? r : [...r].reverse());
const r2 = (v: number) => Math.round(v * 100) / 100;
const long = (l: Point[]) => l.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - l[i][0], p[1] - l[i][1]), 0);
/** Points every `step` m along a line, its corners kept. */
const dense = (l: Point[], step: number): Point[] => l.flatMap((p, i) => { const q = l[i + 1]; if (!q) return [p]; const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / step)); return Array.from({ length: n }, (_, k): Point => [p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]); });
const part = (l: Point[], from: number, to: number): Point[] => {
  const out: Point[] = []; let d = 0;
  for (let i = 1; i < l.length; i++) {
    const [a, b] = [l[i - 1], l[i]]; const e = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const at = (s: number): Point => { const t = e ? (s - d) / e : 0; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
    if (d + e >= from && !out.length) out.push(at(Math.max(from, d)));
    if (out.length) { if (d + e >= to) { out.push(at(to)); break; } out.push(b); }
    d += e;
  }
  return out.filter((p, i) => !i || Math.hypot(p[0] - out[i - 1][0], p[1] - out[i - 1][1]) > 0.01);
};

/** Something solid on the ground: is a point within `d` of it? */
class Solid {
  private grid = new SegmentGrid<Ring | null>(20);
  add(ring: Ring) { const b = ringBounds(ring); this.grid.insert([b.minX, b.minY], [b.maxX, b.maxY], ring); }
  line(points: Point[]) { for (let i = 1; i < points.length; i++) this.grid.insert(points[i - 1], points[i], null); }
  near(p: Point, d: number): boolean {
    return this.grid.query(p, p, d).some((e) => e.item ? pointInRing(p, e.item) || e.item.some((q, i) => distanceToSegment(p, q, e.item![(i + 1) % e.item!.length]) < d) : distanceToSegment(p, e.a, e.b) < d);
  }
}

/** Everything the edge has to go round, from the finished map. */
export function ground(map: MapData) {
  const s = map.streets!;
  const flat = (l: number[][][] = []): Rings => l.flatMap((q) => q.map((r) => unpack(r) as Point[]));
  const play = [ccw(map.playable!)];
  const asphalt = union(union(flat(s.main), flat(s.side)), union(flat(s.mend), stroke(map.roads.filter((r) => r.part).map((r) => r.points), 1).length ? map.roads.filter((r) => r.part).flatMap((r) => stroke([r.points], r.w)) : []));
  const walk = union(flat(s.walk), flat(s.slopes));
  const green = group2(union(flat(s.green)));
  // Medians and islands stay as they are; a whole block of grass is land like any other.
  // So does what lies in C5's loops.
  const byWorks = new Inside(grow(map.roads.filter((r) => r.part).flatMap((r) => stroke([r.points], r.w)), 6));
  const isles = green.filter((q) => area(q) < 5000 || q[0].some((p) => byWorks.has(p))).flat();
  const parks = union(map.areas.filter((a) => a.kind === 'park' || a.kind === 'parking').flatMap((a) => a.rings.map((r, i) => (i ? [...ccw(r)].reverse() : ccw(r)))), flat(s.ways).length ? parkWays(map) : []);
  const cut = map.terrain?.outline?.length ? [ccw(map.terrain.outline)] : [];
  const built = map.buildings.filter((b) => (b.minH ?? 0) < 2.5 && b.rings[0]?.length > 2);
  const solid = new Solid();
  for (const b of built) solid.add(b.rings[0]);
  const things: Rings = [];
  const box = (p: Point, half: number, rot = 0): Ring => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]): Point => [p[0] + (Math.cos(rot) * u - Math.sin(rot) * v) * half, p[1] + (Math.sin(rot) * u + Math.cos(rot) * v) * half]);
  // The edge goes round what's big; at a tree or a lamp in its way it only stops and goes on, a bump round each would look odd.
  const thing = (r: Ring) => { solid.add(r); const b = ringBounds(r); if (Math.max(b.maxX - b.minX, b.maxY - b.minY) > 1.1) things.push(ccw(r)); };
  for (const b of map.barriers ?? []) if (b.points.length > 1) { solid.line(b.points); things.push(...stroke([b.points], 0.1)); }
  for (const t of map.trees ?? []) thing(box(t.p, 0.25));
  for (const p of map.pillars ?? []) thing(box(p.p, p.size / 2, p.rot));
  for (const d of map.dressing ?? []) if ((d.y ?? 0) < 2) thing(dressingCorners(d.k, d.p, d.rot) as Ring);
  for (const f of map.fixtures ?? []) if (f.kind !== 'boom') { const u: Point = [Math.cos(f.rot), Math.sin(f.rot)]; for (const m of f.kind === 'gate' ? [-1, 1] : [0]) thing(box([f.p[0] + u[0] * m * ((f.span ?? 0) / 2 + 0.25), f.p[1] + u[1] * m * ((f.span ?? 0) / 2 + 0.25)], f.kind === 'block' ? 0.75 : f.kind === 'gate' ? 0.25 : 0.12)); }
  for (const p of map.playable ? edgeRoadblocks(map) : []) if ((p.y ?? 0) < 1 && p.kind === 'concrete') thing(roadblockCorners(p.p, p.rot, CONCRETE_SIZE[0], CONCRETE_SIZE[1]));
  // A ramp too low to go under.
  for (const r of map.roads) if (r.z && r.cls !== 'path' && !r.part) for (let i = 1; i < r.points.length; i++) if (Math.max(r.z[i - 1], r.z[i]) > 0.25 && Math.min(r.z[i - 1], r.z[i]) < 2.6) for (const q of stroke([[r.points[i - 1], r.points[i]]], (r.ws ? Math.max(r.ws[i - 1], r.ws[i]) : r.w) + 0.5)) thing(q);
  // Stairs up to a footbridge.
  for (const r of map.roads) if (r.highway === 'steps' && r.z && r.points.length > 1 && Math.min(...r.z) < 2.6) for (let i = 1; i < r.points.length; i++) if (Math.min(r.z[i - 1], r.z[i]) < 2.6) for (const q of stroke([[r.points[i - 1], r.points[i]]], r.w)) thing(q);
  return { play, asphalt, walk, isles, parks, cut, built, solid, things };
}
const parkWays = (map: MapData) => map.roads.filter((r) => r.id.startsWith('park/')).flatMap((r) => stroke([r.points], r.w));

/** The map without the walls that run along a hoarding a step away, and with none through the fence round the city. */
function single(map: MapData): MapData {
  const fences = stroke((map.barriers ?? []).filter((b) => b.kind === 'hoarding' && !b.scenery).map((b) => b.points), 1.6);
  const edge = map.playable!;
  const rim = stroke([[...edge, edge[0]]], 0.7);
  // Nor a lamp, a bin or a sign where the fence and the roadblocks round the city stand.
  const row = new Solid();
  for (const p of edgeRoadblocks(map)) row.add(roadblockCorners(p.p, p.rot, ...footprint(p.kind)));
  const line = new Solid(); line.line([...edge, edge[0]]);
  const signal = (k: string) => k === 'signal' || k === 'signalpole';
  const dressing = map.dressing?.filter((d) => signal(d.k) || (d.y ?? 0) > 1 || (d.y ?? 0) < -1 || ![d.p, ...dressingCorners(d.k, d.p, d.rot)].some((q) => row.near(q, 0.08) || (d.k !== 'streetlight' && line.near(q, 0.2))));
  return { ...map, dressing, barriers: map.barriers?.flatMap((b) => {
    if (b.scenery || b.kind === 'island' || b.kind === 'rail' || b.points.length < 2) return [b];
    const left = cutLines([b.points], b.kind === 'wall' && fences.length ? [...fences, ...rim] : rim).filter((l) => long(l) > 4 || long(l) > long(b.points) - 0.05);
    if (left.length === 1 && Math.abs(long(left[0]) - long(b.points)) < 0.05) return [b];
    return left.map((points, i) => ({ ...b, id: i ? `${b.id}~c${i}` : b.id, points: points.map(([x, y]): Point => [r2(x), r2(y)]) }));
  }) };
}

export function closeOff(given: MapData): Closed {
  const map = single(given);
  const g = ground(map);
  const streets = union(g.asphalt, g.walk);
  // A green deep in a block that no street reaches is closed off with the block.
  const byStreet = new Inside(grow(streets, 2.5));
  const parks = group2(grow(grow(g.parks, 1.8), -1.8)).filter((q) => dense([...q[0], q[0][0]], 1).some((p) => byStreet.has(p))).flat();
  // The ways for a car through a park, up to the street.
  const onStreets = new Inside(grow(streets, 0.05));
  const drives = map.roads.filter((r) => r.id.startsWith('park/') && r.points.length > 1).flatMap((r) => {
    const n = r.points.length;
    const on = [[r.points[0], r.points[1]], [r.points[n - 1], r.points[n - 2]]].flatMap(([e, q]) => {
      const h = Math.hypot(e[0] - q[0], e[1] - q[1]) || 1; const u: Point = [(e[0] - q[0]) / h, (e[1] - q[1]) / h];
      for (let d = 0; d < CLOSE.drive; d += 0.5) {
        const p: Point = [e[0] + u[0] * d, e[1] + u[1] * d];
        if (onStreets.has(p)) return d < 1 ? [] : stroke([[[e[0] - u[0], e[1] - u[1]], [p[0] + u[0], p[1] + u[1]]]], r.w + 1);
        if (g.solid.near(p, r.w / 2)) return [];
      }
      return [];
    });
    return [...stroke([r.points], r.w), ...on];
  });
  const taken = union(union(union(grow(streets, CLOSE.back), grow(parks, 0.36)), drives.length ? grow(drives, 0.5) : []), union(union(g.isles), grow(g.cut, 0.3)));
  const free = minus(minus(grow(g.play, -0.5), taken), union(union(g.built.map((b) => ccw(b.rings[0]))), grow(g.things, 0.22)));
  // Only what a car fits into: a gap between two houses that's too narrow needs nothing.
  const fits = (a: Rings, d: number) => grow(grow(a, -d), d);
  const wide = fits(free, CLOSE.car);
  // The strip between the sidewalk and a front close behind it stays open: that front is the edge.
  const beside = new Inside(grow(streets, CLOSE.back + 0.3));
  const strips = group2(both(minus(wide, grow(fits(wide, CLOSE.strip / 2), 0.05)), grow(streets, CLOSE.strip + CLOSE.back)))
    .filter((q) => area(q) > 1 && dense([...q[0], q[0][0]], 0.5).filter((p) => beside.has(p)).length * 0.5 > 5).flat();
  const lots = group2(fits(minus(wide, grow(strips, 0.05)), CLOSE.car)).filter((q) => area(q) > 9);

  // Who the neighbours are: how big the middle one of the seven nearest buildings is.
  const near = new SegmentGrid<{ ring: Ring; foot: number }>(60);
  for (const b of g.built) { const e = ringBounds(b.rings[0]); near.insert([e.minX, e.minY], [e.maxX, e.maxY], { ring: b.rings[0], foot: ringArea(b.rings[0]) }); }
  const around = (p: Point): number => {
    const l = [30, 60, 120, 240].map((d) => near.query(p, p, d)).find((q) => q.length >= 14) ?? near.query(p, p, 320);
    const f = l.map(({ item }) => ({ foot: item.foot, d: Math.min(...item.ring.map((q, i) => distanceToSegment(p, q, item.ring[(i + 1) % item.ring.length]))) })).sort((a, b) => a.d - b.d).slice(0, 7).map((e) => e.foot).sort((a, b) => a - b);
    return f[f.length >> 1] ?? 1e9;
  };
  const fronts = new Solid();
  g.built.forEach((b) => fronts.add(b.rings[0]));
  const road = new SegmentGrid<number>(20);
  for (const q of g.asphalt) q.forEach((p, i) => road.insert(p, q[(i + 1) % q.length], 0));
  const toRoad = (p: Point, d: number) => road.query(p, p, d).some((e) => distanceToSegment(p, e.a, e.b) < d);
  const paths = new SegmentGrid<number>(20);
  for (const r of map.roads) if (r.cls === 'path' && r.highway !== 'steps' && !r.scenery) r.points.forEach((p, i) => { if (i && Math.max(r.z?.[i] ?? 0, r.z?.[i - 1] ?? 0) < 0.5) paths.insert(r.points[i - 1], p, r.w); });
  const onPath = (p: Point) => paths.query(p, p, 4).some((e) => distanceToSegment(p, e.a, e.b) < e.item / 2 + 0.2);
  const edgeOf = g.play[0];
  const byEdge = new SegmentGrid<number>(40);
  edgeOf.forEach((p, i) => byEdge.insert(p, edgeOf[(i + 1) % edgeOf.length], 0));
  const atEdge = (p: Point) => byEdge.query(p, p, 0.75).some((e) => distanceToSegment(p, e.a, e.b) < 0.75);
  // Right beside a wall that's there already a second one would only double it.
  const fenced = new Solid();
  for (const b of map.barriers ?? []) if (b.kind !== 'rail' && b.kind !== 'island') fenced.line(b.points);
  const cutSide = new Solid();
  for (const q of g.cut) cutSide.line([...q, q[0]]);

  /** The open runs of a lot's outline: where nothing solid stands already. */
  const runsOf = (lot: Rings): Point[][] => lot.flatMap((ring) => {
    const l = dense([...ring, ring[0]], 0.4).slice(0, -1);
    const shut = l.map((p) => g.solid.near(p, CLOSE.touch) || fenced.near(p, 1) || atEdge(p) || cutSide.near(p, 0.8));
    const start = shut.indexOf(true);
    if (start < 0) return [[...l, l[0]]];
    const out: Point[][] = []; let now: Point[] = [];
    for (let k = 1; k <= l.length; k++) { const i = (start + k) % l.length; if (!shut[i]) now.push(l[i]); else { if (now.length > 1) out.push(now); now = []; } }
    return out;
  }).filter((q) => long(q) > CLOSE.short);

  // What a car gets onto from a street or a park; behind a wall that's there already nothing has to be done.
  const [onStreet, inPark] = [new SegmentGrid<number>(20), new SegmentGrid<number>(20)];
  for (const q of [...streets, ...strips]) q.forEach((p, i) => onStreet.insert(p, q[(i + 1) % q.length], 0));
  for (const q of parks) q.forEach((p, i) => inPark.insert(p, q[(i + 1) % q.length], 0));
  const open = (p: Point) => [onStreet, inPark].some((l) => l.query(p, p, 1).some((e) => distanceToSegment(p, e.a, e.b) < CLOSE.back + 0.25));

  const street = (p: Point) => onStreet.query(p, p, 1).some((e) => distanceToSegment(p, e.a, e.b) < CLOSE.back + 0.25);

  const all = lots.map((lot) => {
    const runs = runsOf(lot);
    const ring = lot[0]; const total = lot.reduce((s, q) => s + long([...q, q[0]]), 0);
    const b = ringBounds(ring); const mid: Point = [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
    // Deep inside it, for where it is.
    let at = mid; for (const d of [30, 20, 12, 6, 3, 1.5]) { const c = grow(lot, -d); if (c.length) { const w = c.sort((p, q) => area([q]) - area([p]))[0]; at = [w.reduce((s, p) => s + p[0], 0) / w.length, w.reduce((s, p) => s + p[1], 0) / w.length]; break; } }
    const walls = lot.reduce((s, q) => s + dense([...q, q[0]], 2).filter((p) => fronts.near(p, 0.7)).length * 2, 0);
    return { lot, runs, size: area(lot), at, share: walls / total, foot: around(at) };
  }).filter((l) => l.runs.some((r) => r.some(open))
    // Nooks, the strip along a wall that's there already, and islands between carriageways aren't worth an edge.
    && l.size > CLOSE.nook && (l.share > 0.03 || l.runs.some((r) => r.some(street)))
    && (l.share > 0.2 || grow(l.lot, -CLOSE.thin).length > 0) && (l.share > 0.03 || l.size > 2500 && grow(l.lot, -9).length > 0));

  const city = (l: (typeof all)[number]) => l.foot >= CLOSE.house;
  const empty = (l: (typeof all)[number]) => city(l) && l.share < CLOSE.empty.share && l.size > CLOSE.empty.area;

  /** How far along a run the footpaths of the block come out at it, going on up to 10 m past their end. */
  const pathsOut = (run: Point[]): number[] => {
    const out: number[] = []; let d = 0;
    for (let i = 1; i < run.length; i++) {
      const [a, b] = [run[i - 1], run[i]]; const h = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (const r of map.roads) {
        if (r.cls !== 'path' || r.w < 2 || r.points.length < 2) continue;
        for (let k = 1; k < r.points.length; k++) {
          let [p, q] = [r.points[k - 1], r.points[k]]; const w = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; const u = [(q[0] - p[0]) / w, (q[1] - p[1]) / w];
          if (Math.hypot(p[0] - a[0], p[1] - a[1]) > w + 20) continue;
          if (k === 1) p = [p[0] - u[0] * 10, p[1] - u[1] * 10];
          if (k === r.points.length - 1) q = [q[0] + u[0] * 10, q[1] + u[1] * 10];
          const side = (x: Point, y1: Point, z: Point) => (y1[0] - x[0]) * (z[1] - x[1]) - (y1[1] - x[1]) * (z[0] - x[0]);
          const [s0, s1] = [side(p, q, a), side(p, q, b)];
          if (s0 * s1 <= 0 && s0 !== s1 && side(a, b, p) * side(a, b, q) < 0) out.push(d + (h * s0) / (s0 - s1));
        }
      }
      d += h;
    }
    return out;
  };

  // The shortcuts: a way through from one street to another between towers, spread over the city.
  const gapsOf = (l: (typeof all)[number], only?: Point[]): Point[] => {
    if (only) return only.flatMap((o) => { const q = l.runs.flatMap((r) => dense(r, 0.25)).sort((a, b) => Math.hypot(a[0] - o[0], a[1] - o[1]) - Math.hypot(b[0] - o[0], b[1] - o[1]))[0]; return q && Math.hypot(q[0] - o[0], q[1] - o[1]) < 6 ? [q] : []; });
    const inner = group2(grow(l.lot, -CLOSE.cut.way)).sort((a, b) => area(b) - area(a))[0];
    if (!inner) return [];
    const has = new Inside(inner); const out: { p: Point; way: number }[] = [];
    for (const r of l.runs) {
      if (long(r) < CLOSE.cut.gap + 3) continue;
      const step = 2;
      let best: { p: Point; way: number; deep: number } | null = null; const onPaths: { p: Point; way: number }[] = [];
      // Where a footpath of the block comes out, the opening lies in the middle of it.
      const outs = pathsOut(r);
      const places = [...outs, ...Array.from({ length: Math.max(0, Math.ceil((long(r) - CLOSE.cut.gap - 2) / step)) }, (_, i) => CLOSE.cut.gap / 2 + 1 + i * step)];
      for (const s of places) {
        if (s < CLOSE.cut.gap / 2 + 1 || s > long(r) - CLOSE.cut.gap / 2 - 1) continue;
        const [p, q] = part(r, s, s + 0.5); if (!q || !toRoad(p, 12)) continue;
        const h = Math.hypot(q[0] - p[0], q[1] - p[1]); const n: Point = [-(q[1] - p[1]) / h, (q[0] - p[0]) / h];
        let deep = 0; for (let d = 2; d < 26; d += 2) { if (has.has([p[0] + n[0] * d, p[1] + n[1] * d])) deep = d; else break; }
        const straight = part(r, s - CLOSE.cut.gap / 2, s + CLOSE.cut.gap / 2);
        if (outs.includes(s)) deep += 60;
        else if (straight.length > 40 || onPath(p)) deep -= 3;
        // Nothing in the way, from the street to well inside, and nothing where the edge ends beside it.
        const lane = (w: number) => Array.from({ length: 18 }, (_, i) => i - 7).every((d) => [-w, 0, w].every((u) => !g.solid.near([p[0] + n[0] * d - n[1] * u, p[1] + n[1] * d + n[0] * u], w * 0.75)));
        const ends = part(r, s - CLOSE.cut.gap / 2 - 3, s + CLOSE.cut.gap / 2 + 3).length > 1 && [-1, 1].every((u) => dense(part(r, s + (u * CLOSE.cut.gap) / 2 - 2, s + (u * CLOSE.cut.gap) / 2 + 2), 0.4).every((q1) => !g.solid.near(q1, 0.6)));
        if (!lane(1.4)) deep -= 40; else if (!lane(2.6)) deep -= 4;
        if (!ends) deep -= 5;
        if (outs.includes(s) && deep >= 63) onPaths.push({ p, way: Math.atan2(n[1], n[0]) });
        if (deep >= 3 && (!best || deep > best.deep)) best = { p, way: Math.atan2(n[1], n[0]), deep };
      }
      for (const b of onPaths.length ? onPaths : best ? [best] : []) if (out.every((o) => Math.cos(o.way - b.way) < 0.4 || Math.hypot(o.p[0] - b.p[0], o.p[1] - b.p[1]) > 90)) out.push(b);
    }
    return out.map((o) => o.p);
  };
  let gates = 0; const tails: Point[] = [];
  const barriers: Barrier[] = []; const fixtures: Fixture[] = [];
  const y = STREET_Y.walk;
  const put = (kind: BarrierKind, points: Point[], h: number) => {
    const l = simple(points, 0.12).map(([x, w]): Point => [r2(x), r2(w)]);
    if (l.length > 1 && long(l) > 0.05) barriers.push({ id: `close/${barriers.length}`, kind, h, y, points: l });
  };
  const pier = (p: Point, way: number) => fixtures.push({ kind: 'pier', p: [r2(p[0]), r2(p[1])], rot: Math.round(way * 1000) / 1000, y });
  const spot = (points: Point[], at: number): { p: Point; way: number } => { const total = long(points); const [a, b] = [part(points, Math.max(0, at - 0.3), Math.max(0, at - 0.3) + 0.01)[0], part(points, Math.min(total, at + 0.3) - 0.01, Math.min(total, at + 0.3)).slice(-1)[0]]; const p = part(points, Math.min(at, total - 0.01), Math.min(at, total - 0.01) + 0.01)[0]; return { p, way: Math.atan2(b[1] - a[1], b[0] - a[0]) }; };
  const fits1 = ({ p, way }: { p: Point; way: number }) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([u, v]) => !g.solid.near([p[0] + (Math.cos(way) * u - Math.sin(way) * v) * CLOSE.pier.cap / 2, p[1] + (Math.sin(way) * u + Math.cos(way) * v) * CLOSE.pier.cap / 2], 0.04));
  /** `gap`: which ends lie at a shortcut, with a pier there. */
  const posts = (points: Point[], gap: [boolean, boolean]) => {
    const total = long(points); const { in: inset } = CLOSE.pier;
    if (gap[0]) { const q = spot(points, inset); pier(q.p, q.way); }
    if (gap[1]) { const q = spot(points, total - inset); pier(q.p, q.way); }
    const [a, b] = [gap[0] ? CLOSE.join : 0, gap[1] ? CLOSE.join : 0];
    if (total - a - b < 0.4) { if (total > 1.5 || !(gap[0] || gap[1])) { const p = spot(points, total / 2).p; fixtures.push({ kind: 'bollard', p: [r2(p[0]), r2(p[1])], rot: 0, y }); } return; }
    const l = simple(part(points, a, total - b), 0.12);
    for (const { p } of postsAlong(l, long(l) / Math.ceil(long(l) / CLOSE.bollards))) if (!g.solid.near(p, 0.2)) fixtures.push({ kind: 'bollard', p: [r2(p[0]), r2(p[1])], rot: 0, y });
  };
  /** A railing between piers. `wallAt`: which ends run on as a lot wall, whose own pillar stands there. */
  const railing = (points: Point[], wallAt: [boolean, boolean]) => {
    const total = long(points); const { every, wide, in: inset } = CLOSE.pier;
    if (total < 1.3) { const q = spot(points, total / 2); if (fits1(q)) pier(q.p, q.way); return; }
    // Where it turns a corner: the middle of the bend.
    const step = 0.5; const k = Math.floor(total / step); const o = Math.round(CLOSE.side.over / step);
    const pts = Array.from({ length: k + 1 }, (_, i) => spot(points, i * step).p);
    const turn = pts.map((p, i) => { const [a, b] = [pts[i - o], pts[i + o]]; if (!a || !b) return 0; const t = Math.atan2(b[1] - p[1], b[0] - p[0]) - Math.atan2(p[1] - a[1], p[0] - a[0]); return Math.abs(Math.atan2(Math.sin(t), Math.cos(t))); });
    const at: number[] = [0 + inset];
    for (let i = 0; i <= k; i++) if (turn[i] > CLOSE.side.turn) { let e = i; let best = i; while (e + 1 <= k && turn[e + 1] > CLOSE.side.turn) { e++; if (turn[e] > turn[best]) best = e; } const s0 = best * step; if (s0 - at[at.length - 1] > 2.5 && total - s0 > 2.5) at.push(s0); i = e; }
    at.push(total - inset);
    const all1 = at.flatMap((s0, i) => { const next = at[i + 1]; if (next === undefined) return [s0]; const n = Math.max(1, Math.ceil((next - s0) / every)); return Array.from({ length: n }, (_, q) => s0 + ((next - s0) * q) / n); });
    all1.forEach((s0, i) => {
      const end = i === 0 ? 0 : i === all1.length - 1 ? 1 : -1;
      if (end < 0 || !wallAt[end as 0 | 1]) {
        // At a crooked wall a little further along.
        const inward = i === 0 ? 1 : -1; let q = spot(points, s0);
        for (let m = 0; m < 5 && !fits1(q); m++) q = spot(points, s0 + inward * 0.1 * (m + 1));
        if (fits1(q)) pier(q.p, q.way);
      }
      const next = all1[i + 1];
      if (next !== undefined) put('railing', part(points, s0 + wide / 2, next - wide / 2), CLOSE_HEIGHT.railing);
    });
  };
  const wall = (points: Point[]) => {
    // A gate in the middle of each stretch of wall that has the room, all gate where there's room for nothing else.
    const { wide, every } = CLOSE.gate; const total = long(points);
    if (!points.some((p) => toRoad(p, 13)) || total < 2.2) return put('lotwall', points, CLOSE_HEIGHT.lotwall);
    const flat = (q: Point[]) => Math.hypot(q[0][0] - q[q.length - 1][0], q[0][1] - q[q.length - 1][1]) > long(q) * 0.985;
    if (total < wide + 1.6 && flat(points)) { put('steelgate', [points[0], points[points.length - 1]], CLOSE_HEIGHT.steelgate); gates++; return; }
    const k = Math.max(1, Math.round(total / every)); let last = 0;
    for (let i = 0; i < k; i++) {
      const c = ((i + 0.5) * total) / k; const gate = part(points, c - wide / 2, c + wide / 2);
      if (gate.length < 2 || !flat(gate)) continue;
      put('lotwall', part(points, last, c - wide / 2), CLOSE_HEIGHT.lotwall); put('steelgate', [gate[0], gate[gate.length - 1]], CLOSE_HEIGHT.steelgate); gates++; last = c + wide / 2;
    }
    put('lotwall', part(points, last, total), CLOSE_HEIGHT.lotwall);
  };

  // Which block each lot is in, and what the block gets.
  const grounds = group2(minus(g.play, grow(g.asphalt, 0.3))).map((q) => ({ box: ringBounds(q[0]), has: new Inside(q) }));
  const blockOf = new Map(all.map((l) => { const p = l.lot[0][0]; return [l, grounds.findIndex((b) => p[0] > b.box.minX && p[0] < b.box.maxX && p[1] > b.box.minY && p[1] < b.box.maxY && b.has.has(p))] as const; }));
  const sums = new Map<number, { front: number; open: number; homes: number; at: Point[] }>();
  for (const l of all) {
    if (empty(l)) continue;
    const b = blockOf.get(l)!; const s = sums.get(b) ?? { front: 0, open: 0, homes: 0, at: [] }; sums.set(b, s);
    for (const run of l.runs) {
      const pts = dense(run, 2);
      pts.forEach((c, i) => {
        if (!toRoad(c, 13)) return;
        const [p, q] = [pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)]]; const h = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; const m: Point = [-(q[1] - p[1]) / h, (q[0] - p[0]) / h];
        if (i % 6 === 0) s.at.push(c);
        if (around(c) < CLOSE.house) s.homes++;
        else if ([3, 6, CLOSE.front].some((d) => fronts.near([c[0] + m[0] * d, c[1] + m[1] * d], 2.6))) s.front++;
        else s.open++;
      });
    }
  }
  const lean = new Map([...sums].map(([b, s]) => [b, (s.front - s.open) / Math.max(1, s.front + s.open)]));
  const beside1 = new Map<number, number[]>();
  for (const [b, s] of sums) beside1.set(b, [...sums].filter(([c, t]) => c !== b && t.front + t.open > 5 && s.at.some((p) => t.at.some((q) => Math.abs(p[0] - q[0]) < CLOSE.block.near && Math.hypot(p[0] - q[0], p[1] - q[1]) < CLOSE.block.near))).map(([c]) => c));
  const mixed = (b: number) => { const s = sums.get(b); return !!s && s.homes / Math.max(1, s.homes + s.front + s.open) > CLOSE.block.homes; };
  const typeOf = new Map<number, Look>();
  for (const [b] of sums) { const n = beside1.get(b)!; const near = n.length ? n.reduce((t, c) => t + lean.get(c)!, 0) / n.length : 0; typeOf.set(b, !mixed(b) && lean.get(b)! + near * CLOSE.block.lean >= 0 ? 'bollard' : 'railing'); }

  const tidied = { joined: 0, ends: 0 };
  // Lines of bollards end straight: no curls round a building's corner.
  const off = new Inside(taken);
  const open1 = (a: Point, b: Point, room: number) => dense([a, b], 0.3).every((p) => !off.has(p) && !g.solid.near(p, room));
  const turned = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  for (const l of all) {
    if (empty(l) || typeOf.get(blockOf.get(l)!) !== 'bollard') continue;
    /** From a run's end inwards: where its straight part ends, and which way that goes (outwards). */
    const endOf = (run: Point[]) => {
      const pts = dense(run, 0.25); const n = Math.round(CLOSE.tidy.end / 0.25); const o = 12;
      if (pts.length < n + 2 * o) return null;
      const way = (i: number) => Math.atan2(pts[i][1] - pts[i + o][1], pts[i][0] - pts[i + o][0]);
      const main = way(n + o - 1);
      let i = 0; while (i < n && turned(way(i), main) > CLOSE.tidy.turn) i++;
      // The bend itself goes too.
      while (i < n && Math.abs((pts[i][0] - pts[n][0]) * Math.sin(main) - (pts[i][1] - pts[n][1]) * Math.cos(main)) > 0.35) i++;
      return i > 2 && i < n ? { rest: pts.slice(i), p: pts[i], way: main } : null;
    };
    let runs = l.runs.map((r) => r.slice());
    for (let again = true; again; ) {
      again = false;
      outer: for (let a = 0; a < runs.length; a++) for (const fa of [false, true]) for (let b = a + 1; b < runs.length; b++) for (const fb of [false, true]) {
        const [ra, rb] = [fa ? [...runs[a]].reverse() : runs[a], fb ? [...runs[b]].reverse() : runs[b]];
        const [ea, eb] = [endOf(ra), endOf(rb)];
        if (!ea || !eb) continue;
        const d = Math.hypot(eb.p[0] - ea.p[0], eb.p[1] - ea.p[1]); const w = Math.atan2(eb.p[1] - ea.p[1], eb.p[0] - ea.p[0]);
        if (d > CLOSE.tidy.join || turned(w, ea.way) > CLOSE.tidy.turn || turned(w + Math.PI, eb.way) > CLOSE.tidy.turn || !open1(ea.p, eb.p, 0.3)) continue;
        const one = [...[...ea.rest].reverse(), ...eb.rest];
        runs = [...runs.filter((_, i) => i !== a && i !== b), fa ? one : [...one].reverse()]; tidied.joined++; again = true;
        break outer;
      }
    }
    l.runs = runs.map((r) => {
      let run = r;
      for (let side = 0; side < 2; side++) {
        const e = endOf(run);
        if (e) {
          // Straight to the nearest wall, from the end of the straight part or a little before or after it.
          let best: { to: Point; d: number } | null = null;
          for (let k = -36; k < 36; k++) { const t = (k * Math.PI) / 36; if (turned(t, e.way) > 1.9) continue; for (let d = 0.2; d < Math.min(6, best?.d ?? 99); d += 0.1) { const p: Point = [e.p[0] + Math.cos(t) * d, e.p[1] + Math.sin(t) * d]; if (off.has(p)) break; if (fronts.near(p, CLOSE.touch)) { best = { to: p, d }; break; } if (g.solid.near(p, 0.25)) break; } }
          if (best) { run = best.d > 0.5 ? [best.to, ...e.rest] : e.rest; tidied.ends++; }
        }
        run = [...run].reverse();
      }
      return run;
    });
  }

  const cuts = new Map<(typeof all)[number], Point[]>();
  for (const o of CLOSE.cut.open) {
    const l = all.filter((q) => city(q)).sort((a, b) => Math.hypot(a.at[0] - o.at[0], a.at[1] - o.at[1]) - Math.hypot(b.at[0] - o.at[0], b.at[1] - o.at[1]))[0];
    const gaps = l && Math.hypot(l.at[0] - o.at[0], l.at[1] - o.at[1]) < 60 ? gapsOf(l, o.only) : [];
    if (gaps.length > (o.only ? 0 : 1)) cuts.set(l, gaps.slice(0, 4));
  }


  /** A run in stretches of one look: whole sides of the block, a corner going with them. */
  const stretches = (l: (typeof all)[number], run: Point[]): { look: Look; from: number; to: number }[] => {
    const total = long(run);
    if (empty(l)) return [{ look: 'hoarding', from: 0, to: total }];
    const step = 0.5; const k = Math.max(2, Math.round(total / step)); const at = (i: number) => (i * total) / k;
    const pts = Array.from({ length: k + 1 }, (_, i) => part(run, Math.min(at(i), total - 0.02), Math.min(at(i), total - 0.02) + 0.01)[0] ?? run[run.length - 1]);
    const o = Math.round(CLOSE.side.over / step);
    const bent = pts.map((p, i) => { const [a, b] = [pts[i - o], pts[i + o]]; if (!a || !b) return false; const t = Math.atan2(b[1] - p[1], b[0] - p[0]) - Math.atan2(p[1] - a[1], p[0] - a[0]); return Math.abs(Math.atan2(Math.sin(t), Math.cos(t))) > CLOSE.side.turn; });
    const cut: { bend: boolean; from: number; to: number }[] = [];
    bent.forEach((b, i) => { const last = cut[cut.length - 1]; if (last?.bend === b) last.to = i; else cut.push({ bend: b, from: i, to: i }); });
    // City or houses; what a city side gets goes by its block.
    const mine = typeOf.get(blockOf.get(l)!) ?? 'railing'; const walls = mixed(blockOf.get(l)!);
    if (!walls) return [{ look: mine, from: 0, to: total }];
    const judge = (from: number, to: number): Look => { let [homes, n] = [0, 0]; for (let i = from; i <= to; i += 2) { n++; if (around(pts[i]) < CLOSE.house) homes++; } return homes * 2 > n ? 'lotwall' : mine; };
    let looks = cut.map((c) => ({ from: at(c.from ? c.from - 0.5 : 0), to: at(c.to === k ? k : c.to + 0.5), look: c.bend || at(c.to - c.from) < CLOSE.side.least ? null : judge(c.from, c.to) as Look | null }));
    if (looks.every((q) => !q.look)) return [{ look: judge(0, k), from: 0, to: total }];
    // A corner, or a side too short for a look of its own: like its neighbours, a wall where they differ.
    looks = looks.map((q, i) => { if (q.look) return q; const a = looks.slice(0, i).reverse().find((x) => x.look)?.look; const b = looks.slice(i + 1).find((x) => x.look)?.look; const pick = !a || !b || a === b ? (a ?? b)! : 'lotwall'; return { ...q, look: pick }; });
    return looks.reduce<{ look: Look; from: number; to: number }[]>((l1, q) => { const last = l1[l1.length - 1]; if (last?.look === q.look) last.to = q.to; else l1.push({ look: q.look!, from: q.from, to: q.to }); return l1; }, []);
  };
  for (const l of all) {
    const gaps = cuts.get(l) ?? [];
    for (const run of l.runs) {
      const total = long(run); let spans: [number, number][] = [[0, total]];
      // Out of the run what a shortcut leaves open.
      for (const p of gaps) {
        let at = -1; let d = 0; run.forEach((q, i) => { if (i) d += Math.hypot(q[0] - run[i - 1][0], q[1] - run[i - 1][1]); const a = run[i - 1]; if (at < 0 && a && distanceToSegment(p, a, q) < 0.1) at = d - Math.hypot(q[0] - p[0], q[1] - p[1]); });
        if (at < 0) continue;
        const [f, t] = [at - CLOSE.cut.gap / 2, at + CLOSE.cut.gap / 2];
        spans = spans.flatMap(([a, b]): [number, number][] => (t <= a || f >= b ? [[a, b]] : [[a, f], [t, b]])).filter(([a, b]) => b - a > 0.3);
      }
      const looks = stretches(l, run);
      for (const [a, b] of spans) {
        const here = looks.filter((q) => q.to - 0.05 > a && q.from + 0.05 < b).map((q) => ({ look: q.look, from: Math.max(a, q.from), to: Math.min(b, q.to) }));
        // What a gap left over of a side goes with the rest too.
        const kept = here.reduce<typeof here>((s, q) => { const last = s[s.length - 1]; if (last && (last.look === q.look || q.to - q.from < 6 || last.to - last.from < 6)) { if (last.to - last.from < q.to - q.from) last.look = q.look; last.to = q.to; } else s.push({ ...q }); return s; }, []);
        kept.forEach((q, i) => {
          const line = part(run, q.from, q.to);
          if (line.length < 2) return;
          const [first, last] = [i === 0 && a > 0.01, i === kept.length - 1 && b < total - 0.01];
          if (q.look === 'bollard') posts(line, [first, last]);
          else if (q.look === 'railing') railing(line, [kept[i - 1]?.look === 'lotwall', kept[i + 1]?.look === 'lotwall']);
          else if (q.look === 'lotwall') wall(line);
          else put(q.look, line, CLOSE_HEIGHT[q.look]);
        });
      }
    }
  }
  // A wall that stops a few meters short of what comes next runs on to it: a building, another wall, the city's edge.
  {
    const way = new Inside(union(union(grow(streets, 0.12), drives), union(grow(parks, 0.3), union(g.isles, grow(g.cut, 0.3)))));
    const old = (map.barriers ?? []).filter((b) => !b.scenery && ['hoarding', 'wall', 'lotwall'].includes(b.kind) && b.points.length > 1);
    const lines = new SegmentGrid<Barrier>(20);
    for (const b of [...barriers, ...old]) for (let i = 1; i < b.points.length; i++) lines.insert(b.points[i - 1], b.points[i], b);
    const inGap = (p: Point) => [...cuts.values()].flat().some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < CLOSE.cut.gap);
    const done: Point[] = [];
    for (const b of [...barriers, ...old]) for (const [e, q] of [[b.points[0], b.points[1]], [b.points[b.points.length - 1], b.points[b.points.length - 2]]] as [Point, Point][]) {
      const own = barriers.includes(b);
      const others = (p: Point, d: number) => lines.query(p, p, d).some((s1) => s1.item !== b && distanceToSegment(p, s1.a, s1.b) < d);
      if (inGap(e) || fronts.near(e, 0.95) || atEdge(e) || others(e, 0.95) || done.some((p) => Math.hypot(p[0] - e[0], p[1] - e[1]) < 1)) continue;
      const h = Math.hypot(e[0] - q[0], e[1] - q[1]) || 1; const [ux, uy] = [(e[0] - q[0]) / h, (e[1] - q[1]) / h];
      let best: { p: Point; d: number } | null = null; const half = THICK[b.kind]! / 2;
      for (let k = -40; k <= 40; k++) {
        const t = (k * Math.PI) / 80; const [vx, vy] = [ux * Math.cos(t) - uy * Math.sin(t), ux * Math.sin(t) + uy * Math.cos(t)];
        for (let d = own ? 0.04 : 0.16; d < Math.min(own ? CLOSE.tail : 3, best?.d ?? 99); d += 0.04) {
          const p: Point = [e[0] + vx * d, e[1] + vy * d];
          if (way.has(p) || !g.play.some((r) => pointInRing(p, r))) break;
          if (d > 0.6 && (fronts.near(p, half + 0.08) || atEdge(p) || others(p, half + 0.18))) { if (d > 1.2) best = { p, d }; break; }
          if (g.solid.near(p, half + 0.05)) break;
        }
      }
      if (!best) continue;
      done.push(e, best.p);
      // One that's there already keeps its end, the new piece starts right beside it.
      const from: Point = own ? e : [e[0] + ((best.p[0] - e[0]) * 0.16) / best.d, e[1] + ((best.p[1] - e[1]) * 0.16) / best.d];
      if (b.kind === 'railing') {
        const way1 = Math.atan2(best.p[1] - e[1], best.p[0] - e[0]); const at: Point = [best.p[0] - Math.cos(way1) * 0.25, best.p[1] - Math.sin(way1) * 0.25];
        if (best.d > 1.6) put('railing', [e, at], CLOSE_HEIGHT.railing);
        if (fits1({ p: at, way: way1 }) && ![[-1, -1], [1, -1], [1, 1], [-1, 1]].some(([u, v]) => way.has([at[0] + (Math.cos(way1) * u - Math.sin(way1) * v) * 0.28, at[1] + (Math.sin(way1) * u + Math.cos(way1) * v) * 0.28]))) pier(at, way1);
      } else put(b.kind === 'wall' ? 'lotwall' : b.kind === 'steelgate' ? 'lotwall' : b.kind, [from, best.p], own ? b.h : b.kind === 'wall' ? CLOSE_HEIGHT.lotwall : r2(b.h - y));
      tails.push([r2(e[0]), r2(e[1])]);
    }
  }
  // Two lots' edges that come together: posts that nearly touch become one, a post in a railing goes, and of two walls the shorter one stops short.
  for (let i = 0; i < fixtures.length; i++) for (let j = fixtures.length - 1; j > i; j--) { const [a, b] = [fixtures[i].p, fixtures[j].p]; if (fixtures[i].kind === fixtures[j].kind && Math.abs(a[0] - b[0]) < 0.8 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.8) { const mid: Point = [r2((a[0] + b[0]) / 2), r2((a[1] + b[1]) / 2)]; if (!g.solid.near(mid, 0.2)) fixtures[i] = { ...fixtures[i], p: mid }; fixtures.splice(j, 1); } }
  const set = new SegmentGrid<Barrier>(20);
  for (const b of barriers) for (let i = 1; i < b.points.length; i++) set.insert(b.points[i - 1], b.points[i], b);
  for (let i = fixtures.length - 1; i >= 0; i--) { const p = fixtures[i].p; if (fixtures[i].kind === 'bollard' && set.query(p, p, 1).some((e) => distanceToSegment(p, e.a, e.b) < THICK[e.item.kind]! / 2 + 0.35)) fixtures.splice(i, 1); }
  // A pier has to stand clear on all its corners.
  const lawn = new Inside(g.parks);
  for (let i = fixtures.length - 1; i >= 0; i--) if (fixtures[i].kind === 'pier' && !(fits1({ p: fixtures[i].p, way: fixtures[i].rot }) && [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([u, v]) => { const { p, rot } = fixtures[i]; return !lawn.has([p[0] + (Math.cos(rot) * u - Math.sin(rot) * v) * CLOSE.pier.cap / 2, p[1] + (Math.sin(rot) * u + Math.cos(rot) * v) * CLOSE.pier.cap / 2]); }))) fixtures.splice(i, 1);
  const tips = (b: Barrier) => [b.points[0], b.points[b.points.length - 1]];
  const joined = (a: Barrier, b: Barrier) => tips(a).some((p) => tips(b).some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.05));
  for (const b of barriers) {
    const pts = dense(b.points, 0.2);
    const free1 = pts.map((p) => !set.query(p, p, 1).some((e) => e.item !== b && !joined(e.item, b) && (long(e.item.points) > long(b.points) || (long(e.item.points) === long(b.points) && e.item.id < b.id)) && distanceToSegment(p, e.a, e.b) < (THICK[b.kind]! + THICK[e.item.kind]!) / 2 + 0.03));
    if (free1.every(Boolean)) continue;
    let best: [number, number] = [0, -1]; let from = -1;
    free1.forEach((f, i) => { if (f && from < 0) from = i; if ((!f || i === free1.length - 1) && from >= 0) { const to = f ? i : i - 1; if (to - from > best[1] - best[0]) best = [from, to]; from = -1; } });
    b.points = best[1] > best[0] ? pts.slice(best[0], best[1] + 1) : [];
  }
  for (let i = barriers.length - 1; i >= 0; i--) if (barriers[i].points.length < 2) barriers.splice(i, 1);
  // No parked car in it, nor in front of a shortcut.
  const ways = [...cuts.values()].flat();
  const edge = new Solid();
  for (const b of barriers) edge.line(b.points);
  for (const f of fixtures) edge.line([f.p, [f.p[0] + 0.01, f.p[1]]]);
  const blocks = new Solid();
  for (const p of edgeRoadblocks(map)) if ((p.y ?? 0) < 1) blocks.add(roadblockCorners(p.p, p.rot, p.kind === 'concrete' ? CONCRETE_SIZE[0] : 1.8, 0.6));
  const onEdge = (c: { p: Point; rot: number }) => [-2.6, -1.9, -0.95, 0, 0.95, 1.9, 2.6].some((u) => ways.some((q) => Math.hypot(c.p[0] + Math.cos(c.rot) * u - q[0], c.p[1] + Math.sin(c.rot) * u - q[1]) < CLOSE.cut.gap) || blocks.near([c.p[0] + Math.cos(c.rot) * u, c.p[1] + Math.sin(c.rot) * u], 1.05) || edge.near([c.p[0] + Math.cos(c.rot) * u, c.p[1] + Math.sin(c.rot) * u], 1.15));
  const meters: Record<string, number> = {};
  for (const b of barriers) meters[b.kind] = (meters[b.kind] ?? 0) + long(b.points);
  return {
    map: { ...map, parked: map.parked?.filter((c) => !onEdge(c)), barriers: [...(map.barriers ?? []), ...barriers], fixtures: [...(map.fixtures ?? []), ...fixtures], roadworks: map.roadworks },
    stats: {
      closed: Math.round(all.filter((l) => !cuts.has(l)).reduce((s, l) => s + l.size, 0)), pieces: barriers.length, meters: Object.fromEntries(Object.entries(meters).map(([k, v]) => [k, Math.round(v)])), tidied, bollards: fixtures.filter((f) => f.kind === 'bollard').length, piers: fixtures.filter((f) => f.kind === 'pier').length, blocks: { bollard: [...typeOf.values()].filter((t) => t === 'bollard').length, railing: [...typeOf.values()].filter((t) => t === 'railing').length }, gates, tails,
      cuts: [...cuts].map(([l, q]) => ({ at: [Math.round(l.at[0]), Math.round(l.at[1])], area: Math.round(l.size), gaps: q.length })), empty: all.filter(empty).map((l) => ({ at: [Math.round(l.at[0]), Math.round(l.at[1])], area: Math.round(l.size) })),
    },
  };
}

const THICK: Partial<Record<BarrierKind, number>> = { railing: 0.22, lotwall: 0.4, steelgate: 0.4, hoarding: 0.16 };
export interface Clash { what: string; at: Point }
/** Every bit of the new edge that stands in anything, on the map or among itself. The map isn't built with one. `tight`: the closest calls, for looking at. */
export function clashes(before: MapData, after: MapData): { bad: Clash[]; tight: (Clash & { room: number })[] } {
  const mine = after.barriers!.filter((b) => b.id.startsWith('close/')); const posts = after.fixtures!.slice(before.fixtures?.length ?? 0);
  const g = ground({ ...before, barriers: after.barriers!.filter((b) => !b.id.startsWith('close/')) });
  const [road, park] = [new Inside(union(g.asphalt, g.walk)), new Inside(g.parks)];
  const pieces = (l: number[][][] = []) => l.flatMap((q) => q.map((r) => unpack(r) as Point[]));
  const lands = [new Inside(union(pieces(before.streets!.ground))), new Inside(union(pieces(before.streets!.green))), new Inside(union(pieces(before.streets!.ways))), new Inside(union(before.areas.filter((a) => a.level).flatMap((a) => a.rings.map((r, i) => (i ? [...ccw(r)].reverse() : ccw(r))))))];
  const land = { has: (p: Point) => lands.some((l) => l.has(p)) };
  const bad: Clash[] = []; const tight: (Clash & { room: number })[] = [];
  const lines = new SegmentGrid<Barrier>(20); for (const b of mine) for (let i = 1; i < b.points.length; i++) lines.insert(b.points[i - 1], b.points[i], b);
  const dots = new SegmentGrid<number>(20); posts.forEach((f, i) => dots.insert(f.p, f.p, i));
  const ends = (b: Barrier) => [b.points[0], b.points[b.points.length - 1]];
  const meet = (a: Barrier, b: Barrier) => ends(a).some((p) => ends(b).some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.05));
  for (const b of mine) {
    const half = THICK[b.kind]! / 2; let room = 9; let near: Point = b.points[0]; let off = 0;
    const say = (what: string, at: Point) => { if (!bad.some((x) => x.what === `${b.kind} ${what}` && Math.hypot(x.at[0] - at[0], x.at[1] - at[1]) < 3)) bad.push({ what: `${b.kind} ${what}`, at }); };
    for (const p of dense(b.points, 0.25)) {
      if (road.has(p)) say('on the street or the sidewalk', p);
      if (park.has(p)) say('in a park', p);
      if (g.solid.near(p, half + 0.02)) say('in something that stands there', p);
      if (b.y !== STREET_Y.walk) say('at the wrong height', p);
      if (!land.has(p)) off += 0.25;
      for (const e of lines.query(p, p, 1)) if (e.item !== b && !meet(e.item, b)) { const d = distanceToSegment(p, e.a, e.b) - half - THICK[e.item.kind]! / 2; if (d < 0) say(`in a ${e.item.kind}`, p); if (d < room) { room = d; near = p; } }
      for (const e of dots.query(p, p, 1.2)) { if (posts[e.item].kind === 'pier') continue; const d = Math.hypot(e.a[0] - p[0], e.a[1] - p[1]) - half - 0.12; if (d < 0.2) say('with a bollard in it', p); if (d < room) { room = d; near = p; } }
    }
    if (off > 1.5) tight.push({ what: `${b.kind} ${off.toFixed(1)} m off the blocks' ground`, at: b.points[0], room: -off });
    if (room < 0.6) tight.push({ what: b.kind, at: near, room });
    if (long(b.points) < 2 && b.kind !== 'steelgate') tight.push({ what: `${b.kind} ${long(b.points).toFixed(1)} m long`, at: b.points[0], room: 0.3 });
  }
  posts.forEach((f, i) => {
    if (f.kind === 'pier') {
      const half = CLOSE.pier.cap / 2; const at = ([[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]] as Point[]).map(([u, v]): Point => [f.p[0] + (Math.cos(f.rot) * u - Math.sin(f.rot) * v) * half, f.p[1] + (Math.sin(f.rot) * u + Math.cos(f.rot) * v) * half]);
      if (at.some((p) => road.has(p))) bad.push({ what: 'pier on the street or the sidewalk', at: f.p });
      if (at.some((p) => park.has(p))) bad.push({ what: 'pier in a park', at: f.p });
      if (at.some((p) => g.solid.near(p, 0.02))) bad.push({ what: 'pier in something that stands there', at: f.p });
      if (f.y !== STREET_Y.walk) bad.push({ what: 'pier at the wrong height', at: f.p });
      for (const e of dots.query(f.p, f.p, 1)) if (e.item > i && Math.hypot(e.a[0] - f.p[0], e.a[1] - f.p[1]) < 0.75) bad.push({ what: 'pier on another post', at: f.p });
      for (const e of lines.query(f.p, f.p, 1)) if (distanceToSegment(f.p, e.a, e.b) < CLOSE.pier.wide / 2 - 0.05 && Math.min(...ends(e.item).map((q) => Math.hypot(q[0] - f.p[0], q[1] - f.p[1]))) > 0.35) bad.push({ what: `pier in a ${e.item.kind}`, at: f.p });
      return;
    }
    if (road.has(f.p)) bad.push({ what: 'bollard on the street or the sidewalk', at: f.p });
    if (park.has(f.p)) bad.push({ what: 'bollard in a park', at: f.p });
    if (g.solid.near(f.p, 0.14)) bad.push({ what: 'bollard in something that stands there', at: f.p });
    if (f.y !== STREET_Y.walk) bad.push({ what: 'bollard at the wrong height', at: f.p });
    for (const e of dots.query(f.p, f.p, 1)) if (e.item > i) { const d = Math.hypot(e.a[0] - f.p[0], e.a[1] - f.p[1]); if (d < 0.7) bad.push({ what: 'bollard on a bollard', at: f.p }); }
  });
  for (const c of after.parked ?? []) for (const u of [-1.9, 0, 1.9]) { const p: Point = [c.p[0] + Math.cos(c.rot) * u, c.p[1] + Math.sin(c.rot) * u]; if (lines.query(p, p, 1).some((e) => distanceToSegment(p, e.a, e.b) < 0.95) || dots.query(p, p, 1).some((e) => Math.hypot(e.a[0] - p[0], e.a[1] - p[1]) < 0.95)) { bad.push({ what: 'parked car in it', at: c.p }); break; } }
  return { bad, tight: tight.sort((a, b) => a.room - b.room) };
}

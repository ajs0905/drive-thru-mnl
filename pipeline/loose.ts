/**
 * Nothing solid stands around without a reason. One rule per kind, for the whole playable area: `tidyBuildings` before
 * the posts and lots are placed, `sweepLoose` after, and `listLoose` counts and lists what's left on the finished map.
 */
import { distanceToSegment, pointInRing, ringArea } from '../src/geometry/polygon';
import { SegmentGrid } from '../src/geometry/spatialGrid';
import { unpack } from '../src/map/streets';
import { Inside } from './roads/surface';
import type { Barrier, Building, Fixture, MapData, Point, Road } from '../src/map/types';

export const LOOSE = {
  /** A building smaller than this (m2) is a leftover. */
  tiny: 14,
  /** A roof at most this thick (m) on posts is a canopy, not a building. */
  canopy: 2,
  /** A gate belongs to a road at most this far (m) from its middle, and is this much wider than the road. */
  gate: 1.5, wider: 1.4,
  /** Bollards close off a car-free place at most this far (m) from a street's edge, on a footpath, and never this near a park's opening. */
  street: 4, path: 1.2, door: 5,
  /** A shorter wall (m) only stays with both ends at a building or another wall, at most `touch` m off. */
  wall: 6, touch: 1.5,
  /** Room round the middle of a way through a park (m). */
  way: 1.7,
} as const;

const long = (l: Point[]) => l.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0);
const drivable = (r: Road) => r.cls !== 'path' && !r.scenery;
const cm = (n: number) => Math.round(n * 100) / 100;

function segments(roads: Road[]) {
  const grid = new SegmentGrid<Road>(30);
  for (const r of roads) for (let i = 1; i < r.points.length; i++) if (Math.max(Math.abs(r.z?.[i - 1] ?? 0), Math.abs(r.z?.[i] ?? 0)) < 1) grid.insert(r.points[i - 1], r.points[i], r);
  return grid;
}
/** Is there a road under it, or is it a station? */
function hasReason(b: Building, roads: Road[], stations: Set<string>): boolean {
  if (stations.has(b.id)) return true;
  return roads.some((r) => drivable(r) && r.points.some((p, i) => { if (!i) return false; const q = r.points[i - 1]; const n = Math.max(1, Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / 2)); for (let k = 0; k <= n; k++) if (pointInRing([q[0] + ((p[0] - q[0]) * k) / n, q[1] + ((p[1] - q[1]) * k) / n], b.rings[0])) return true; return false; }));
}
const onPosts = (b: Building) => !b.scenery && (b.minH ?? 0) > 2.5 && b.h - b.minH! <= LOOSE.canopy;

export function tidyBuildings(buildings: Building[], roads: Road[], stations: Set<string>, keep: Set<string>): { buildings: Building[]; stats: { tiny: number; roofs: string[]; grounded: string[] } } {
  const stats = { tiny: 0, roofs: [] as string[], grounded: [] as string[] };
  const out = buildings.flatMap((b): Building[] => {
    if (b.scenery || keep.has(b.id)) return [b];
    if (!(b.minH ?? 0) && ringArea(b.rings[0]) < LOOSE.tiny) { stats.tiny++; return []; }
    if (onPosts(b) && !hasReason(b, roads, stations)) { stats.roofs.push(b.name ?? b.id); return []; }
    return [b];
  });
  return { buildings: out, stats };
}

/** The road a gate or boom stands over, and which way it runs there. */
function through(p: Point, grid: SegmentGrid<Road>): { r: Road; at: Point; dir: number } | null {
  let best: { r: Road; at: Point; dir: number; d: number } | null = null;
  for (const { a, b, item } of grid.query(p, p, 8)) {
    const d = distanceToSegment(p, a, b);
    if (d > Math.max(LOOSE.gate, item.w / 2) || (best && d >= best.d)) continue;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l ** 2));
    best = { r: item, at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: Math.atan2(b[1] - a[1], b[0] - a[0]), d };
  }
  return best;
}
const posts = (f: Fixture): Point[] => { const h = (f.span ?? 0) / 2 + (f.kind === 'gate' ? 0.25 : 0.3); const e = (d: number): Point => [f.p[0] + Math.cos(f.rot) * d, f.p[1] + Math.sin(f.rot) * d]; return f.kind === 'gate' ? [e(-h), e(h)] : [e(-h)]; };

function judge(map: MapData, doors: Point[]) {
  const roads = segments(map.roads.filter(drivable));
  const paths = segments(map.roads.filter((r) => r.cls === 'path' && !r.scenery));
  const ways = map.roads.filter((r) => r.id.startsWith('park/'));
  const barriers = (map.barriers ?? []).filter((b) => !b.scenery);
  const walls = new SegmentGrid<string>(30);
  for (const b of map.buildings) if (!b.scenery && (b.minH ?? 0) < 2.5) for (const r of b.rings) r.forEach((p, i) => walls.insert(p, r[(i + 1) % r.length], b.id));
  for (const b of barriers) for (let i = 1; i < b.points.length; i++) walls.insert(b.points[i - 1], b.points[i], b.id);
  // Every bit of asphalt, crossings too: a road piece alone is narrower than where it meets another.
  const asphalt = new Inside([...(map.streets?.main ?? []), ...(map.streets?.side ?? [])].flat().map(unpack));
  const inPlay = (p: Point) => !map.playable || pointInRing(p, map.playable);
  return {
    inPlay,
    /** On a street or a driveway. */
    onAsphalt: (p: Point) => asphalt.has(p),
    bollard: (p: Point) => paths.query(p, p, LOOSE.path + 4).some((e) => distanceToSegment(p, e.a, e.b) < e.item.w / 2 + LOOSE.path)
      && roads.query(p, p, LOOSE.street + 12).some((e) => distanceToSegment(p, e.a, e.b) < e.item.w / 2 + LOOSE.street)
      && !doors.some((d) => Math.hypot(d[0] - p[0], d[1] - p[1]) < LOOSE.door),
    gate: (f: Fixture): Fixture | null => {
      const on = through(f.p, roads);
      if (!on) return null;
      const g = { ...f, p: [cm(on.at[0]), cm(on.at[1])] as Point, rot: cm(on.dir + Math.PI / 2), span: cm(on.r.w + LOOSE.wider) };
      return posts(g).some((q) => [[0, 0], [0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35]].some(([x, y]) => asphalt.has([q[0] + x, q[1] + y])) || roads.query(q, q, 12).some((e) => distanceToSegment(q, e.a, e.b) < e.item.w / 2 + 0.2)) ? null : g;
    },
    /** A short piece of wall that joins nothing. */
    stub: (b: Barrier) => b.kind !== 'island' && b.kind !== 'rail' && long(b.points) < LOOSE.wall && [b.points[0], b.points[b.points.length - 1]].some((p) => !walls.query(p, p, LOOSE.touch).some((e) => e.item !== b.id && distanceToSegment(p, e.a, e.b) < LOOSE.touch)),
    inWay: (p: Point, room = LOOSE.way) => ways.some((r) => r.points.some((q, i) => i > 0 && distanceToSegment(p, r.points[i - 1], q) < room)),
  };
}

export function sweepLoose(map: MapData, doors: Point[]): { map: MapData; stats: Record<string, number> } {
  const stats: Record<string, number> = {};
  const gone = (k: string) => { stats[k] = (stats[k] ?? 0) + 1; return []; };
  const is = judge(map, doors);
  const fixtures = (map.fixtures ?? []).flatMap((f): Fixture[] => {
    if (!is.inPlay(f.p)) return [f];
    if ((f.kind === 'block' || f.kind === 'bollard') && is.onAsphalt(f.p)) return gone(`${f.kind} on the asphalt`);
    if (is.inWay(f.p)) return gone(`${f.kind} in a park's way`);
    if (f.kind === 'bollard') return is.bollard(f.p) ? [f] : gone('bollard');
    if (f.kind === 'gate' || f.kind === 'boom') { const g = is.gate(f); return g ? [g] : gone(f.kind); }
    return [f];
  });
  // Walls are open where a park is, and short bits that join nothing go; what they leant on may be loose then too.
  let barriers = map.barriers ?? [];
  for (let i = 0; i < 4; i++) {
    const now = judge({ ...map, barriers }, doors);
    const left = barriers.filter((b) => b.scenery || !now.stub(b) || !gone('wall piece'));
    if (left.length === barriers.length) break;
    barriers = left;
  }
  const clear = <T extends { p: Point }>(l: T[] | undefined, k: string) => l?.filter((t) => !is.inWay(t.p) || !gone(`${k} in a park's way`));
  return { map: { ...map, fixtures, barriers, trees: clear(map.trees, 'tree'), dressing: clear(map.dressing, 'dressing')?.filter((d) => d.k === 'crane' || d.k === 'stall' || d.k === 'wheelstop' || !is.onAsphalt(d.p) || !gone(`${d.k} on the asphalt`)) }, stats };
}

/** Every solid thing on the finished map that has no reason to be there. */
export function listLoose(map: MapData, doors: Point[], stations: Set<string>, keep: Set<string>): string[] {
  const is = judge(map, doors);
  const where = (p: Point) => `at ${p.map(Math.round).join(', ')}`;
  return [
    ...(map.fixtures ?? []).filter((f) => is.inPlay(f.p) && f.y === undefined && (f.kind === 'bollard' ? !is.bollard(f.p) : f.kind === 'gate' || f.kind === 'boom' ? !is.gate(f) : false)).map((f) => `${f.kind} ${where(f.p)}`),
    ...[...(map.fixtures ?? []), ...(map.trees ?? []).map((t) => ({ ...t, kind: 'tree' })), ...(map.pillars ?? []).map((t) => ({ ...t, kind: 'post' }))].filter((f) => is.inWay(f.p)).map((f) => `${f.kind} in a park's way ${where(f.p)}`),
    ...(map.barriers ?? []).filter((b) => !b.scenery && b.y === undefined && is.stub(b)).map((b) => `wall piece ${b.id} ${where(b.points[0])}`),
    ...map.buildings.filter((b) => !b.scenery && !keep.has(b.id) && ((!(b.minH ?? 0) && ringArea(b.rings[0]) < LOOSE.tiny) || (onPosts(b) && !hasReason(b, map.roads, stations)))).map((b) => `${b.minH ? 'roof' : 'tiny building'} ${b.id} ${where(b.rings[0][0])}`),
  ];
}

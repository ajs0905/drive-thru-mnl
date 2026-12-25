/**
 * Streets that aren't at BGC's level. By SM Aura, C5 runs in a cut under 26th Street: BGC and
 * the bridge are up at street level (0), C5 is 7.5 m below, and the northbound service road
 * climbs out of the cut onto a wall beside it. The map only says which road is over which
 * (`layer`), so the heights are set here, by OSM way, from photos of the place.
 *
 * A road's `z` is its height over BGC's streets, so it's negative down in the cut. The ground
 * around these roads goes into the map as `terrain`, a small height grid; everywhere else is 0.
 */
import type { C5Part, Dressing, MapData, Point, Ring, Road, Terrain } from '../src/map/types';
import { distanceToSegment, pointInRing } from '../src/geometry/polygon';
import { easeMerge, findMerges, Line } from '../src/geometry/merges';
import { groundAt, terrainBox } from '../src/geometry/terrain';
import { c5Works } from '../src/geometry/c5Works';
import { c5Stations, lowOutline, partLine } from '../src/geometry/c5Frame';

export const LEVELS = {
  /** How deep C5 lies under 26th Street (m). */
  depth: 7.5,
  /** Where the cut starts, is deepest, and ends, south to north: the map's y of C5's northbound side straight across from there, so roads side by side are level with each other. */
  south: [-984, -780],
  north: [-470, -330],
  /** The service road: up out of the cut, along the wall, back down. */
  climb: [-980, -795],
  descend: [-545, -414],
  /** How far below C5 the lots east of the wall lie, and how far out the ground takes to come back to street level. */
  foot: 1.2,
  footBack: 240,
  /** Points on these roads are at most this far apart, so heights follow smoothly. */
  step: 8,
  cell: 4,
};

const smooth = (t: number) => { const q = Math.min(1, Math.max(0, t)); return q * q * (3 - 2 * q); };
const between = ([a, b]: number[], v: number) => smooth((v - a) / (b - a));
const round2 = (n: number) => Math.round(n * 100) / 100;

/** C5's northbound side, once its curve is known (levelRoads). */
let axis: Line | null = null;
/** How far along C5 a point is, as the map y of the northbound side across from it. */
const along = (p: Point) => (axis ? axis.point(axis.find(p).u)[1] : p[1]);

/** C5's level at a place along it. */
export const cutLevel = (y: number) => -LEVELS.depth * between(LEVELS.south, y) * (1 - between(LEVELS.north, y));
/** The service road's level there. */
export const serviceLevel = (y: number) => cutLevel(y) * (1 - between(LEVELS.climb, y) * (1 - between(LEVELS.descend, y)));

type Level = (p: Point) => number;
const down: Level = (p) => cutLevel(along(p));
const service: Level = (p) => serviceLevel(along(p));
const street: Level = () => 0;
/** The southbound lane comes up out of the cut to meet Minipark Road, then runs down beside C5 again. */
const lane: Level = (p) => { const y = along(p); return cutLevel(y) * (y > -938 ? between([-920, -805], y) : 1 - between([-992, -960], y)); };
/** Every way with a level of its own. `part` is what the renderer builds there (src/geometry/c5Works.ts). */
export const WAYS: Record<string, { level?: Level; part?: C5Part }> = {
  // C5 itself, down in the cut.
  'way/911413467': { level: down, part: 'sb' },
  'way/238981588': { level: down, part: 'sb' },
  'way/238981586': { level: down, part: 'nb' },
  'way/1131073207': { level: down, part: 'nb' },
  'way/1131073206': { level: down, part: 'nb' },
  'way/25006605': { level: down, part: 'inner' },
  'way/83089731': { level: down, part: 'pocket' },
  'way/222123743': { level: down, part: 'merge' },
  // The southbound service lanes beside it; the piece under 26th Street is the covered one.
  'way/814073109': { level: lane, part: 'lane' },
  'way/628567770': { level: lane, part: 'lane' },
  'way/35491533': { level: lane, part: 'lane' },
  'way/35491534': { level: lane, part: 'lane' },
  'way/97665004': { level: lane, part: 'lane' },
  'way/35491535': { level: lane, part: 'lane' },
  'way/1065726170': { level: lane, part: 'lane' },
  'way/984799394': { level: lane, part: 'lane' },
  // Minipark Road comes down to it at street level.
  'way/744397357': { level: street },
  'way/1074375998': { level: street },
  'way/1300719001': { level: street },
  // The northbound service road on its wall.
  'way/984799393': { level: service, part: 'service' },
  'way/918505400': { level: service, part: 'service' },
  'way/222123744': { level: service, part: 'service' },
  'way/1064367385': { level: service, part: 'service' },
  'way/27494472': { level: service, part: 'service' },
  // 26th Street over C5: level with BGC, no hump.
  'way/35491532': { level: street, part: 'bridge' },
  'way/35491536': { level: street, part: 'bridge' },
  'way/23370476': { level: street, part: 'bridge' },
  'way/35491531': { level: street, part: 'bridge' },
  'way/35491537': { level: street, part: 'bridge' },
  'way/24537254': { level: street, part: 'bridge' },
  'way/814837428': { level: street, part: 'bridge' },
  'way/223089274': { level: street, part: 'bridge' },
  'way/25006622': { level: street, part: 'bridge' },
  // Both ways up stay level with the road they leave until they're clear of it.
  // From 26th Street down to C5, past SM Aura, and from the lane by Market! Market! up to 26th Street.
  'way/1298657084': { level: street, part: 'upper' },
  'way/23370552': { level: (p) => cutLevel(along(p)) * (1 - between([-859, -765], along(p))), part: 'upper' },
  'way/205976575': { level: (p) => cutLevel(along(p)) * between([-545, -436], along(p)), part: 'ramp' },
  // The flyover from C5 to 26th Street comes down as C5 does.
  'way/205976577': { level: (p) => 7 * between([-534, -254], p[1]), part: 'flyover' },
  'way/205976578': { level: street, part: 'flyover' },
  // Its start farther north, as high as the map tool set it.
  'way/205976574': { part: 'flyover' },
  'way/205976576': { part: 'flyover' },
};
/** Driveways into SM Aura's basement from the lane down in the cut: closed (they'd come out of the wall under the street). */
const CLOSED = new Set(['way/1362544030', 'way/1362544029', 'way/382610382', 'way/1371368963', 'way/1427029953', 'way/1088170204']);
const LEFT_OUT = new Set(['way/321608720', 'way/96960524']);
/** An id without the pieces it was cut into ("way/1/0" or "way/1^2" is "way/1"). */
export const wayOf = (id: string) => id.split('^')[0].split('/').slice(0, 2).join('/');

/** Points at most `step` apart along the road. */
function densify(points: Point[], step: number): Point[] {
  const out: Point[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 1; k < n; k++) out.push([round2(a[0] + ((b[0] - a[0]) * k) / n), round2(a[1] + ((b[1] - a[1]) * k) / n)]);
    out.push(b);
  }
  return out;
}

/** The works' roads cut in two where another one of them starts or ends partway along, so every split and merge has its three pieces. */
function cutAtJoins(roads: Road[]): Road[] {
  const key = (p: Point) => `${p[0]},${p[1]}`;
  const part = (r: Road) => WAYS[wayOf(r.id)]?.part;
  const ends = new Set(roads.filter(part).flatMap((r) => [key(r.points[0]), key(r.points[r.points.length - 1])]));
  return roads.flatMap((r) => {
    if (!part(r)) return [r];
    const pieces: Point[][] = [[r.points[0]]];
    r.points.slice(1).forEach((p, i, all) => { pieces[pieces.length - 1].push(p); if (i < all.length - 1 && ends.has(key(p))) pieces.push([p]); });
    if (pieces.length === 1) return [r];
    let at = 0;
    return pieces.map((points, i) => { const z = r.z?.slice(at, at + points.length); at += points.length - 1; return { ...r, id: `${r.id}/${i}`, points, ...(z && { z }) }; });
  });
}

/**
 * The works' roads as smooth curves: the map's corners a few meters off a true bend show on a
 * wide road with a wall beside it. Points where exactly two of these roads meet move too;
 * points shared with any other road stay.
 */
function smoothWorks(roads: Road[]): Map<Road, Point[]> {
  const works = roads.filter((r) => WAYS[wayOf(r.id)]?.level);
  const out = new Map(works.map((r) => [r, densify(r.points, LEVELS.step)]));
  const key = (p: Point) => `${p[0]},${p[1]}`;
  const others = new Set(roads.filter((r) => !out.has(r)).flatMap((r) => r.points.map(key)));
  // Every point once, with its neighbors along the roads.
  const at = new Map<string, { p: Point; near: Set<string> }>();
  const keys = new Map<Road, string[]>();
  for (const [r, points] of out) {
    const ks = points.map(key);
    keys.set(r, ks);
    ks.forEach((k, i) => {
      const n = at.get(k) ?? { p: points[i], near: new Set<string>() };
      if (i > 0) n.near.add(ks[i - 1]);
      if (i + 1 < ks.length) n.near.add(ks[i + 1]);
      at.set(k, n);
    });
  }
  for (let round = 0; round < 14; round++) {
    const next = new Map<string, Point>();
    for (const [k, n] of at) {
      if (n.near.size !== 2 || others.has(k)) continue;
      const [a, b] = [...n.near].map((q) => at.get(q)!.p);
      next.set(k, [n.p[0] * 0.5 + (a[0] + b[0]) * 0.25, n.p[1] * 0.5 + (a[1] + b[1]) * 0.25]);
    }
    for (const [k, p] of next) at.get(k)!.p = p;
  }
  for (const [r, ks] of keys) out.set(r, ks.map((k): Point => { const { p } = at.get(k)!; return [round2(p[0]), round2(p[1])]; }));
  // Where these split and join each other: side by side, eased in (geometry/merges.ts). One at a time, each on what the last one left.
  const done = new Set<string>();
  for (;;) {
    const now = new Map(works.map((r) => [{ ...r, points: out.get(r)! }, r]));
    const m = findMerges([...now.keys()]).find((q) => !done.has(`${q.branch.id} ${q.splits}`));
    if (!m) break;
    done.add(`${m.branch.id} ${m.splits}`);
    const eased = WAYS[wayOf(m.branch.id)].part ? easeMerge(m, [...now.keys()]) : null;
    if (eased) for (const [r, points] of eased) out.set(now.get(r)!, points);
  }
  return out;
}

export function levelRoads(input: Road[]): { roads: Road[]; terrain?: Terrain; changed: number; closed: number } {
  let changed = 0;
  const open = cutAtJoins(input.filter((r) => !CLOSED.has(wayOf(r.id))));
  const smoothed = smoothWorks(open);
  axis = new Line(partLine(open.map((r) => ({ ...r, points: smoothed.get(r) ?? r.points, part: WAYS[wayOf(r.id)]?.part })), 'nb'));
  const levelled = open.map((r): Road => {
    const w = WAYS[wayOf(r.id)];
    if (!w) return r;
    changed++;
    if (!w.level) return { ...r, ...(w.part && { part: w.part }) };
    const points = smoothed.get(r)!;
    const z = points.map((p) => round2(w.level!(p)));
    const { z: _old, ...rest } = r;
    return { ...rest, points, ...(w.part && { part: w.part }), ...(z.some((v) => v !== 0) && { z }) };
  });
  const terrain = buildTerrain(levelled);
  if (!terrain) return { roads: input, changed: 0, closed: 0 };
  // Every other street follows the ground (the Embo side, below the wall).
  const roads = levelled.map((r): Road => {
    if (r.part || WAYS[wayOf(r.id)] || r.z || r.points.every((p) => groundAt(terrain, p) === 0)) return r;
    const points = densify(r.points, LEVELS.step);
    const z = points.map((p) => round2(groundAt(terrain, p)));
    // Sampaguita Street starts up on 26th Street and runs down past the end of the wall.
    if (wayOf(r.id) === 'way/1065726171' || wayOf(r.id) === 'way/27260193') points.forEach((p, i) => { z[i] = round2(z[i] * between([-672, -735], p[1])); });
    if (r.cls === 'path' && z.some((v) => v < -0.5)) return r; // footways along the edge stay up on the street
    changed++;
    return z.some((v) => v !== 0) ? { ...r, points, z } : r;
  });
  return { roads, terrain, changed, closed: input.filter((r) => CLOSED.has(wayOf(r.id))).length };
}

/** Does p lie on (or within `room` of) one of these roads? */
const onRoads = (roads: Road[], p: Point, room: number) => roads.some((r) => r.points.some((a, i) => i > 0 && distanceToSegment(p, r.points[i - 1], a) < r.w / 2 + room));

/** The pieces of a footway that stay up on the streets. */
function outside(r: Road, ring: Ring): Road[] {
  const out: Point[][] = [[]];
  for (const p of densify(r.points, 3)) if (pointInRing(p, ring)) out.push([]); else out[out.length - 1].push(p);
  return out.filter((p) => p.length > 1).map((points, i) => ({ ...r, id: i ? `${r.id}~${i}` : r.id, points }));
}

/** Where C5's roads split and join, they run on through: no junction laid over them, no ends cut back for one. */
function openMerges(map: MapData): MapData {
  const nodes: Point[] = [];
  const free = new Map<string, [number, number]>();
  for (const m of findMerges(map.roads.filter((r) => r.part))) {
    const { points } = m.before;
    nodes.push(points[points.length - 1]);
    for (const r of [m.before, m.after, m.branch]) {
      const trim = free.get(r.id) ?? r.trim ?? [-1, -1];
      const ends = r === m.before || (r === m.branch && !m.splits);
      free.set(r.id, ends ? [trim[0], -1] : [-1, trim[1]]);
    }
  }
  const near = (ring: Ring) => nodes.some((n) => pointInRing(n, ring) || ring.some((p) => Math.hypot(p[0] - n[0], p[1] - n[1]) < 9));
  return { ...map, roads: map.roads.map((r) => (free.has(r.id) ? { ...r, trim: free.get(r.id)! } : r)), junctions: map.junctions.filter((j) => !near(j.ring)).map((j) => (map.roads.some((r) => r.part && [r.points[0], r.points[r.points.length - 1]].some((p) => pointInRing(p, j.ring))) ? { ...j, part: true as const } : j)) };
}

/**
 * Street furniture in and around the works: what the rules put along these roads goes (they
 * knew nothing of walls and parapets) and lamps on the parapets come instead; anything else on
 * lower ground stands on it.
 */
export function settleFurniture(input: MapData): MapData {
  const { terrain } = input;
  if (!terrain) return input;
  const map = openMerges(input);
  const works = map.roads.filter((r) => r.part);
  const clear = (p: Point) => !onRoads(works, p, 3.2);
  const dressing: Dressing[] = (map.dressing ?? []).filter((d) => clear(d.p)).map((d) => { const y = round2(groundAt(terrain, d.p)); return y ? { ...d, y } : d; });
  const drive = map.roads.filter((r) => r.cls !== 'path' && !r.scenery);
  const near = (r: Road, o: Road) => r.points.some((p) => o.points.some((q) => Math.abs(p[0] - q[0]) < 60 && Math.abs(p[1] - q[1]) < 60)) || o.points.length < 4;
  const others = new Map(works.map((r) => [r, drive.filter((o) => o !== r && near(r, o))]));
  /** A deck close enough over a lamp's foot that the lamp would stand into it. */
  const underDeck = (p: Point, z: number) => map.roads.some((r) => r.z && r.points.some((a, i) => i > 0 && Math.max(r.z![i - 1], r.z![i]) > z + 2 && Math.max(r.z![i - 1], r.z![i]) < z + 12 && distanceToSegment(p, r.points[i - 1], a) < r.w / 2 + 2.9));
  // Lamps: on the outer side of each road, arm over it, never where another road runs.
  const EVERY = 34;
  for (const r of works) {
    if (r.cls === 'service' || r.scenery || r.w < 6 || r.part === 'ramp') continue;
    let next = EVERY / 2;
    let at = 0;
    for (let i = 0; i + 1 < r.points.length; i++) {
      const [a, b] = [r.points[i], r.points[i + 1]];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (; next <= at + len; next += EVERY) {
        const t = (next - at) / len;
        const [ux, uy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
        const c: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const z = r.z ? r.z[i] + (r.z[i + 1] - r.z[i]) * t : 0;
        for (const side of [1, -1]) {
          const p: Point = [round2(c[0] + uy * (r.w / 2 + 0.62) * side), round2(c[1] - ux * (r.w / 2 + 0.62) * side)];
          if (onRoads(others.get(r)!, p, 0.4) || underDeck(p, z)) continue;
          if (map.playable && !pointInRing(p, map.playable)) continue;
          if (dressing.some((d) => d.k === 'streetlight' && Math.hypot(d.p[0] - p[0], d.p[1] - p[1]) < 15)) continue;
          dressing.push({ k: 'streetlight', p, rot: round2(Math.atan2(ux * side, -uy * side)), y: round2(z) || 0.001 });
          break;
        }
      }
      at += len;
    }
  }
  const loose = c5Works(map)?.loose;
  const outline = lowOutline(c5Stations(map), terrainBox(terrain));
  return {
    ...map,
    // The roof of the stop beside C5's lane and the bridge's sidewalk, mapped as a footbridge of its own: the slope and the bridge are built without them. Nor canopies on the lower ground, whose posts stand at street level.
    buildings: map.buildings.filter((b) => !LEFT_OUT.has(b.id) && !((b.minH ?? 0) > 0 && groundAt(terrain, b.rings[0][0]) < -0.5)),
    roads: map.roads.filter((r) => !LEFT_OUT.has(wayOf(r.id))).flatMap((r) => (r.cls === 'path' && !r.z && r.points.some((p) => pointInRing(p, outline)) ? outside(r, outline) : [r])),
    terrain: { ...terrain, outline },
    ...(loose?.length && { roadworks: loose }),
    dressing,
    trees: (map.trees ?? []).filter((q) => clear(q.p) && groundAt(terrain, q.p) === 0),
    fixtures: (map.fixtures ?? []).filter((q) => clear(q.p)),
    parked: (map.parked ?? []).filter((q) => clear(q.p)),
    // The works bring their own columns; the flyover's north end keeps the ones it had.
    pillars: (map.pillars ?? []).filter((q) => groundAt(terrain, q.p) === 0 && !onRoads(works, q.p, 1)),
    crossings: map.crossings.filter((c) => clear(c.c)),
    junctions: map.junctions.map((j) => (j.ring.some((p) => onRoads(works, p, -0.5)) ? { ...j, part: true as const } : j)),
  };
}

/** A line's points moved `d` to the right of the way it runs. */
export function offsetRight(points: Point[], d: number | ((p: Point) => number)): Point[] {
  return points.map((p, i) => {
    const [a, b] = [points[Math.max(0, i - 1)], points[Math.min(points.length - 1, i + 1)]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const k = typeof d === 'number' ? d : d(p);
    return [p[0] + ((b[1] - a[1]) / l) * k, p[1] - ((b[0] - a[0]) / l) * k];
  });
}
/** Several roads end to end as one line, in the order given. */
export function chain(roads: Road[], ways: string[]): Point[] {
  const out: Point[] = [];
  for (const w of ways) for (const r of roads.filter((q) => wayOf(q.id) === w)) for (const p of r.points) if (!out.length || Math.hypot(out[out.length - 1][0] - p[0], out[out.length - 1][1] - p[1]) > 0.5) out.push(p);
  return out;
}

const SB_LANE = ['way/814073109', 'way/628567770', 'way/35491533', 'way/35491534', 'way/97665004', 'way/35491535'];
const NB_SERVICE = ['way/984799393', 'way/918505400', 'way/222123744', 'way/1064367385', 'way/27494472'];

/** The ground around the cut: C5's level between BGC's edge and the service road's wall, a little lower behind the wall. */
export function buildTerrain(roads: Road[]): Terrain | undefined {
  const west = chain(roads, SB_LANE);
  const east = chain(roads, NB_SERVICE).filter((p) => p[1] < LEVELS.north[1] + 40);
  if (west.length < 2 || east.length < 2) return undefined;
  // West line runs south, east line runs north: together a ring around C5.
  // A bit past the wall itself, so the grid's slope between its cells lies behind it.
  const edge = offsetRight(west, 10.5);
  const wall = offsetRight(east, 0);
  const cut: Ring = [...edge, ...wall];
  const s = LEVELS.cell;
  const xs = [...edge, ...wall].map((p) => p[0]);
  const [x0, x1] = [Math.floor(Math.min(...xs) / s - 3) * s, Math.ceil((Math.max(...xs) + LEVELS.footBack) / s) * s];
  const [y0, y1] = [Math.floor(LEVELS.south[0] / s) * s, Math.ceil(LEVELS.north[1] / s) * s];
  const [nx, ny] = [(x1 - x0) / s + 1, (y1 - y0) / s + 1];
  const h: number[] = [];
  const toWall = (x: number, y: number) => {
    let best = Infinity;
    let side = 0;
    for (let i = 0; i + 1 < wall.length; i++) {
      const [a, b] = [wall[i], wall[i + 1]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
      if (d < best) { best = d; side = dy * (x - a[0]) - dx * (y - a[1]); }
    }
    return { d: best, right: side > 0 };
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const [x, y] = [x0 + i * s, y0 + j * s];
    const c = cutLevel(along([x, y]));
    let v = 0;
    if (c < 0) {
      if (pointInRing([x, y], cut)) v = c;
      else {
        const w = toWall(x, y);
        // Behind the wall, on the side away from C5.
        if (w.right && y > wall[0][1] && y < wall[wall.length - 1][1]) v = (c - LEVELS.foot * smooth(-c / 3)) * (1 - smooth((w.d - 20) / (LEVELS.footBack - 40)));
      }
    }
    h.push(round2(v));
  }
  return { x0, y0, s, nx, ny, h };
}

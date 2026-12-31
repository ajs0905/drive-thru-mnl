/**
 * The parks: only green that's mapped as a park, open to the sky and wide enough to read as one, with a clean edge and a
 * low curb. The curb is open where a mapped footpath comes in from the street, and a park whose paths lead from one
 * street to another has a way through a car fits on. Other green and all water inside the playable area goes.
 */
import type { Area, Building, Point, Road } from '../../src/map/types';
import { dist, simplify, type P } from '../../src/geometry/line';
import { distanceToSegment } from '../../src/geometry/polygon';
import { group } from './lay';
import type { Street } from './network';
import { area, both, close, cutLines, grow, Inside, lean, minus, stroke, union, type Rings, type surface } from './surface';

export const PARKS = {
  /** The least open ground (m2), and half the least width (m): narrower tails are cut off. */
  least: 500, half: 5,
  /** A strip narrower than twice this (m) between a park and the sidewalk belongs to the park. */
  strip: 2.5,
  /** Mapped grass this big (m2) stays as an empty lot, bare. */
  lot: 1200,
  /** An opening in the curb (m wide), at most `reach` m from a street's asphalt. */
  door: 5, reach: 9,
  /** The way through: its width, and half the free width it needs (m). */
  way: 3.4, room: 1.7,
  /** It may run this far (m) outside the grass, with at least this share of it in the park. */
  edge: 7, most: 0.6,
  /** What lies under a park reaches this far (m) in under its edge. */
  under: 0.15,
} as const;

const REAL = new Set(['recreation_ground', 'village_green']);
const isPark = (a: Area) => a.kind === 'park' && (!a.landuse || REAL.has(a.landuse));
const cm = (n: number) => Math.round(n * 100) / 100;
const points = (l: P[]) => l.map(([x, y]): Point => [cm(x), cm(y)]);
const turned = (r: P[], ccw: boolean) => (area([r]) > 0 === ccw ? r : [...r].reverse());
const foot = (rings: P[][]): Rings => union(rings.map((r, i) => turned(r, i === 0)));

export interface Door { p: P; street: string; park: number }
export interface Parks { areas: Area[]; lawns: Rings; curb: P[][]; /** The ground of the ways through, in one piece. */ paved: Rings; doors: Door[]; ways: Road[]; stats: { kept: number; gone: number; roofs: number; through: { id: string; streets: string; at: Point; long: number }[]; water: number } }

export function makeParks(input: { areas: Area[]; buildings: Building[]; roads: Road[]; playable: P[]; streets: Street[]; surface: ReturnType<typeof surface> }): Parks {
  const { surface: sf } = input;
  const play = foot([input.playable]);
  const stats: Parks['stats'] = { kept: 0, gone: 0, roofs: 0, through: [], water: 0 };
  const street = union(union(sf.all, sf.walk), sf.others);
  const houses = foot([]).concat(union(input.buildings.filter((b) => !b.scenery && (b.minH ?? 0) < 2.5).flatMap((b) => b.rings.map((r, i) => turned(r, i === 0)))));
  const plazas = union(input.areas.filter((a) => a.kind === 'plaza' || a.kind === 'parking').flatMap((a) => a.rings.map((r, i) => turned(r, i === 0))));
  const rest: Area[] = [];
  const parks: { id: string; rings: Rings }[] = [];
  let taken: Rings = [];
  const green = input.areas.filter(isPark).sort((a, b) => area(foot(b.rings)) - area(foot(a.rings)) || a.id.localeCompare(b.id));
  for (const a of [...input.areas.filter((e) => !isPark(e)), ...green]) {
    if ((a.kind !== 'park' && a.kind !== 'water') || !a.rings[0]?.length) { rest.push(a); continue; }
    const all = foot(a.rings);
    const inner = both(all, play);
    if (area(inner) < 1) { rest.push(a); continue; }
    // Past the edge it's scenery: left as it is.
    group(minus(all, play)).filter((q) => area(q) > 40).forEach((q, i) => rest.push({ ...a, id: `${a.id}~out${i || ''}`, rings: q.map(points) }));
    if (a.kind === 'water') { stats.water++; continue; }
    if (!isPark(a)) {
      if (area(inner) >= PARKS.lot) group(inner).filter((q) => area(q) >= PARKS.lot).forEach((q, i) => rest.push({ ...a, kind: 'landuse', id: i ? `${a.id}~${i}` : a.id, rings: q.map(points) }));
      stats.gone++;
      continue;
    }
    // Out to the sidewalk, then what's open to the sky, without its thin tails.
    const reach = both(minus(close(union(inner, both(street, grow(inner, 8))), PARKS.strip), street), union(grow(inner, 0.5), minus(grow(inner, PARKS.strip * 2), street)));
    const open = minus(minus(both(reach, play), union(houses, plazas)), taken);
    const big = both(grow(grow(open, -PARKS.half), PARKS.half), open);
    const kept = group(lean(big, 0.06)).filter((q) => area(q) >= PARKS.least);
    if (!kept.length) { stats.gone++; if (area(inner) >= PARKS.least && area(open) < area(inner) * 0.5) stats.roofs++; continue; }
    stats.kept++;
    kept.forEach((q, i) => parks.push({ id: i ? `${a.id}~${i}` : a.id, rings: q.filter((r, k) => !k || area([r]) < -14) }));
    taken = union(taken, kept.flat());
  }

  // Where the footpaths come in from a street.
  const paths = input.roads.filter((r) => r.cls === 'path' && !r.scenery && !r.z).map((r) => r.points as P[]);
  // Where a car fits: a round spot `room` m to each side finds a place that covers it.
  const free = new Inside(grow(grow(minus(grow(parks.flatMap((e) => e.rings), 14), houses), -PARKS.room), PARKS.room));
  const atWalk = new Inside(grow(street, 3));
  const named = (s: Street) => s.name ?? `#${s.id}`;
  const streets = input.streets.filter((s) => s.cls !== 'service');
  const at = (p: P) => { let best = { d: Infinity, name: '' }; for (const s of streets) { const d = s.line.find(p).d - Math.max(...s.parts.map((q) => q.w)) / 2; if (d < best.d) best = { d, name: named(s) }; } return best; };
  const doors: Door[] = [];
  const ways: Road[] = [];
  const areas: Area[] = [];
  parks.forEach(({ id, rings }, k) => {
    areas.push({ id, kind: 'park', rings: rings.map(points) });
    // The paths here as spots every 2 m, joined along the paths and where two meet.
    const spots: { p: P; to: number[] }[] = [];
    for (const l of cutLines(paths, grow(rings, PARKS.reach), true)) {
      let last = -1;
      l.forEach((q, i) => {
        const from = i ? l[i - 1] : q;
        const n = i ? Math.max(1, Math.ceil(dist(from, q) / 2)) : 1;
        for (let e = 1; e <= n; e++) { const j = spots.push({ p: [from[0] + ((q[0] - from[0]) * e) / n, from[1] + ((q[1] - from[1]) * e) / n], to: last < 0 ? [] : [last] }) - 1; if (last >= 0) spots[last].to.push(j); last = j; }
      });
    }
    for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) if (Math.abs(spots[i].p[0] - spots[j].p[0]) < 1.3 && dist(spots[i].p, spots[j].p) < 1.3) { spots[i].to.push(j); spots[j].to.push(i); }
    const inside = new Inside(rings);
    // A path along the edge still belongs to the park.
    const beside = new Inside(grow(rings, PARKS.edge));
    const own: (Door & { i: number })[] = [];
    spots.forEach((s, i) => {
      if (!beside.has(s.p) || !free.has(s.p)) return;
      // It comes in over the edge, or it ends right at the sidewalk.
      if (!(inside.has(s.p) && s.to.some((j) => !inside.has(spots[j].p))) && !(s.to.length < 2 && atWalk.has(s.p))) return;
      const near = at(s.p);
      if (near.d > PARKS.reach || own.some((o) => dist(o.p, s.p) < PARKS.door)) return;
      own.push({ p: s.p, street: near.name, park: k, i });
    });
    doors.push(...own.map(({ i: _i, ...d }) => d));
    // From one street to another, by the shortest way along the paths that a car fits on.
    const seen = new Set<string>();
    const pairs: { a: number; b: number; key: string; d: number; line: P[] }[] = [];
    for (const from of own) {
      const d = spots.map(() => Infinity); const prev = spots.map(() => -1); const done = new Set<number>();
      d[from.i] = 0;
      for (;;) {
        let u = -1;
        d.forEach((v, i) => { if (!done.has(i) && v < (u < 0 ? Infinity : d[u])) u = i; });
        if (u < 0) break;
        done.add(u);
        for (const v of spots[u].to) { const t = d[u] + dist(spots[u].p, spots[v].p); if (t < d[v] && beside.has(spots[v].p) && free.has(spots[v].p)) { d[v] = t; prev[v] = u; } }
      }
      for (const to of own) if (to.street !== from.street && to.i > from.i && d[to.i] < Infinity) {
        const line: P[] = []; for (let i = to.i; i >= 0; i = prev[i]) line.push(spots[i].p);
        pairs.push({ a: from.i, b: to.i, key: [from.street, to.street].sort().join(' / '), d: d[to.i], line });
      }
    }
    for (const w of pairs.sort((x, y) => x.d - y.d)) {
      if (seen.has(w.key) || w.d < 15 || w.line.filter((p) => inside.has(p)).length < w.line.length * PARKS.most) continue;
      seen.add(w.key);
      // On to the sidewalk at both ends.
      const tip = (list: P[]) => { const s = spots.find((q) => q.p === list[0]); const o = s?.to.map((j) => spots[j].p).find((p) => !beside.has(p)); return o ? [o, ...list] : list; };
      const line = simplify(tip(tip(w.line).reverse()), 0.15);
      ways.push({ id: `park/${id}/${seen.size}`, highway: 'footway', cls: 'path', w: PARKS.way, points: points(line) });
      const [a, b] = w.key.split(' / ');
      stats.through.push({ id, streets: `${a} to ${b}`, at: points([w.line[w.line.length >> 1]])[0], long: Math.round(w.d) });
    }
  });

  // The curb: round every park, but not along a house's wall, and open where a path comes in.
  const lawns = parks.flatMap((p) => p.rings);
  const gaps = union([...doors.map(({ p }) => Array.from({ length: 16 }, (_, i): P => [p[0] + (Math.cos((i / 8) * Math.PI) * PARKS.door) / 2, p[1] + (Math.sin((i / 8) * Math.PI) * PARKS.door) / 2])), ...grow(houses, 0.5)]);
  const curb = cutLines(lawns.map((r) => [...r, r[0]]), gaps).filter((l) => l.reduce((s, p, i) => (i ? s + dist(p, l[i - 1]) : 0), 0) > 2);
  // The ways through are one shape, and run on to the sidewalk.
  const onward = (l: P[]) => { const [a, b] = [l[0], l[Math.min(1, l.length - 1)]]; const d = dist(a, b) || 1; return [[a[0] + ((a[0] - b[0]) / d) * 5, a[1] + ((a[1] - b[1]) / d) * 5] as P, ...l]; };
  const paved = lean(minus(both(stroke(ways.map((w) => onward(onward(w.points as P[]).reverse())), PARKS.way), grow(lawns, PARKS.reach)), union(street, houses)), 0.04).filter((r) => Math.abs(area([r])) > 1);
  // Nothing else lies under a park: two flat shapes on one hill show through each other.
  const core = grow(lawns, -PARKS.under);
  const under = rest.flatMap((a): Area[] => {
    if (a.kind !== 'landuse' || !a.rings[0]?.length || a.id.includes('~out')) return [a];
    const all = foot(a.rings);
    const left = minus(all, core);
    return area(all) - area(left) < 0.5 ? [a] : group(left).filter((q) => area(q) > 2).map((q, i) => ({ ...a, id: i ? `${a.id}~p${i}` : a.id, rings: q.map(points) }));
  });
  return { areas: [...under, ...areas], lawns: core, curb, paved, doors, ways, stats };
}

/** How far a spot is from a line (m). */
export const off = (p: P, l: P[]) => l.slice(1).reduce((d, q, i) => Math.min(d, distanceToSegment(p, l[i], q)), Infinity);

/**
 * C5 by SM Aura in three dimensions: the road down in its cut with the walls, the hillside, the
 * covered lane, 26th Street's bridge, the flyover and one gap in the rail where the road is dug
 * up. Everything follows the map's own roads through the cross-sections of c5Frame.ts.
 */
import type { C5Part, MapData, Point, Road, Roadwork } from '../map/types';
import { Civil, rgb, seeded, thin, unit, type P2, type P3, type SweepOptions } from './civil';
import { Asphalt, c5Paint, drawnRoads, laneChains, MEDIAN, onLane, rightOf, type Lane } from './c5Lanes';
import { across, c5Stations, covered, eastEdge, groundSpans, lowOutline, lowStations, spanOf, westEdge, type Span, type Station } from './c5Frame';
import { findMerges, Line, lines, MERGE, type Merge } from './merges';
import { distanceToSegment, pointInRing } from './polygon';
import { groundAt, terrainBox } from './terrain';
import { cityFlyovers } from './cityFlyovers';
import earcut from 'earcut';
import { unpack } from '../map/streets';
import { STREET_Y } from './streets';
import { hillAt } from './hills';

/** Road surfaces lie this far over a road's `z`, as everywhere in the city (cityGeometry.ts ROAD_Y). */
const TOP = 0.2;
export const PARA = '#dcdad3';
export const STEEL = '#8f979c';
const POST = '#a4624f';
/** The city's sidewalk and level ground (scene/cityGeometry.ts PALETTE), for C5's own. */
const [WALK, LAND] = ['#cdc6b8', '#aaa79d'];
/** The curbs, a little lighter than the paving: like the city's own. */
const CURBS = '#ddd8cc';
/** Where along C5 the rail is out (m along the northbound side), and its length. */
export const GAP = { at: 332, long: 24 };

const round2 = (n: number) => Math.round(n * 100) / 100;
const smooth = (t: number) => { const q = Math.max(0, Math.min(1, t)); return q * q * (3 - 2 * q); };
const hash = (i: number, j: number) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
const noise = (x: number, y: number) => { const [i, j] = [Math.floor(x), Math.floor(y)]; const [f, g] = [smooth(x - i), smooth(y - j)]; return (hash(i, j) * (1 - f) + hash(i + 1, j) * f) * (1 - g) + (hash(i, j + 1) * (1 - f) + hash(i + 1, j + 1) * f) * g; };

/** A parapet, its traffic side to the left of the path: sloped foot, soft top edges, a lip over the wall. */
export const PARAPET: P2[] = [[0.1, -0.42], [0.1, -0.06], [0.03, 0], [0.03, 0.8], [-0.02, 0.88], [-0.27, 0.88], [-0.32, 0.82], [-0.36, 0.32], [-0.5, 0.1], [-0.5, -0.42]];
const flip = (p: P2[]): P2[] => p.map(([a, b]): P2 => [-a, b]);
/** What a car hits of a parapet, and of the barrier between C5's sides: plain sides facing the traffic, a little higher than they look, so a car leans on them instead of climbing over. */
const SOLID_PARAPET: P2[] = [[-0.34, 1.15], [-0.42, -0.4]];
const SOLID_JERSEY: P2[][] = [[[-0.12, 1.0], [-0.2, -0.1]], [[0.2, -0.1], [0.12, 1.0]]];
export const LOW_PARAPET: P2[] = [[0.06, -0.42], [0.06, 0.88], [-0.32, 0.88], [-0.42, -0.42]];
const LOW_CURB: P2[] = [[-0.2, -0.1], [-0.2, 0.13], [0.07, 0.13], [0.16, -0.1]];
const LOW_JERSEY: P2[] = [[-0.3, 0], [-0.07, 0.86], [0.07, 0.86], [0.3, 0]];
const parapetShape = () => (plain ? LOW_PARAPET : PARAPET);
const curbShape = () => (plain ? LOW_CURB : CURB);
/** What a wheel meets of a curb: a longer slope than the drawn one, as in the city (`LAND` in geometry/land.ts), so it rolls up. */
const SOLID_CURB: P2[] = [[-0.3, 0.13], [-0.11, 0.13], [0.26, -0.01]];
/** A curb along `line`, its road on the right. */
const kerb = (c: Civil, line: P3[], o: SweepOptions, flip = (p: P2[]) => p) => {
  c.sweep('slab', line, flip(curbShape()), o);
  c.solid('curb', () => c.sweep('slab', line, flip(SOLID_CURB)), 0, true);
};
const jerseyShape = () => (plain ? LOW_JERSEY : JERSEY);
const JERSEY: P2[] = [[-0.32, 0], [-0.32, 0.08], [-0.13, 0.32], [-0.085, 0.82], [-0.05, 0.86], [0.05, 0.86], [0.085, 0.82], [0.13, 0.32], [0.32, 0.08], [0.32, 0]];
/** A curb, its road to the right of the path. */
const CURB: P2[] = [[-0.2, -0.1], [-0.2, 0.13], [0.07, 0.13], [0.155, 0.01], [0.16, -0.1]];
export const GIRDER: P2[] = [[-4.75, 0.0], [-4.75, -0.28], [-2.75, -0.58], [-2.45, -0.7], [-1.95, -1.55], [-1.8, -1.62], [1.8, -1.62], [1.95, -1.55], [2.45, -0.7], [2.75, -0.58], [4.75, -0.28], [4.75, 0.0]];
const BEAM: P2[] = [[-0.42, -0.42], [-0.42, -0.55], [-0.13, -0.72], [-0.13, -1.32], [-0.34, -1.48], [-0.34, -1.68], [0.34, -1.68], [0.34, -1.48], [0.13, -1.32], [0.13, -0.72], [0.42, -0.55], [0.42, -0.42]];
const rect = (a: number, b: number, z0: number, z1: number): P2[] => [[a, z0], [a, z1], [b, z1], [b, z0]];

export interface WorksSign { key: 'arrow' | 'guide'; at: [P3, P3, P3, P3] }
export interface Works { civil: Civil; tufts: { p: P3; n: P3; s: number; dry: number }[]; signs: WorksSign[]; glows: [P3, P3, P3, P3][]; /** What stands loose where the road is dug up, for the map. */ loose: Roadwork[] }


/** Pieces of a line of stations where `f` gives something, each piece at least two long. */
function runs<T, Q = Station>(qs: Q[], f: (q: Q) => T | null): T[][] {
  const out: T[][] = [];
  let now: T[] = [];
  for (const q of qs) {
    const v = f(q);
    if (v !== null) now.push(v);
    else { if (now.length > 1) out.push(now); now = []; }
  }
  if (now.length > 1) out.push(now);
  return out;
}

function rail(c: Civil, line: P3[], up: number, down: [boolean, boolean]) {
  const path = thin(line);
  const { at } = Civil.frame(path);
  const long = at[at.length - 1];
  const spot = (d: number, h: number): P3 => { let k = 0; while (k < at.length - 2 && at[k + 1] < d) k++; const t = (d - at[k]) / (at[k + 1] - at[k] || 1); return [path[k][0] * (1 - t) + path[k + 1][0] * t, path[k][1] * (1 - t) + path[k + 1][1] * t, path[k][2] * (1 - t) + path[k + 1][2] * t + h]; };
  const [a, b] = [down[0] ? Math.min(RAIL_END.from, long / 2) : 0, long - (down[1] ? Math.min(RAIL_END.from, long / 2) : 0)];
  const ds = [a, ...at.filter((d) => d > a + 0.05 && d < b - 0.05), b];
  for (let i = 0; i + 1 < ds.length; i++) c.bar('paint', spot(ds[i], up), spot(ds[i + 1], up), 0.055, STEEL, 5);
  // Where the wall ends the pipe bends down into its top.
  for (const [on, s, dir] of [[down[0], a, -1], [down[1], b, 1]] as const) if (on) c.bar('paint', spot(s, up), spot(s + dir * RAIL_END.over, 0.82), 0.055, STEEL, 5);
  for (let d = a + 0.6; d < b; d += 2.6) c.bar('paint', spot(d, 0.84), spot(d, up), 0.045, STEEL, 4);
}
/** The rail on a wall that ends: it stops this far before the end and comes down over this much more (m). */
const RAIL_END = { from: 1.5, over: 0.7 };
/** The rail on every parapet: on from one piece of wall to the next, down into the concrete where the wall ends. */
/** `city`: where the city's own flyover takes over with its wall and rail: straight on to there. */
function rails(c: Civil, walls: P3[][], city: P3[]) {
  if (plain) return;
  const lines = walls.map((q) => { const { right } = Civil.frame(q); return q.map((p, i): P3 => [p[0] - right[i][0] * 0.15, p[1] - right[i][1] * 0.15, p[2]]); });
  const last = (l: P3[], e: number) => (e ? l[l.length - 1] : l[0]);
  lines.forEach((l, k) => {
    const near = [0, 1].map((e) => lines.flatMap((o, i) => (i === k ? [] : [0, 1].map((f) => last(o, f)))).filter((p) => Math.abs(p[2] - last(l, e)[2]) < 0.5 && Math.hypot(p[0] - last(l, e)[0], p[1] - last(l, e)[1]) < 0.75)[0]);
    const onto = [0, 1].map((e) => city.find((p) => Math.abs(p[2] - last(l, e)[2]) < 0.5 && Math.hypot(p[0] - last(l, e)[0], p[1] - last(l, e)[1]) < 0.8));
    // Meeting halfway, so both pipes end in one spot.
    const path = l.map((p): P3 => [...p]);
    for (const e of [0, 1]) if (onto[e]) { near[e] = onto[e]!; path[e ? path.length - 1 : 0] = [...onto[e]!]; }
    for (const e of [0, 1]) if (near[e]) { const p = last(path, e); const m = [0, 1, 2].map((i) => (p[i] + near[e][i]) / 2) as P3; if (e) path.push(m); else path.unshift(m); }
    rail(c, path, 1.14, [!near[0], !near[1]]);
  });
}

/** A round column with a cap that widens toward the deck. `along` is the cap's angle on the map. */
export function pier(c: Civil, x: number, y: number, z0: number, top: number, r: number, along: number, half: number, deep = 1.4) {
  const n = plain ? 8 : 14;
  c.loft('cast', [c.ring(x, y, z0 - 0.3, r * 1.6, n), c.ring(x, y, z0 + 0.35, r * 1.6, n), c.ring(x, y, z0 + 0.45, r * 1.5, n)], '#d2d0c8');
  c.loft('cast', [c.ring(x, y, z0 + 0.3, r, n), c.ring(x, y, top - 1.2, r, n)], '#e2e0d8', false, false, true);
  c.solid('post', () => c.loft('cast', [c.ring(x, y, z0 - 0.3, r * 1.25, 8), c.ring(x, y, top - 1, r * 1.25, 8)], '#ffffff', false), 0, true);
  const [u, v]: [P2, P2] = [[Math.cos(along), Math.sin(along)], [-Math.sin(along), Math.cos(along)]];
  const p = (s: number, t: number, z: number): P3 => [x + u[0] * s + v[0] * t, y + u[1] * s + v[1] * t, z];
  const e = deep / 2;
  const prof: P2[] = [[-half, top], [-half, top - 0.55], [-r * 1.1, top - 1.35], [r * 1.1, top - 1.35], [half, top - 0.55], [half, top]];
  prof.forEach((a, i) => { const b = prof[(i + 1) % prof.length]; c.quad('cast', p(a[0], -e, a[1]), p(b[0], -e, b[1]), p(b[0], e, b[1]), p(a[0], e, a[1]), [[a[0], a[1]], [b[0], b[1]], [b[0], b[1] + deep], [a[0], a[1] + deep]], rgb('#e2e0d8')); });
  for (const s of [-e, e]) for (let i = 1; i + 1 < prof.length; i++) c.tri('cast', [prof[0], prof[i], prof[i + 1]].map((q) => p(q[0], s, q[1])) as [P3, P3, P3], [prof[0], prof[i], prof[i + 1]] as [P2, P2, P2], rgb('#e2e0d8'));
}

/** Built once per map: the renderer and the physics share it. `lite` (Low): the same shapes with plain profiles, without rails, stones and grass. What's solid is the same in both, so the physics takes whichever is there. */
const built = new WeakMap<object, { full?: Works | null; lite?: Works | null }>();
export function c5Works(map: MapData, lite?: boolean): Works | null {
  let has = built.get(map.roads);
  if (!has) built.set(map.roads, (has = {}));
  if (lite === undefined) return has.full ?? has.lite ?? (has.lite = build(map, true));
  return lite ? (has.lite ??= build(map, true)) : (has.full ??= build(map, false));
}
/** What looks straight down only gets the warm light off the ground: tinted against it, so concrete stays gray from below. */
function undersides(c: Civil) {
  const b = c.bufs.get('cast');
  if (b) for (let i = 0; i < b.n.length; i += 3) { const t = Math.max(0, -b.n[i + 1]) ** 1.6; b.c[i] *= 1 + 0.5 * t; b.c[i + 1] *= 1 + 1.1 * t; b.c[i + 2] *= 1 + 2.7 * t; }
}
/** The version being built. */
let plain = false;

function build(map: MapData, lite: boolean): Works | null {
  plain = lite;
  const all = c5Stations(map);
  const low = lowStations(all);
  smoothRoof(low);
  if (low.length < 3 || !map.terrain) {
    // A city without C5 still has its flyovers.
    if (!map.streets || !map.roads.some((r) => r.z && !r.part && r.cls !== 'path')) return null;
    const c = new Civil();
    if (lite) c.tolerance = 0.09;
    cityFlyovers(c, map, lite);
    planted(c, map);
    undersides(c);
    return { civil: c, tufts: [], signs: [], glows: [], loose: [] };
  }
  const { terrain } = map;
  const c = new Civil();
  if (lite) c.tolerance = 0.09;
  const signs: WorksSign[] = [];
  const glows: Works['glows'] = [];
  const loose: Roadwork[] = [];
  const { roads: every, pairs: twins } = drawnRoads(map);
  const parts = every.filter((r) => r.part);
  const near = every.filter((r) => r.cls !== 'path' && !r.part && !r.scenery && r.points.some((p) => { const b = terrainBox(terrain); return p[0] > b.minX && p[0] < b.maxX && p[1] > b.minY && p[1] < b.maxY; }));
  const P = (q: Station, o: number, z: number): P3 => [...across(q, o), z + TOP];

  /** Does another road run through here at about this height? Then no curb or parapet stands there. */
  const asphalt = new Asphalt([...parts, ...near]);
  const open = (p: P3, except: C5Part[], room = 0.9, tall = 1.1) => asphalt.under([p[0], p[1]], p[2] - TOP, -room, (r) => !!r.part && except.includes(r.part), tall);
  /** Where the covered lane's edge meets a side of the bridge the two walls are one, in a curve (`weldsOf`). */
  const seams = weldsOf(laneChains(parts, every), low);
  const welded = (p: P3) => seams.some((w) => Math.abs(w.corner[2] - p[2]) < 1 && pointInRing([p[0], p[1]], w.ring));
  /** The pieces of a path that no other road runs through. */
  const clear = (path: P3[], except: C5Part[], room?: number, tall?: number, turned?: (p: P3) => boolean): P3[][] => {
    const out: P3[][] = [];
    let now: P3[] = [];
    // Every meter, so a short gap between two roads gets its wall too.
    const fineP = path.flatMap((p, i): P3[] => { if (!i) return [p]; const q = path[i - 1]; const n = Math.max(1, Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]))); return Array.from({ length: n }, (_, k) => [0, 1, 2].map((e) => q[e] + ((p[e] - q[e]) * (k + 1)) / n) as P3); });
    for (const p of fineP) if (open(p, except, room, tall) || turned?.(p) || welded(p)) { if (now.length > 1) out.push(now); now = []; } else now.push(p);
    if (now.length > 1) out.push(now);
    return out;
  };
  /** A parapet with its rail; traffic on the left of the way the path runs. */
  const guards: P3[][] = [];
  const guard = (q: P3[], rails = true) => { guards.push(q); c.sweep('cast', q, parapetShape(), { closed: plain ? 'under' : true, color: PARA }); c.solid('rail', () => c.sweep('cast', q, SOLID_PARAPET), 0, true); if (rails) railed.push(q); };
  const railed: P3[][] = [];
  const parapet = (path: P3[], except: C5Part[], rails = true) => { const climbs = except.length === 1 && except[0] === 'flyover'; for (const q of clear(path, except, undefined, climbs ? STEP : undefined)) if (Civil.frame(q).at[q.length - 1] > 3.6) guard(q, rails); };
  /** A curb; its road on the right of the path. */
  const cityCurbs = (map.streets?.curb ?? []).flatMap((l) => { const p = unpack(l) as Point[]; if (p.length < 2 || Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 0.05) return []; return [[p[0], p[1]], [p[p.length - 1], p[p.length - 2]]].map(([e, i], k): Point => { const m = (Math.hypot(e[0] - i[0], e[1] - i[1]) || 1) * (k ? 1 : -1); return [e[0] + ((e[1] - i[1]) / m) * 0.16, e[1] - ((e[0] - i[0]) / m) * 0.16]; }); });
  /** Where it takes over from a curb of the city's: over to that one's very end, so no step shows. */
  const meets = (q: P3[]): P3[] => {
    let p = q;
    for (const end of [0, 1]) {
      const l = end ? p.slice().reverse() : p;
      const to = Math.abs(l[0][2] - TOP) > 0.12 || l.length < 2 ? undefined : cityCurbs.map((e) => ({ e, d: Math.hypot(e[0] - l[0][0], e[1] - l[0][1]) })).filter((e) => e.d < 1).sort((a, b) => a.d - b.d)[0];
      if (!to) continue;
      const long = Civil.frame(l).at;
      if (long[long.length - 1] < 2) continue;
      const m = Math.hypot(l[1][0] - l[0][0], l[1][1] - l[0][1]) || 1;
      const u: Point = [(l[1][0] - l[0][0]) / m, (l[1][1] - l[0][1]) / m];
      const n = easeOnto(l, to.e, u, 6);
      p = end ? n.slice().reverse() : n;
    }
    return p;
  };
  /** Where one of ours runs over one of the city's for a while: right on it, so there aren't two edges side by side. */
  const cityLines = (map.streets?.curb ?? []).map((l) => { const p = unpack(l) as Point[]; return p.map((q, i): Point => { const [a, b] = [p[Math.max(0, i - 1)], p[Math.min(p.length - 1, i + 1)]]; const m = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [q[0] + ((b[1] - a[1]) / m) * 0.16, q[1] - ((b[0] - a[0]) / m) * 0.16]; }); });
  const ontoCurb = (path: P3[]): P3[] => {
    const [xs, ys] = [path.map((q) => q[0]), path.map((q) => q[1])];
    const near = cityLines.filter((l) => l.some((q) => q[0] > Math.min(...xs) - 9 && q[0] < Math.max(...xs) + 9 && q[1] > Math.min(...ys) - 9 && q[1] < Math.max(...ys) + 9));
    if (!near.length) return path;
    const p = short(path, 0.4);
    let by = p.map((q): Point => {
      let best: { d: number; v: Point } = { d: 0.3, v: [0, 0] };
      for (const l of near) for (let i = 1; i < l.length; i++) {
        const [dx, dy] = [l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]];
        const t = ((q[0] - l[i - 1][0]) * dx + (q[1] - l[i - 1][1]) * dy) / (dx * dx + dy * dy || 1);
        if (t < -0.02 || t > 1.02) continue;
        const v: Point = [l[i - 1][0] + dx * t - q[0], l[i - 1][1] + dy * t - q[1]];
        const d = Math.hypot(...v);
        if (d < best.d) best = { d, v };
      }
      return best.v;
    });
    if (!by.some((v) => v[0] || v[1])) return path;
    const on = by.map((v) => !!(v[0] || v[1]));
    for (let k = 0; k < 10; k++) by = by.map((v, i) => (on[i] || !i || i === by.length - 1 ? v : [(by[i - 1][0] + by[i + 1][0]) / 2, (by[i - 1][1] + by[i + 1][1]) / 2]));
    return thin(p.map((q, i): P3 => [q[0] + by[i][0], q[1] + by[i][1], q[2] - (on[i] ? 0.003 : 0)]), 0.006);
  };
  /** Where that takes it in from our asphalt's edge: asphalt in the gap. */
  const fillUp = (was: P3[], now: P3[]) => {
    if (was === now) return;
    const fine = short(was, 0.5);
    const gap = now.map((p, i): [P3, P3] | null => {
      const [a, b] = [now[Math.max(0, i - 1)], now[Math.min(now.length - 1, i + 1)]];
      const m = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const n: Point = [(b[1] - a[1]) / m, -(b[0] - a[0]) / m];
      const q = fine.reduce((x, y) => (Math.hypot(y[0] - p[0], y[1] - p[1]) < Math.hypot(x[0] - p[0], x[1] - p[1]) ? y : x));
      const out = (q[0] - p[0]) * n[0] + (q[1] - p[1]) * n[1];
      return out > 0.004 ? [[p[0] + n[0] * 0.02, p[1] + n[1] * 0.02, p[2] - 0.004], [p[0] + n[0] * (out + 0.3), p[1] + n[1] * (out + 0.3), p[2] - 0.004]] : null;
    });
    for (const t of runs(gap, (g: [P3, P3] | null) => g)) if (t.length > 1) c.solid('road', () => c.strip('tar', t.map((g) => g[0]), t.map((g) => g[1])), -0.004);
  };
  const curb = (path: P3[], except: C5Part[]) => { for (const q of clear(path, except, 0.1).map((e) => { const n = meets(e); fillUp(e, n); return n; })) kerb(c, q, { closed: plain ? 'under' : true, color: CURBS }); };

  const joins = findMerges(parts).map((m) => joint(m, parts)).filter((j) => j !== null);
  const chains = laneChains(parts, every);
  const cutBack = roads(c, map, chains, parts, joins);
  const taken: P3[][] = [];
  // Where the city's own sidewalk already starts between the two (level with the streets, outside the cut).
  const walks = [...(map.streets?.walk ?? []), ...(map.streets?.green ?? [])].map((q) => { const rings = q.map((r) => unpack(r)); const [xs, ys] = [rings[0].map((p) => p[0]), rings[0].map((p) => p[1])]; return { rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }; });
  const island = (p: Point) => walks.some(({ rings, box }) => p[0] > box[0] && p[0] < box[2] && p[1] > box[1] && p[1] < box[3] && pointInRing(p, rings[0]) && !rings.slice(1).some((h) => pointInRing(p, h)));
  gored = [];
  for (const j of joins) gore(c, j, taken, island);
  /** Two roads that split or join here: paint between them until there's room for a curb. */
  const merging = (a: C5Part, b: C5Part) => twins.some((t) => t.some((r) => r.part === a) && t.some((r) => r.part === b)) || joins.some(({ m }) => { const q = [m.before.part, m.after.part]; return (q.includes(a) && m.branch.part === b) || (q.includes(b) && m.branch.part === a); });
  /** Is this spot in the painted wedge of a split or a merge? */
  const wedge = joins.map((j) => j.at.filter((e) => e.d <= j.d1 + 3).map((e) => j.main.point(e.u, ((j.wm + e.o - j.wb) / 2) * j.side)));
  const painted = (p: Point) => wedge.some((w) => w.some((e) => Math.hypot(e[0] - p[0], e[1] - p[1]) < 3));
  // Plain asphalt under the service road where it's wider than its lanes.
  for (const t of runs(low, (q) => { const x = spanOf(q, 'service'); return x ? { q, x } : null; })) c.solid('road', () => c.strip('tar', t.map(({ q, x }) => P(q, x.b + 0.1, x.z - 0.02)), t.map(({ q, x }) => P(q, x.a - 0.1, x.z - 0.02))), -0.02);

  const round = corners(c, chains, asphalt);
  // Where the road down to Pembo leaves: the walls beside both roads stop for its round corners, which bring their own.
  const turns = round.filter(({ corner }) => asphalt.under([corner[0], corner[1]], corner[2], -0.5, (r) => r.part !== 'lower')).map(({ arc, corner }) => { const n = outward(arc, corner); const m = n[n.length >> 1]; return { z: corner[2] + TOP, ring: [[corner[0] - m[0], corner[1] - m[1]], ...arc.map((p, i) => [p[0] + n[i][0] * 1.4, p[1] + n[i][1] * 1.4])] as Point[] }; });
  const turning = (p: P3) => turns.some((t) => Math.abs(t.z - p[2]) < 2 && pointInRing([p[0], p[1]], t.ring));
  // --- The outer edges. West: BGC's street level over a wall. East: the service road's wall, the Embo side below.
  for (const w of runs(low, (q) => q)) {
    const first = (q: Station) => groundSpans(q).reduce((m, x) => (x.a < m.a ? x : m));
    // Not where another road leaves it level with the streets: that one's asphalt lies there.
    const inWedge = (q: Station) => { const p = across(q, first(q).a - 0.5); return first(q).part === 'lane' && joins.some((j) => j.m.branch.part === 'ramp' && j.at.some((e) => e.d <= j.d1 && Math.hypot(...(j.main.point(e.u, ((j.wm + e.o - j.wb) / 2) * j.side).map((x, i) => x - p[i]) as P2)) < 2.2)); };
    const beside = (q: Station) => { if (inWedge(q)) return true; const r = spanOf(q, 'ramp'); return !!r && r !== first(q) && r.z > -0.05 && r.b > westEdge(q) - 0.3 && r.a < westEdge(q) + 0.2; };
    // Level with the streets it's a curb and the sidewalk behind it like anywhere else, open where a street comes in; lower down the wall's foot.
    const flat = (q: Station) => Math.abs(first(q).z) < 0.12;
    const mouth = (q: Station) => asphalt.under(across(q, first(q).a - 0.7), first(q).z, -0.15, (r) => r === first(q).road || (!!r.part && r.part === first(q).part));
    for (const t of runs(w, (q) => (flat(q) && !beside(q) ? q : null))) c.solid('road', () => c.strip('tar', t.map((q) => P(q, first(q).a + 0.1, first(q).z - 0.06)), t.map((q) => P(q, westEdge(q) - 0.15, first(q).z - 0.06))), -0.06);
    for (const t of runs(w, (q) => (flat(q) && !beside(q) && !mouth(q) ? q : null))) {
      kerb(c, t.map((q) => P(q, first(q).a - 0.16, first(q).z)), { closed: plain ? 'under' : true, color: CURBS });
      c.solid('curb', () => c.strip('slab', t.map((q) => P(q, first(q).a - 0.28, first(q).z + 0.12)), t.map((q) => P(q, westEdge(q) - 0.15, first(q).z + 0.12)), { color: WALK }));
    }
    for (const t of runs(w, (q) => (beside(q) || flat(q) ? null : q))) c.solid('road', () => c.strip('cast', t.map((q) => P(q, first(q).a + 0.1, first(q).z - 0.01)), t.map((q) => P(q, westEdge(q) - 0.15, first(q).z + 0.09)), { color: '#cfcdc4' }));
    for (const run of runs(w, (q) => (first(q).z < -0.1 ? q : null))) {
      const face = run.map((q) => ({ q, o: westEdge(q), z: first(q).z }));
      // Where another road starts between BGC and the lane, the wall runs on behind the lane, up to that road's own.
      const [i, j] = [low.indexOf(run[0]), low.indexOf(run[run.length - 1])];
      for (const [k, part, end] of [[i - 1, first(run[0]).part, 0], [j + 1, first(run[run.length - 1]).part, 1]] as const) { const x = low[k] && spanOf(low[k], part); if (!x || x.z > -0.25) continue; const beside = groundSpans(low[k]).filter((s) => s.b <= x.a + 0.1).pop(); const e = { q: low[k], o: beside ? beside.b + Math.max(0.15, Math.min(0.6, x.a - beside.b - 0.1)) : x.a - 0.5, z: x.z }; if (end) face.push(e); else face.unshift(e); }
      c.solid('wall', () => c.strip('wall', face.map((e) => P(e.q, e.o, e.z - 0.2)), face.map((e) => P(e.q, e.o, -0.2)), { fit: true, color: '#ebe7dd' }));
      // From right where the lid ends, so it meets the wall across the mouth.
      const top = run.filter((q, i) => first(q).z < -0.1 && (!covered(q) || (run[i + 1] && !covered(run[i + 1]))));
      for (const t of runs(run, (q) => (top.includes(q) ? P(q, westEdge(q), 0) : null))) parapet(t, first(run[0]).part === 'ramp' ? ['ramp', 'lane'] : ['lane']);
    }
  }
  const lastOf = (q: Station) => groundSpans(q).reduce((m, x) => (x.b > m.b ? x : m));
  const below = (q: Station) => groundAt(terrain, across(q, eastEdge(q) + 9)) - 0.12;
  for (const run of runs(low, (q) => q)) {
    const wall = runs(run, (q) => (lastOf(q).z - below(q) > 0.35 ? q : null));
    for (const w of wall) {
      const mouth = (q: Station) => open(P(q, eastEdge(q), lastOf(q).z), [lastOf(q).part, 'bridge'], 0.3);
      c.strip('wall', w.map((q) => P(q, eastEdge(q) + 0.42, below(q) - 0.4)), w.map((q) => P(q, eastEdge(q), lastOf(q).z - 0.3)), { fit: true });
      for (const q of clear(w.map((e) => P(e, eastEdge(e), lastOf(e).z)), [lastOf(w[0]).part, 'bridge'], undefined, undefined, turning)) guard(q);
      // The edge of the drivable area up here: nothing drawn, as along the rest of it (geometry/collision.ts).
      for (const t of runs(w, (q) => (asphalt.under(across(q, eastEdge(q) + 1), lastOf(q).z, 0.3, (r) => r.part !== 'lower') ? null : q))) c.solid('wall', () => c.strip('cast', t.map((q) => P(q, eastEdge(q), lastOf(q).z - 0.5)), t.map((q) => P(q, eastEdge(q), lastOf(q).z + 30))), 0, true);
      for (const t of runs(w, (q) => (mouth(q) ? null : q))) c.sweep('cast', t.map((q) => P(q, eastEdge(q) + 1.6, below(q))), [[-0.3, 0], [-0.3, 0.12], [-0.25, 0.15], [0.25, 0.15], [0.3, 0.12], [0.3, 0]], { closed: true, color: '#cfccc2' });
    }
    // The ground from the wall outward.
    // Where it's level with the street there's no wall: a curb and a sidewalk, as along the city's.
    for (const t of runs(run, (q) => (wall.some((w) => w.includes(q) && w.length > 1 && w.indexOf(q) > 0 && w.indexOf(q) < w.length - 1) ? null : q))) {
      for (const l of clear(t.map((q) => P(q, eastEdge(q) - 0.44, lastOf(q).z)).reverse(), [lastOf(t[0]).part, 'bridge'], -0.2)) kerb(c, l, { closed: plain ? 'under' : true, color: CURBS });
      c.solid('curb', () => c.strip('slab', t.map((q) => P(q, eastEdge(q) + 3.2, lastOf(q).z + 0.12)), t.map((q) => P(q, eastEdge(q) - 0.4, lastOf(q).z + 0.12)), { color: WALK }));
      c.strip('slab', t.map((q) => P(q, eastEdge(q) + 3.7, below(q) - 0.2)), t.map((q) => P(q, eastEdge(q) + 3.2, lastOf(q).z + 0.12)), { color: LAND });
    }
    // On past both ends, in under the city's land.
    for (const [q, on] of [[run[0], -6], [run[run.length - 1], 6]] as const) { const g = (o: number, d: number): P3 => { const [x, y] = across(q, o); return [x - q.n[1] * d, y + q.n[0] * d, Math.min(0, groundAt(terrain, [x, y])) - 0.2 + TOP]; }; const [a, b] = [[g(eastEdge(q) + 14, 0), g(eastEdge(q) + 14, on)], [g(eastEdge(q) - 0.2, 0), g(eastEdge(q) - 0.2, on)]]; c.strip('slab', on > 0 ? a : a.reverse(), on > 0 ? b : b.reverse(), { color: LAND }); }
    c.strip('slab', run.map((q) => P(q, eastEdge(q) + 14, Math.min(0, groundAt(terrain, across(q, eastEdge(q) + 14))) - 0.12)), run.map((q) => P(q, eastEdge(q) - 0.2, Math.min(lastOf(q).z - 0.05, below(q)))), { color: LAND, rows: lite ? 1 : 3 });
  }

  // --- Under everything: earth, so no gap between two pieces shows the sky.
  c.solid('road', () => c.strip('grass', low.map((q) => P(q, eastEdge(q), Math.min(...q.spans.map((x) => x.z)) - 0.45)), low.map((q) => P(q, westEdge(q), Math.min(...q.spans.map((x) => x.z)) - 0.45)), { soil: 1, rows: 4 }));

  // --- Between two roads.
  const pairs = new Map<string, { q: Station; l: Span; r: Span }[][]>();
  let before = new Map<string, number>();
  /** The pairs at the last station: a new pair beside the same road starts where the old one stopped. */
  let last: Pair[] = [];
  for (const q of low) {
    const g = groundSpans(q);
    const now = new Map<string, number>();
    const kind = (l: Span, r: Span) => (r.part === 'service' && r.z - l.z > 0.9 ? 'hill' : Math.abs(r.z - l.z) < 0.9 ? 'level' : r.z > l.z ? 'up' : 'down');
    for (let i = 0; i + 1 < g.length; i++) {
      const [l, r] = [g[i], g[i + 1]];
      // The slope up to the service road; once that's nearly down again, a strip like between any two roads.
      const hill = r.part === 'service' && r.z - l.z > 0.9;
      const key = `${l.part}|${r.part}${hill ? '|hill' : ''}`;
      const level = Math.abs(g[i + 1].z - g[i].z) < 0.4;
      if (g[i + 1].a - g[i].b < (level && merging(g[i].part, g[i + 1].part) ? (painted(across(q, (g[i].b + g[i + 1].a) / 2)) ? MERGE.nose : 1) : Math.max(Math.abs(g[i].z), Math.abs(g[i + 1].z)) < 0.1 ? 0.5 : 0.12) && key !== 'sb|nb') continue;
      // Which side is higher; where that changes a new piece starts.
      const up = Math.abs(g[i + 1].z - g[i].z) < 0.05 ? before.get(key) ?? 0 : Math.sign(g[i + 1].z - g[i].z);
      now.set(key, up);
      const list = pairs.get(key) ?? [];
      if (!before.has(key) || (before.get(key) !== up && before.get(key) !== 0)) list.push(r.part === 'service' && last.some((e) => e.l.part === l.part && e.r.part === r.part) ? last.filter((e) => e.r.part === r.part) : !hill && !(level && merging(l.part, r.part)) ? last.filter((e) => (e.l.part === l.part || e.r.part === r.part) && kind(e.l, e.r) === kind(l, r)).slice(0, 1) : []);
      list[list.length - 1].push({ q, l: g[i], r: g[i + 1] });
      pairs.set(key, list);
    }
    before = now;
    last = g.slice(1).map((r, i) => ({ q, l: g[i], r }));
  }
  // Where a strip of grass stops short of the next thing it gets a proper end, not a straight cut.
  const stops: { p: P3; key: string }[] = [];
  for (const [key, list] of pairs) if (key !== 'sb|nb') for (const run of list) if (run.length > 1) for (const e of [run[0], run[run.length - 1]]) stops.push({ p: P(e.q, (e.l.b + e.r.a) / 2, Math.min(e.l.z, e.r.z)), key: `${key} ${run[0].q.s}` });
  const planting = greenAt(map);
  /** Does the city's own grass go on where one of these ends? */
  const goesOn = (run: { q: Station; l: Span; r: Span }[], k: number) => { const { q, l, r } = run[k]; const [a, b] = [across(q, (l.b + r.a) / 2), run[k ? k - 1 : 1]]; const e = across(b.q, (b.l.b + b.r.a) / 2); const m = Math.hypot(a[0] - e[0], a[1] - e[1]) || 1; return [1, 2, 3].some((d) => planting([a[0] + ((a[0] - e[0]) / m) * d, a[1] + ((a[1] - e[1]) / m) * d])); };
  const stopsHere = (key: string, run: { q: Station; l: Span; r: Span }[], k: number, wide: number) => {
    if (goesOn(run, k)) return false;
    const { q, l, r } = run[k];
    const p = P(q, (l.b + r.a) / 2, Math.min(l.z, r.z));
    return wide > 2 && wide < 12 && !covered(q) && !underBridge(q) && !stops.some((o) => o.key !== `${key} ${run[0].q.s}` && Math.hypot(o.p[0] - p[0], o.p[1] - p[1]) < 7);
  };
  const waiting: { key: string; l: P3; r: P3; q: Station }[] = [];
  const bridged = (key: string, l: P3, r: P3, q: Station): boolean => {
    if (covered(q) || underBridge(q)) return false;
    const m = (a: P3, b: P3) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const near = [...pairs].some(([k, list]) => k !== 'sb|nb' && !k.endsWith('hill') && list.some((o) => o.length > 1 && `${k} ${o[0].q.s}` !== key && Math.max(...o.map((e) => Math.abs(e.l.z - e.r.z))) < (k.endsWith('service') ? 1.3 : 0.4) && [o[0], o[o.length - 1]].some((e) => { const [a, b] = [P(e.q, e.l.b, e.l.z), P(e.q, e.r.a, e.r.z)]; return m(a, l) < 6 && m(b, r) < 6 && Math.abs(m(a, b) - m(l, r)) < 1.5; })));
    if (!near) return false;
    const o = waiting.find((e) => e.key !== key && m(e.l, l) < 6 && m(e.r, r) < 6);
    if (!o) { waiting.push({ key, l, r, q }); return true; }
    const [a, b] = o.q.s < q.s ? [o, { l, r }] : [{ l, r }, o];
    const inn = (p: P3, t: P3, d: number, up: number): P3 => { const g = m(p, t) || 1; return [p[0] + ((t[0] - p[0]) / g) * d, p[1] + ((t[1] - p[1]) / g) * d, p[2] + up]; };
    const both = [...key.split(/[| ]/), ...(o.key.split(/[| ]/))] as C5Part[];
    curb([inn(b.l, b.r, 0.16, 0), inn(a.l, a.r, 0.16, 0)], both); curb([inn(a.r, a.l, 0.16, 0), inn(b.r, b.l, 0.16, 0)], both);
    c.solid('curb', () => c.sheet('grass', 1, 2, (i, j) => { const [p, t] = i ? [b.l, b.r] : [a.l, a.r]; return inn(p, t, 0.2 + (m(p, t) - 0.4) * (j / 2), 0.12); }, () => 0.1));
    return true;
  };
  const hills: { q: Station; l: Span; r: Span }[][] = [];
  for (const [key, list] of pairs) for (const run of list) {
    if (run.length < 2) continue;
    const [lp, rp] = key.split('|') as [C5Part, C5Part];
    const both = [lp, rp];
    const L = (k: number, d = 0, z = 0) => P(run[k].q, run[k].l.b + d, run[k].l.z + z);
    const R = (k: number, d = 0, z = 0) => P(run[k].q, run[k].r.a - d, run[k].r.z + z);
    const ks = run.map((_, k) => k);
    const back = [...ks].reverse();
    if (key === 'sb|nb' || (rp === 'nb' && lp === 'sb')) {
      // Where the map has the two sides touching, the strip still takes its meter and a half.
      const mid = (k: number) => (run[k].l.b + run[k].r.a) / 2;
      const half = (k: number) => Math.max(0.72, (run[k].r.a - run[k].l.b) / 2);
      const M = (k: number, d: number, z: number) => P(run[k].q, mid(k) + d, (run[k].l.z + run[k].r.z) / 2 + z);
      curb(back.map((k) => M(k, 0.16 - half(k), 0)), both); curb(ks.map((k) => M(k, half(k) - 0.16, 0)), both);
      // Grass between its curbs, the wall in the middle of it.
      c.solid('curb', () => c.strip('grass', ks.map((k) => M(k, half(k) - 0.28, 0.12)), ks.map((k) => M(k, 0.28 - half(k), 0.12)), { soil: 0.12 }));
      c.solid('rail', () => SOLID_JERSEY.forEach((p) => c.sweep('cast', ks.map((k) => M(k, 0, 0.12)), p)), 0, true);
      c.sweep('cast', ks.map((k) => M(k, 0, 0.12)), jerseyShape(), { closed: plain ? 'under' : true, color: '#e6e4dc' });
      continue;
    }
    if (key.endsWith('hill')) { hills.push(run); continue; }
    const steep = Math.max(...run.map((x) => Math.abs(x.r.z - x.l.z)));
    if (steep < 0.4 || (rp === 'service' && steep < 1.3)) {
      // A strip between two roads at the same level: paved under the covered lane's roof, grass outside.
      // With a round end where the two roads split or join: one curb all the way, no joints in it.
      const wideAt = (k: number) => run[k].r.a - run[k].l.b;
      const onTo = (k: number) => bridged(`${key} ${run[0].q.s}`, L(k), R(k), run[k].q);
      const round = ([[0, -1], [run.length - 1, 1]] as const).map(([k, on]) => !onTo(k) && merging(lp, rp) && wideAt(k) < 6 ? nose(c, L(k, 0.16), R(k, 0.16), [-run[k].q.n[1] * on, run[k].q.n[0] * on], !covered(run[k].q)) : null);
      const [rights, lefts] = [ks.map((k) => R(k, 0.16)), back.map((k) => L(k, 0.16))];
      if (round[1]) curb([...rights, ...round[1].slice(1, -1).reverse(), ...lefts, ...(round[0] ? round[0].slice(1) : [])], both);
      else if (round[0]) curb([...lefts, ...round[0].slice(1, -1), ...rights], both);
      else { curb(lefts, both); curb(rights, both); }
      const edge = (k: number) => { const { q, l, r } = run[k]; if (!covered(q)) return null; const o = roofRight(q); return o > l.b + 1 && o < r.a - 1 ? o + 0.4 : null; };
      for (const t of runs(low, (q) => { const k = run.findIndex((x) => x.q === q); return k < 0 || edge(k) === null ? null : k; })) {
        c.solid('curb', () => c.strip('slab', t.map((k) => P(run[k].q, edge(k)!, run[k].l.z + 0.12)), t.map((k) => L(k, 0.2, 0.12)), { color: WALK }));
        c.sweep('cast', t.map((k) => P(run[k].q, edge(k)!, run[k].l.z)), rect(-0.12, 0.12, -0.1, 0.24), { closed: true, color: '#cfccc2' });
      }
      const wide = (k: number) => run[k].r.a - run[k].l.b;
      const from = (k: number) => (edge(k) === null ? run[k].l.b + 0.32 : edge(k)! + 0.1);
      const lift = (k: number, t: number) => 0.12 + Math.min(0.9, (run[k].r.a - from(k)) * 0.06) * Math.sin(Math.PI * t) + (t > 0 && t < 1 ? (noise(run[k].q.s * 0.13, t * 5) - 0.5) * 0.25 * Math.min(1, wide(k) / 8) : 0);
      const n = Math.max(...ks.map(wide)) > 4 ? 6 : 2;
      const capped = [0, run.length - 1].filter((k) => !(merging(lp, rp) && wide(k) < 6) && stopsHere(key, run, k, wide(k)));
      for (const k of capped) grassEnd(c, ks.map((i) => P(run[i].q, from(i) - 0.04, run[i].l.z)), ks.map((i) => R(i, 0.16)), k > 0);
      /** Flat towards such an end. */
      const calm = (i: number) => Math.min(1, ...[...capped, ...[0, run.length - 1].filter((k) => goesOn(run, k))].map((k) => smooth((Math.abs(run[i].q.s - run[k].q.s) - 4) / 8)));
      c.solid('curb', () => c.sheet('grass', run.length - 1, n, (i, j) => { const [t, { q, l, r }] = [j / n, run[i]]; const o = from(i) + (r.a - 0.32 - from(i)) * t; return P(q, o, l.z + (r.z - l.z) * t + 0.12 + (lift(i, t) - 0.12) * calm(i)); }, (p) => 0.04 + 0.3 * noise(p[0] * 0.2, p[1] * 0.2)));
      continue;
    }
    // One road higher than the other: a wall under the higher one's edge.
    const up = run[Math.floor(run.length / 2)].r.z > run[Math.floor(run.length / 2)].l.z;
    const hi = (k: number) => (up ? run[k].r.z : run[k].l.z);
    const lo = (k: number) => (up ? run[k].l.z : run[k].r.z);
    const face = (k: number) => { const { l, r } = run[k]; const g = Math.max(0.15, Math.min(0.26 + 0.34 * smooth((Math.abs(r.z - l.z) - 0.45) / 0.35), r.a - l.b - 0.1)); return up ? r.a - g : l.b + g; };
    const lowEdge = (k: number) => (up ? run[k].l.b : run[k].r.a);
    const w = Math.max(...ks.map((k) => Math.abs(face(k) - lowEdge(k))));
    // It ends under the curb, not in front of its sloped face.
    const foot = (k: number) => lowEdge(k) + (up ? 0.22 : -0.22) * Math.min(1, w);
    c.solid('wall', () => c.strip('wall', ks.map((k) => P(run[k].q, face(k), Math.min(hi(k), lo(k)) - 0.3)), ks.map((k) => P(run[k].q, face(k), Math.max(hi(k) - 0.25, lo(k) - 0.3))), { fit: true, color: '#efece3' }));
    // Up there: solid from the road's edge out to the wall's face.
    c.solid('road', () => c.strip('cast', ks.map((k) => P(run[k].q, face(k) + (up ? 0 : 0.05), hi(k) - 0.02)), ks.map((k) => P(run[k].q, up ? run[k].r.a + 0.1 : run[k].l.b - 0.1, hi(k) - 0.02)), { color: '#dedcd4' }));
    c.solid('curb', () => c.strip(w > 2.4 ? 'grass' : 'cast', ks.map((k) => P(run[k].q, Math.max(face(k), foot(k)), lo(k) + 0.1)), ks.map((k) => P(run[k].q, Math.min(face(k), foot(k)), lo(k) + 0.1)), { color: w > 2.4 ? '#ffffff' : '#cfcdc4', soil: 0.2 }));
    if (w > 2.4) for (const k of [0, run.length - 1]) if (stopsHere(key, run, k, Math.abs(face(k) - lowEdge(k)))) grassEnd(c, ks.map((i) => P(run[i].q, Math.min(face(i), lowEdge(i)) + 0.02, lo(i))), ks.map((i) => P(run[i].q, Math.max(face(i), lowEdge(i)) - 0.02, lo(i))), k > 0);
    // Barely higher: the same curb as everywhere, up to where the parapet starts.
    const edge = up ? back : ks;
    for (const t of runs((up ? ks : back).map((k) => run[k].q), (q) => { const k = run.findIndex((x) => x.q === q); return hi(k) - lo(k) <= 0.8 ? P(q, up ? run[k].r.a - 0.16 : run[k].l.b + 0.16, hi(k)) : null; })) if (t.length > 1) curb(t, both);
    for (const t of runs(edge.map((k) => run[k].q), (q) => { const k = run.findIndex((x) => x.q === q); return hi(k) - lo(k) > 0.8 ? P(q, face(k), hi(k)) : null; })) parapet(t, both);
    curb((up ? back : ks).map((k) => P(run[k].q, lowEdge(k) + (up ? 0.16 : -0.16), lo(k))), both);
  }

  const medians: [P3, P3, Point][] = [];
  bridge(c, chains, low, seams, medians, guards, parapet, (p, z, room = 0.2) => asphalt.under(p, z - TOP, -room, (r) => r.part === 'bridge'));
  lowerStreets(c, map, chains, asphalt, round, guard);
  const hill = hillside(c, hills, P, parapet);
  const loops: P3[][] = [];
  const shores = roof(c, low, P, parapet, curb, glows, chains, round, seams.filter((w) => w.curb).map((w) => w.ring), ontoCurb, greenAt(map));
  for (const w of seams) weld(c, w, guard);
  // The lines: along those islands' curbs all the way round, and along every road up to there.
  shores.push(...seams.flatMap((w) => (w.curb ? [beside(w.curb, w.arc)] : [])));
  loops.push(...medians.map((e) => aroundNose(...e)));
  const joined = (l: Lane): [boolean, boolean] => [joins.some((j) => j.m.splits && j.m.branch === l.roads[0]), joins.some((j) => !j.m.splits && j.m.branch === l.roads[l.roads.length - 1])];
  const onward = onAlong(map);
  const lined = c5Paint(chains, asphalt, twins, cutBack, [...taken, ...shores, ...loops], [...shores, ...loops], joined, onward, tarOf(map));
  lined.lines.push(...shores.map((p) => ({ p, w: 0.14, yellow: false })));
  // Two of them that stop at the two sides of one corner or island: joined along its curb.
  const long = (p: P3[]) => Civil.frame(p).at[p.length - 1] > 6;
  // Two that all but meet: exactly at one point.
  for (const l of lined.lines) for (const o of lined.lines) if (l !== o && l.yellow === o.yellow && l.p.length > 1 && o.p.length > 1) for (const i of [0, l.p.length - 1]) for (const j of [0, o.p.length - 1]) {
    const [a, b] = [l.p[i], o.p[j]];
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (d < 0.01 || d > 0.6 || Math.abs(a[2] - b[2]) > 0.3) continue;
    l.p[i] = o.p[j] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  }
  const whole = [...lined.lines, ...gored.map((p) => ({ p, w: 0.14, yellow: false }))].filter((l) => l.p.length > 1 && long(l.p));
  const all1 = [...lined.lines.map((l) => l.p), ...gored, ...loops];
  const tips = whole.flatMap((l) => [0, 1].map((e) => { const [p, q] = e ? [l.p[l.p.length - 1], l.p[l.p.length - 2]] : [l.p[0], l.p[1]]; return { l, p, way: [p[0] - q[0], p[1] - q[1]] as Point }; }))
    .filter((t) => !all1.some((o) => o !== t.l.p && [o[0], o[o.length - 1]].some((e) => Math.abs(e[2] - t.p[2]) < 0.6 && Math.hypot(e[0] - t.p[0], e[1] - t.p[1]) < 0.8)) && !(Math.abs(t.p[2]) < 0.1 && cityEnds(map, t.p).some((e) => Math.hypot(e[0] - t.p[0], e[1] - t.p[1]) < 0.2)));
  const linked = new Set<object>();
  // Off the streets no road crosses, so a line that stops goes on to the next one of its side of the road.
  for (const t of tips) for (const o of tips) {
    if (t === o || t.l === o.l || t.l.yellow !== o.l.yellow || linked.has(t) || linked.has(o) || Math.min(Math.abs(t.p[2]), Math.abs(o.p[2])) < 0.5) continue;
    const [m, n] = [Math.hypot(...t.way) || 1, Math.hypot(...o.way) || 1];
    const [x, y] = [o.p[0] - t.p[0], o.p[1] - t.p[1]];
    const [on, off] = [(x * t.way[0] + y * t.way[1]) / m, (x * t.way[1] - y * t.way[0]) / m];
    if (on < 0.8 || on > 24 || Math.abs(off) > 0.2 + on * 0.08 || Math.abs(o.p[2] - t.p[2]) > 0.3 + on * 0.1) continue;
    if ((t.way[0] * o.way[0] + t.way[1] * o.way[1]) / (m * n) > -0.97) continue;
    linked.add(t);
    linked.add(o);
    const far = on / 3;
    const by: P3[] = [t.p, [t.p[0] + (t.way[0] / m) * far, t.p[1] + (t.way[1] / m) * far, 0], [o.p[0] + (o.way[0] / n) * far, o.p[1] + (o.way[1] / n) * far, 0], o.p];
    const steps = Math.ceil(on / 0.5);
    lined.lines.push({ p: Array.from({ length: steps + 1 }, (_, i): P3 => { const f = i / steps; const g = 1 - f; const at = (k: 0 | 1) => g ** 3 * by[0][k] + 3 * g * g * f * by[1][k] + 3 * g * f * f * by[2][k] + f ** 3 * by[3][k]; return [at(0), at(1), t.p[2] + (o.p[2] - t.p[2]) * f]; }), w: 0.14, yellow: t.l.yellow });
  }
  // A short gap to the line that goes on straight ahead: closed.
  const ends = loops.flatMap((l) => [l[0], l[l.length - 1]]);
  for (const t of tips) {
    if (linked.has(t)) continue;
    const m = Math.hypot(...t.way) || 1;
    const ahead = (q: P3 | Point, wide: number, z = t.p[2], most = 5.5) => { const [x, y] = [q[0] - t.p[0], q[1] - t.p[1]]; const on = (x * t.way[0] + y * t.way[1]) / m; return Math.abs(z - t.p[2]) < 0.6 && on > 0.2 && on < most && Math.abs(x * t.way[1] - y * t.way[0]) / m < wide ? on : Infinity; };
    const near = [...ends.map((q) => ({ q, on: ahead(q, 0.6, q[2]), o: null as object | null })), ...tips.filter((o) => o !== t && o.l !== t.l && !linked.has(o)).map((o) => ({ q: o.p, on: ahead(o.p, 0.6, o.p[2]), o: o as object | null })), ...cityEnds(map, t.p).map((q) => ({ q: [q[0], q[1], t.p[2]] as P3, on: Math.abs(t.p[2]) < 0.1 ? ahead(q, 1.4, t.p[2], 12) : Infinity, o: null })).filter((e, _, all) => !all.some((o) => Math.hypot(o.q[0] - t.p[0], o.q[1] - t.p[1]) < e.on * 0.6))].sort((a, b) => a.on - b.on)[0];
    if (!near || near.on === Infinity) continue;
    linked.add(t);
    if (near.o) linked.add(near.o);
    // From a wedge's line: the road's own simply starts there (the step is spread out below).
    const o = near.o as typeof t | null;
    const [mine, theirs] = o && gored.includes(o.l.p) ? [t, o] : o && gored.includes(t.l.p) ? [o, t] : [];
    if (mine && theirs && lined.lines.includes(mine.l)) { if (mine.p === mine.l.p[0]) mine.l.p.unshift(theirs.p); else mine.l.p.push(theirs.p); continue; }
    const off = ((near.q[0] - t.p[0]) * t.way[1] - (near.q[1] - t.p[1]) * t.way[0]) / m;
    lined.lines.push({ p: Array.from({ length: 5 }, (_, i): P3 => { const f = i / 4; const o = off * smooth(f); return [t.p[0] + (t.way[0] * near.on * f + t.way[1] * o) / m, t.p[1] + (t.way[1] * near.on * f - t.way[0] * o) / m, t.p[2] + (near.q[2] - t.p[2]) * f]; }), w: 0.14, yellow: t.l.yellow });
  }
  // Two lines that close in on each other at the end of a strip between two roads: on to one point.
  for (const t of tips) for (const o of tips) {
    if (t === o || linked.has(t) || linked.has(o) || Math.abs(t.p[2] - o.p[2]) > 0.6) continue;
    const [m, n] = [Math.hypot(...t.way) || 1, Math.hypot(...o.way) || 1];
    const [u, v]: P2[] = [[t.way[0] / m, t.way[1] / m], [o.way[0] / n, o.way[1] / n]];
    const [x, y] = [o.p[0] - t.p[0], o.p[1] - t.p[1]];
    const [on, off] = [x * u[0] + y * u[1], x * u[1] - y * u[0]];
    if (u[0] * v[0] + u[1] * v[1] < 0.97 || Math.abs(on) > 6 || Math.abs(off) > 2.6) continue;
    const ahead = Math.max(0, on) + 5;
    const tip: P3 = [t.p[0] + u[0] * ahead + (u[1] * off) / 2, t.p[1] + u[1] * ahead - (u[0] * off) / 2, t.p[2]];
    // Bent over to it bit by bit, not with a corner at the end.
    for (const e of [t, o]) {
      linked.add(e);
      const w = Math.hypot(...e.way) || 1;
      const f: Point = [e.way[0] / w, e.way[1] / w];
      const [ahead1, side] = [(tip[0] - e.p[0]) * f[0] + (tip[1] - e.p[1]) * f[1], (tip[0] - e.p[0]) * f[1] - (tip[1] - e.p[1]) * f[0]];
      if (!lined.lines.includes(e.l as (typeof lined.lines)[number]) || ahead1 < 0.5) { lined.lines.push({ p: [e.p, tip], w: 0.14, yellow: e.l.yellow }); continue; }
      const last = e.p === e.l.p[e.l.p.length - 1];
      let q = short(last ? e.l.p.slice().reverse() : e.l.p, 1.5);
      const { at } = Civil.frame(q);
      const over = Math.min(22, at[at.length - 1] * 0.8) + ahead1;
      q = q.map((v, k): P3 => { const s = side * smooth(1 - (at[k] + ahead1) / over); return [v[0] + f[1] * s, v[1] - f[0] * s, v[2]]; });
      const on = Array.from({ length: Math.ceil(ahead1) }, (_, k, all = Math.ceil(ahead1)): P3 => { const d = (ahead1 * (all - k)) / all; const s = side * smooth(1 - (ahead1 - d) / over); return [e.p[0] + f[0] * d + f[1] * s, e.p[1] + f[1] * d - f[0] * s, e.p[2]]; });
      q = [...on, ...q];
      e.l.p = last ? q.reverse() : q;
    }
  }
  // A city line that starts right there, round the end of an island: a short curve over to it.
  for (const t of tips) {
    if (linked.has(t) || Math.abs(t.p[2]) > 0.1) continue;
    const q = cityEnds(map, t.p).map((e) => ({ e, d: Math.hypot(e[0] - t.p[0], e[1] - t.p[1]) })).sort((a, b) => a.d - b.d)[0];
    if (!q || q.d > 2.8) continue;
    linked.add(t);
    const m = Math.hypot(...t.way) || 1;
    const bend: Point = [t.p[0] + (t.way[0] / m) * q.d * 0.6, t.p[1] + (t.way[1] / m) * q.d * 0.6];
    lined.lines.push({ p: Array.from({ length: 6 }, (_, i): P3 => { const f = i / 5; return [0, 1].map((k) => (1 - f) ** 2 * t.p[k] + 2 * f * (1 - f) * bend[k] + f * f * q.e[k]).concat(t.p[2]) as P3; }), w: 0.14, yellow: t.l.yellow });
  }
  for (const t of tips) for (const side of [1, -1] as const) {
    if (linked.has(t) || Math.abs(t.p[2]) > 0.1) continue;
    const others = tips.filter((o) => o !== t && !linked.has(o) && Math.hypot(o.p[0] - t.p[0], o.p[1] - t.p[1]) < 22);
    const way = onward(t.p, t.way, side, [...others.filter((o) => Math.abs(o.p[2]) < 0.1).map((o): Point => [o.p[0], o.p[1]]), ...cityEnds(map, t.p)]);
    if (!way) continue;
    const end = way[way.length - 1];
    linked.add(t);
    const other = others.find((o) => o.p[0] === end[0] && o.p[1] === end[1]);
    if (other) linked.add(other);
    lined.lines.push({ p: way, w: 0.14, yellow: t.l.yellow });
  }
  hugCurbs(map, lined.lines);
  // Up on a flyover that runs on as one of the city's: over to where that one's side lines are (scene/roadMaterial.ts).
  for (const r of map.roads) for (const at of [0, r.points.length - 1]) {
    const h = r.z?.[at] ?? 0;
    const e = r.points[at];
    if (r.part || h < 0.5 || !parts.some((o) => [0, o.points.length - 1].some((i) => o.points[i][0] === e[0] && o.points[i][1] === e[1]))) continue;
    const q = r.points[at ? at - 1 : 1];
    const m = Math.hypot(q[0] - e[0], q[1] - e[1]) || 1;
    const u: Point = [(q[0] - e[0]) / m, (q[1] - e[1]) / m];
    // Its side lines, as they're painted.
    const li = (map.streets?.lines ?? []).findIndex((l) => { if (!l.z) return false; const p = unpack(l.p) as Point[]; return [p[0], p[p.length - 1]].some((v) => Math.hypot(v[0] - e[0], v[1] - e[1]) < 0.05); });
    const offs = (map.streets?.runs ?? []).filter((k) => k[0] === li && !k[4]).map((k) => Math.abs(k[1]));
    const out = offs.length ? Math.max(...offs) : r.w / 2 - 0.35;
    for (const side of [1, -1]) {
      const to: P3 = [e[0] - u[1] * side * out, e[1] + u[0] * side * out, h];
      for (const l of lined.lines) for (const back of [false, true]) {
        const p = back ? l.p.slice().reverse() : l.p;
        const { at: d } = Civil.frame(p);
        if (d[d.length - 1] < 25 || Math.hypot(p[0][0] - to[0], p[0][1] - to[1]) > 4 || Math.abs(p[0][2] - h) > 0.6) continue;
        const off = (p[0][0] - to[0]) * -u[1] + (p[0][1] - to[1]) * u[0];
        if (Math.abs(off) > 1.5) continue;
        const n = p.map((v, k): P3 => { const s = 1 - smooth(d[k] / 22); return [v[0] + u[1] * off * s, v[1] - u[0] * off * s, v[2]]; });
        const line = [to, ...n];
        l.p = back ? line.reverse() : line;
        break;
      }
    }
  }
  // None of them under a curb: never closer to one than this, round the ends of the islands too. (Curbs run with the road on their left.)
  const curbs = (map.streets?.curb ?? []).map((l) => unpack(l) as Point[]);
  const boxes = curbs.map((k) => k.reduce((b, q) => [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[0]), Math.max(b[3], q[1])], [Infinity, Infinity, -Infinity, -Infinity]));
  for (const l of lined.lines) {
    if (!l.p.some((q) => Math.abs(q[2]) < 0.1) || l.p.length < 2) continue;
    const [xs, ys] = [l.p.map((q) => q[0]), l.p.map((q) => q[1])];
    const [xa, ya, xb, yb] = [Math.min(...xs) - 20, Math.min(...ys) - 20, Math.max(...xs) + 20, Math.max(...ys) + 20];
    const beside = curbs.filter((k, i) => boxes[i][0] < xb && boxes[i][2] > xa && boxes[i][1] < yb && boxes[i][3] > ya && k.some((q) => q[0] > xa && q[0] < xb && q[1] > ya && q[1] < yb));
    if (!beside.length) continue;
    const p = short(l.p, 0.6);
    let over = p.map((q, k): Point => {
      if (Math.abs(q[2]) > 0.1 || ((!k || k === p.length - 1) && (cityEnds(map, q).some((e) => Math.hypot(e[0] - q[0], e[1] - q[1]) < 0.2) || gored.some((g) => [g[0], g[g.length - 1]].some((e) => Math.hypot(e[0] - q[0], e[1] - q[1]) < 0.2))))) return [0, 0];
      let best: { d: number; n: Point } | null = null;
      for (const e of beside) for (let i = 1; i < e.length; i++) {
        const [dx, dy] = [e[i][0] - e[i - 1][0], e[i][1] - e[i - 1][1]];
        const long = Math.hypot(dx, dy) || 1;
        const [x, y] = [q[0] - e[i - 1][0], q[1] - e[i - 1][1]];
        const on = (x * dx + y * dy) / long;
        // The curb's piece it's nearest to, how far out on the road's side.
        const d = (y * dx - x * dy) / long;
        if (on < -0.3 || on > long + 0.3 || Math.abs(d) > 0.7 || (best && Math.abs(best.d) <= Math.abs(d))) continue;
        best = { d, n: [-dy / long, dx / long] };
      }
      return best && best.d < 0.32 ? [best.n[0] * (0.32 - best.d), best.n[1] * (0.32 - best.d)] : [0, 0];
    });
    if (!over.some((o) => o[0] || o[1])) continue;
    for (let r = 0; r < 3; r++) over = over.map((o, k) => (k && k < p.length - 1 ? [(over[k - 1][0] + 2 * o[0] + over[k + 1][0]) / 4, (over[k - 1][1] + 2 * o[1] + over[k + 1][1]) / 4] : o));
    l.p = p.map((q, k): P3 => [q[0] + over[k][0], q[1] + over[k][1], q[2]]);
  }
  // Where a line takes over from a wedge's, a step between the two is spread over a few meters.
  for (const l of lined.lines) for (const back of [false, true]) {
    const p = back ? l.p.slice().reverse() : l.p;
    const { at } = Civil.frame(p);
    if (p.length < 6 || at[at.length - 1] < 9 || !gored.some((g) => [g[0], g[g.length - 1]].some((e) => Math.hypot(e[0] - p[0][0], e[1] - p[0][1]) < 0.1))) continue;
    const far = Math.min(14, at[at.length - 1] * 0.95);
    // Its own way there: from the points a little farther on.
    const [i, j] = [at.findIndex((d) => d > 3), at.findIndex((d) => d > 5)];
    if (i < 1 || j <= i) continue;
    const m = Math.hypot(p[j][0] - p[i][0], p[j][1] - p[i][1]) || 1;
    const n: Point = [-(p[j][1] - p[i][1]) / m, (p[j][0] - p[i][0]) / m];
    const off = (p[0][0] - p[i][0]) * n[0] + (p[0][1] - p[i][1]) * n[1];
    if (Math.abs(off) < 0.04 || Math.abs(off) > 1.2) continue;
    const shift = p.map((q, k): P3 => {
      if (at[k] > far) return q;
      const s = 1 - smooth(at[k] / far);
      // The first step itself is laid straight before it's moved over.
      const from = k < i ? [p[i][0] - n[1] * (at[i] - at[k]), p[i][1] + n[0] * (at[i] - at[k])] : q;
      return k ? [from[0] + n[0] * off * s, from[1] + n[1] * off * s, q[2]] : q;
    });
    l.p = back ? shift.reverse() : shift;
  }
  lined.lines.push(...loops.map((p) => ({ p, w: 0.14, yellow: true })));
  closeRings(map, lined.lines, gored, chains);
  paint(c, lined);
  flyover(c, chains, low, parapet);
  openEdges(chains, asphalt, low, lowOutline(all, terrainBox(terrain)), guards, guard, welded);
  // Across the covered lane's two mouths, wherever no road runs up there.
  for (const run of runs(low, (q) => (covered(q) ? q : null))) for (const [q, last] of [[run[0], false], [run[run.length - 1], true]] as const) {
    const spots: number[] = [];
    for (let o = roofRight(q); o > westEdge(q) - (last ? 0.2 : 9); o -= 0.4) spots.push(o);
    const over = spanOf(q, 'flyover');
    // Up to the flyover's own wall, where that one stands on the lid.
    const free = (o: number) => !(over && over.z > STEP && o > over.a - 0.6) && !asphalt.under(across(q, o), lidZ(q), -0.4, (r) => r.part === 'lane', 1.1);
    for (const t of runs(spots, (o: number) => (free(o) ? P(q, o, lidZ(q)) : null))) if (t.length > 2) guard(last ? t : t.reverse());
  }
  joinWalls(asphalt, guards, guard);
  // Where the city's own flyover takes over with its walls and rails.
  const ontoCity = chains.flatMap((l) => (l.roads[0].part !== 'flyover' ? [] : ([0, 1] as const).flatMap((e): P3[] => { if (!l.beyond[e]) return []; const s = e ? l.at[l.at.length - 1] : 0; const { half, room } = onLane(l, s); return [1, -1].map((side): P3 => { const { p } = onLane(l, s, side * (half + room + 0.36)); return [p[0], p[1], p[2] + TOP]; }); })));
  wallEnds(c, asphalt, guards, ontoCity);
  rails(c, railed, ontoCity);
  if (hill) digUp(c, hill, signs, loose);
  if (hill) guide(c, low, P, signs);
  ground(c, map, low, chains);
  if (map.streets) cityFlyovers(c, map, lite);
  planted(c, map);
  undersides(c);
  return { civil: c, tufts: hill && !lite ? grass(hill) : [], signs, glows, loose };
}

const ORDER: Record<string, number> = { sb: 0, nb: 0, bridge: 1, service: 1, lane: 2, inner: 1, pocket: 1, merge: 2, upper: 2, ramp: 3, flyover: 2 };
/** Every road's own surface from its start to its end, and the junctions between them. Returns where along each road its own asphalt starts and stops. */
function roads(c: Civil, map: MapData, chains: Lane[], parts: Road[], joins: Join[]) {
  const cuts = new Map<Lane, [number, number]>();
  const onto = (r: Road, last: boolean) => {
    const way = (q: Point[], end: boolean) => { const [a, b] = end ? [q[q.length - 2], q[q.length - 1]] : [q[1], q[0]]; const m = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / m, (b[1] - a[1]) / m]; };
    const [p, u] = [r.points[last ? r.points.length - 1 : 0], way(r.points, last)];
    if (Math.abs(r.z?.[last ? r.z.length - 1 : 0] ?? 0) > 0.3) return false;
    // (Only an alley may join there too: at a real junction the city's asphalt goes first.)
    const met = map.roads.filter((o) => !o.part && o.points.length > 1 && o.cls !== 'path' && o.w > 3.5 && [0, o.points.length - 1].some((e) => Math.hypot(o.points[e][0] - p[0], o.points[e][1] - p[1]) < 0.05));
    return met.length === 1 && met[0].w > r.w * 0.8 && [false, true].some((e) => { const q = met[0].points[e ? met[0].points.length - 1 : 0]; const v = way(met[0].points, e); return Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.05 && u[0] * v[0] + u[1] * v[1] < -0.94; });
  };
  for (const lane of chains) {
    const [first, last] = [lane.roads[0], lane.roads[lane.roads.length - 1]];
    const y = TOP + (ORDER[first.part!] ?? 0) * 0.012 + (first.lift ?? 0) * 0.004;
    const long = lane.at[lane.at.length - 1];
    // A joining road's own surface starts where it's clear of the main one.
    // (Where it runs straight on as one of the city's streets it goes up to that one.)
    const [t0, t1] = [Math.max(0, onto(first, false) ? 0 : first.trim?.[0] ?? 0, ...joins.filter((j) => j.m.branch === first && j.m.splits).map((j) => j.d0 - 0.5)), long - Math.max(0, onto(last, true) ? 0 : last.trim?.[1] ?? 0, ...joins.filter((j) => j.m.branch === last && !j.m.splits).map((j) => j.d0 - 0.5))];
    cuts.set(lane, [t0, t1]);
    if (t1 - t0 < 0.5) continue;
    const right = rightOf(lane);
    // Straight over every joint of its pieces: one surface, as wide as the road is there.
    const rows = (from: number, to: number, lift = 0) => [from, ...lane.at.filter((d) => d > from + 0.4 && d < to - 0.4), to].map((d) => {
      let i = 1;
      while (i < lane.at.length - 1 && lane.at[i] < d) i++;
      const t = (d - lane.at[i - 1]) / (lane.at[i] - lane.at[i - 1] || 1);
      const [p, q, n, m] = [lane.path[i - 1], lane.path[i], right[i - 1], right[i]];
      return { p: [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t + y + lift] as P3, n: [n[0] + (m[0] - n[0]) * t, n[1] + (m[1] - n[1]) * t] as P2, w: lane.w[i - 1] + (lane.w[i] - lane.w[i - 1]) * t, room: lane.room[i - 1] + (lane.room[i] - lane.room[i - 1]) * t, d };
    });
    c.solid('road', () => c.roadway(rows(t0, t1), first.points[0][0] % 40), y - TOP);
    const mine = (r: Road, p: Point) => parts.some((o) => o !== r && [o.points[0], o.points[o.points.length - 1]].some((e) => e[0] === p[0] && e[1] === p[1]));
    /** An end where it runs into a street of the city's. */
    const out = (r: Road, p: Point) => !mine(r, p) && !joins.some((j) => j.m.branch === r);
    // A bit in under the street it runs on as, so no wedge stays open where the two aren't quite square to each other.
    for (const [on, i, j] of [[t0 === 0 || out(first, first.points[0]), 0, 1], [t1 === long || out(last, last.points[last.points.length - 1]), -1, -2]] as const) if (on) { const all = rows(t0, t1, -0.06); const [a, b] = [all.at(i)!, all.at(j)!]; const l = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]) || 1; const w = a.w + (first.part === 'flyover' ? 2 * a.room : 1.4); const bit = [{ ...a, w }, { ...a, w, p: [a.p[0] + ((a.p[0] - b.p[0]) / l) * 2.2, a.p[1] + ((a.p[1] - b.p[1]) / l) * 2.2, a.p[2]] as P3, d: a.d + (i ? 2.2 : -2.2) }]; c.solid('road', () => c.roadway(i ? bit : bit.reverse(), 0, 0.015, true), y - 0.02 - TOP);
      // Its cut edge there, closed: a hair of height between the two would let the light through.
      const top = rows(t0, t1).at(i)!;
      const edge = (o: number, up: number): P3 => [top.p[0] + top.n[0] * o * (top.w / 2), top.p[1] + top.n[1] * o * (top.w / 2), top.p[2] + up];
      for (const [f, g] of [[1, -1], [-1, 1]]) c.strip('tar', [edge(f, -0.12), edge(g, -0.12)], [edge(f, -0.002), edge(g, -0.002)], { color: '#8d8f92' }); }
    // On the street's level a little wider underneath, so no crack stays open between it and a curb.
    const under = first.part === 'bridge' ? 0.7 : 0.3;
    if (first.part !== 'flyover') for (const t of runs(rows(t0, t1, -0.05 - (ORDER[first.part!] ?? 0) * 0.012), (e) => (Math.abs(e.p[2] - TOP) < 0.12 ? e : null))) { const side = (o: number) => t.map((e): P3 => [e.p[0] + e.n[0] * o * (e.w / 2 + under), e.p[1] + e.n[1] * o * (e.w / 2 + under), e.p[2]]); c.strip('tar', side(1), side(-1)); }
    // Cut back for a crossing among C5's own roads: plain asphalt on up to it. A city street's crossing has its own.
    for (const [a, b] of [[0, t0], [t1, long]] as const) if (b - a > 0.3 && (a ? mine(last, last.points[last.points.length - 1]) : mine(first, first.points[0])) && !joins.some((j) => j.m.branch === (a ? last : first))) c.solid('road', () => c.roadway(rows(a, b, -0.01), 0, 0.015, true), y - 0.01 - TOP);
  }
  // Junctions: flat on the map, at the height of the roads they join.
  const level = (p: Point, z: number) => {
    let best = z;
    let d = 9;
    for (const r of parts) for (let i = 0; i < r.points.length; i++) { const e = Math.hypot(r.points[i][0] - p[0], r.points[i][1] - p[1]) - r.w / 2; const h = r.z?.[i] ?? 0; if (e < d && Math.abs(h - z) < 2) { d = e; best = h; } }
    return best;
  };
  for (const j of map.junctions) {
    if (!j.part) continue;
    const m = j.ring.reduce((s, p): Point => [s[0] + p[0] / j.ring.length, s[1] + p[1] / j.ring.length], [0, 0]);
    // Only two pieces of one road meet here: its own surface runs straight over.
    if (chains.filter((l) => l.roads.some((r) => [r.points[0], r.points[r.points.length - 1]].some((p) => pointInRing(p, j.ring)))).length === 1 && !map.roads.some((r) => !r.part && r.cls !== 'path' && [r.points[0], r.points[r.points.length - 1]].some((p) => pointInRing(p, j.ring)))) continue;
    const top = (p: Point): P3 => [p[0], p[1], level(p, j.z) + TOP - 0.01];
    j.ring.forEach((p, i) => { const q = j.ring[(i + 1) % j.ring.length]; c.solid('road', () => c.tri('tar', [top(m), top(p), top(q)], [m, p, q], [1, 1, 1]), -0.01); });
  }
  return (lane: Lane) => cuts.get(lane)!;
}

interface Join { m: Merge; main: Line; /** Which side of the main road, going from the shared end: 1 right, -1 left. */ side: 1 | -1; /** Half the main road and half the branch (m). */ wm: number; wb: number; /** Along the branch: every step's place beside the main road, and heights (the branch's, the main road's). */ at: { d: number; u: number; o: number; z: number; zm: number }[]; /** Where the branch starts to stick out, is clear of the main road, and has room for the curb's nose. */ dE: number; d0: number; d1: number }

/** Measures one split or merge. */
function joint(m: Merge, parts: Road[]): Join | null {
  const { main } = lines(m, parts);
  // The branch as one line, on along its next pieces, from where the two are one.
  const branch = (() => {
    const end = (r: Road, last: boolean) => r.points[last ? r.points.length - 1 : 0];
    let [pts, z, at] = [[...m.branch.points], m.branch.z ? [...m.branch.z] : m.branch.points.map(() => 0), m.branch];
    for (let k = 0; k < 4 && new Line(pts).long < 260; k++) {
      const next = parts.find((r) => r !== at && r.part === at.part && r !== m.before && r !== m.after && (m.splits ? end(r, false)[0] === end(at, true)[0] && end(r, false)[1] === end(at, true)[1] : end(r, true)[0] === end(at, false)[0] && end(r, true)[1] === end(at, false)[1]));
      if (!next) break;
      const more = next.z ?? next.points.map(() => 0);
      [pts, z] = m.splits ? [[...pts, ...next.points.slice(1)], [...z, ...more.slice(1)]] : [[...next.points.slice(0, -1), ...pts], [...more.slice(0, -1), ...z]];
      at = next;
    }
    return Object.assign(new Line(m.splits ? pts : pts.reverse()), { z: m.splits ? z : z.reverse() });
  })();
  const apart = m.splits ? m.after : m.before;
  const [wm, wb] = [apart.w / 2, m.branch.w / 2];
  const zs = branch.z;
  const at: Join['at'] = [];
  const mine = parts.filter((r) => r.part === apart.part || r === m.before || r === m.after);
  const level = (p: Point) => {
    let [d, z] = [Infinity, 0];
    for (const r of mine) for (let i = 1; i < r.points.length; i++) { const e = distanceToSegment(p, r.points[i - 1], r.points[i]); if (e < d) { const k = Math.min(1, Math.hypot(p[0] - r.points[i - 1][0], p[1] - r.points[i - 1][1]) / (Math.hypot(r.points[i][0] - r.points[i - 1][0], r.points[i][1] - r.points[i - 1][1]) || 1)); [d, z] = [e, (r.z?.[i - 1] ?? 0) * (1 - k) + (r.z?.[i] ?? 0) * k]; } }
    return z;
  };
  let side = 0;
  for (let d = 0; d < Math.min(branch.long, 260); d += 1.5) {
    const f = main.find(branch.point(d));
    if (Math.abs(f.o) > 1.5) side ||= Math.sign(f.o);
    let i = 1;
    while (i < branch.at.length - 1 && branch.at[i] < d) i++;
    const t = (d - branch.at[i - 1]) / (branch.at[i] - branch.at[i - 1] || 1);
    at.push({ d, u: f.u, o: f.o, z: zs[i - 1] + (zs[i] - zs[i - 1]) * t, zm: level(main.point(f.u)) });
    if (Math.abs(f.o) - wm - wb > MERGE.nose + 1.5) break;
  }
  if (!side) return null;
  for (const e of at) e.o *= side;
  const first = (f: (o: number) => boolean) => at.find((e) => f(e.o))?.d;
  const [dE, d0] = [first((o) => o + wb > wm + 0.05), first((o) => o - wb >= wm)];
  if (dE === undefined || d0 === undefined) return null;
  return { m, main, side: side as 1 | -1, wm, wb, at, dE, d0, d1: first((o) => o - wb >= wm + MERGE.nose) ?? at[at.length - 1].d };
}

/** Where C5's roads split and join level with the streets: the painted wedge between the two, up to a round end where the sidewalk's nose stands. */
export function wedges(roads: Road[]): Point[][] {
  const parts = roads.filter((r) => r.part);
  return findMerges(parts).map((m) => joint(m, parts)).flatMap((j) => {
    if (!j) return [];
    const { main, side, wm, wb, at, dE, d1 } = j;
    const use = at.filter((e) => e.d >= dE - 0.1 && e.d <= d1 + 0.1 && Math.min(e.z, e.zm) > -0.1 && Math.max(e.z, e.zm) < 0.5);
    if (use.length < 2) return [];
    const last = use[use.length - 1];
    const [a, b] = [wm - 0.3, last.o - wb + 0.3];
    const [mid, rad] = [(a + b) / 2, (b - a) / 2];
    const up = last.u >= use[0].u ? 1 : -1;
    // Round the nose: out along the main road, back to the middle, out along the branch.
    const arc = Array.from({ length: 9 }, (_, i) => { const t = (i / 8) * Math.PI; return main.point(last.u + up * rad * (1 - Math.sin(t)), (mid + rad * Math.cos(t)) * side); });
    return [[...arc, ...[...use].reverse().slice(1).map((e) => main.point(e.u, (wm - 0.3) * side)), ...use.slice(0, -1).map((e) => main.point(e.u, Math.max(wm, e.o - wb + 0.3) * side))].map((p): Point => [p[0], p[1]])];
  });
}

/** How much bare soil shows in a flat piece of grass. */
const soilAt = (p: Point | P3) => 0.04 + 0.3 * noise(p[0] * 0.2, p[1] * 0.2);

/** Is there grass of the city's own islands at a spot? */
function greenAt(map: MapData): (p: Point) => boolean {
  const shapes = (map.streets?.green ?? []).map((q) => { const rings = q.map((r) => unpack(r) as Point[]); const [xs, ys] = [rings[0].map((e) => e[0]), rings[0].map((e) => e[1])]; return { rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }; });
  return ([x, y]) => shapes.some(({ rings, box }) => x > box[0] && x < box[2] && y > box[1] && y < box[3] && pointInRing([x, y], rings[0]) && !rings.slice(1).some((h) => pointInRing([x, y], h)));
}

/** A shape with its holes, in triangles. */
function fill(rings: Point[][], each: (a: Point, b: Point, d: Point) => void) {
  const holes: number[] = [];
  let n = 0;
  rings.forEach((r, i) => { if (i) holes.push(n); n += r.length; });
  const all = rings.flat();
  const idx = earcut(all.flat(), holes.length ? holes : undefined, 2);
  for (let i = 0; i < idx.length; i += 3) each(all[idx[i]], all[idx[i + 1]], all[idx[i + 2]]);
}

/** The city's medians and islands: the same grass as C5's own, level with their curbs. */
function planted(c: Civil, map: MapData) {
  const z = STREET_Y.walk;
  const most = plain ? 32 : 7;
  // On Low only where the ground really bends.
  const bends = (p: Point, q: Point) => plain && Math.abs(hillAt((p[0] + q[0]) / 2, (p[1] + q[1]) / 2) - (hillAt(p[0], p[1]) + hillAt(q[0], q[1])) / 2) > 0.03;
  const lay = (a: Point, b: Point, d: Point, deep = 0): void => {
    // Halved, longest side first, until every side is short enough to follow the hills. That's up to the side alone, so its neighbor does the same and they still fit.
    const far = ([p, q]: readonly Point[]) => Math.hypot(q[0] - p[0], q[1] - p[1]);
    const cut = deep < 14 ? ([[a, b, d], [b, d, a], [d, a, b]] as const).filter((x) => far(x) > most || (far(x) > 3 && bends(x[0], x[1]))) : [];
    if (cut.length) { const [p, q, r] = cut.reduce((m, x) => (far(x) > far(m) + 1e-9 ? x : m)); const m: Point = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; lay(p, m, r, deep + 1); lay(m, q, r, deep + 1); return; }
    const turn = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
    if (Math.abs(turn) < 1e-4) return;
    const t = turn > 0 ? [a, b, d] : [a, d, b];
    c.tri('grass', t.map((e): P3 => [e[0], e[1], z]) as [P3, P3, P3], t.map((e): P2 => [e[0], e[1]]) as [P2, P2, P2], [1, 1, 1], [[0, 0, 1], [0, 0, 1], [0, 0, 1]], t.map((e) => soilAt(e)) as P3);
  };
  for (const q of map.streets?.green ?? []) {
    fill(q.map((r) => unpack(r) as Point[]), lay);
  }
  // Where paving goes across, the same narrow concrete edge.
  for (const l of map.streets?.greenEdge ?? []) c.sweep('slab', short(unpack(l).map(([x, y]): P3 => [x, y, z]), 8), plain ? [[-0.09, -0.02], [-0.09, 0.06], [0.09, 0.06], [0.09, -0.02]] : [[-0.09, -0.02], [-0.09, 0.05], [-0.07, 0.07], [0.07, 0.07], [0.09, 0.05], [0.09, -0.02]], { color: WALK });
  // Asphalt filled in between C5's roads: the same as theirs.
  for (const q of map.streets?.mend ?? []) { const rings = q.map((r) => unpack(r) as Point[]); fill(rings, (a, b, d) => { const t = (b[0] - a[0]) * (d[1] - a[1]) > (b[1] - a[1]) * (d[0] - a[0]) ? [a, b, d] : [a, d, b]; c.solid('road', () => c.tri('tar', t.map((e): P3 => [e[0], e[1], TOP]) as [P3, P3, P3], t.map((e): P2 => [e[0], e[1]]) as [P2, P2, P2], [1, 1, 1], [[0, 0, 1], [0, 0, 1], [0, 0, 1]])); }); }
}

/** The end of a strip of grass between two roads: the grass stops in a half round with a low concrete edge, the rest is paved like the island it runs on as. `left` and `right` are its two sides along the way. */
function grassEnd(c: Civil, left: P3[], right: P3[], last: boolean) {
  const [l, r] = last ? [left.slice().reverse(), right.slice().reverse()] : [left, right];
  const { at } = Civil.frame(l);
  const wide = Math.hypot(l[0][0] - r[0][0], l[0][1] - r[0][1]);
  const [bare, round] = [0.9, Math.min(4.5, wide * 0.62)];
  if (at[at.length - 1] < bare + round + 2) return;
  /** `d` m in from the end, `t` from the left side to the right one. */
  const spot = (d: number, t: number, up: number): P3 => {
    let i = 1;
    while (i < at.length - 1 && at[i] < d) i++;
    const f = (d - at[i - 1]) / (at[i] - at[i - 1] || 1);
    const [a, b] = [l, r].map((s) => [0, 1, 2].map((e) => s[i - 1][e] + (s[i][e] - s[i - 1][e]) * f));
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t + up];
  };
  const n = plain ? 8 : 14;
  // Along the half round, from the left side over its tip to the right one.
  const arc = Array.from({ length: n + 1 }, (_, i) => { const a = (Math.PI * i) / n; return { d: bare + round * (1 - Math.sin(a)), t: 0.5 - 0.5 * Math.cos(a) }; });
  const flip = last;
  const lay = (a: P3[], b: P3[]) => c.solid('curb', () => (flip ? c.strip('slab', b, a, { color: WALK }) : c.strip('slab', a, b, { color: WALK })));
  // (Out over the curbs' inner edge a little, so no grass shows between.)
  const out = (t: number) => t + (t - 0.5) * (0.24 / wide);
  lay(arc.map(({ t }) => spot(-0.2, out(t), 0.18)), arc.map(({ d, t }) => spot(d, out(t), 0.18)));
  c.sweep('cast', arc.map(({ d, t }, i) => spot(d, 0.03 + t * 0.94, i && i < n ? 0 : -0.14)), rect(-0.13, 0.13, -0.05, 0.27), { closed: true, color: '#d6d4cb' });
}

function nose(c: Civil, l: P3, r: P3, on: Point, green = false, curbed = false): P3[] {
  const [mx, my, z] = [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2, (l[2] + r[2]) / 2];
  const [ax, ay] = [(l[0] - r[0]) / 2, (l[1] - r[1]) / 2];
  const rad = Math.hypot(ax, ay);
  const n = plain ? 8 : 18;
  const round = (up: number) => Array.from({ length: n + 1 }, (_, i): P3 => { const t = (i / n) * Math.PI; return [mx + ax * Math.cos(t) + on[0] * rad * Math.sin(t), my + ay * Math.cos(t) + on[1] * rad * Math.sin(t), z + up]; });
  const arc = round(0);
  // The road stays on the right of the way the curb runs.
  if (curbed) kerb(c, ax * on[1] - ay * on[0] > 0 ? arc : arc.slice().reverse(), { closed: plain ? 'under' : true, color: CURBS, crease: 60 });
  const top = round(0.12);
  for (let i = 0; i < n; i++) c.solid('curb', () => c.tri(green ? 'grass' : 'slab', [[mx, my, z + 0.12], top[i], top[i + 1]], [[mx, my], [top[i][0], top[i][1]], [top[i + 1][0], top[i + 1][1]]], rgb(green ? '#ffffff' : WALK), [[0, 0, 1], [0, 0, 1], [0, 0, 1]], green ? [0.1, 0.1, 0.1] : [0, 0, 0]));
  return arc;
}

/** How far (m) a road has to be above the one beside it for a wall between them. */
const STEP = 0.35;
const PAINT = '#dfe1dc';
const YELLOW = '#dba42e';
/** A path with points at most `most` m apart. */
const short = (path: P3[], most: number): P3[] => path.flatMap((q, i): P3[] => { const p = path[i - 1]; if (!p) return [q]; const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / most)); return Array.from({ length: n }, (_, k) => [0, 1, 2].map((e) => p[e] + ((q[e] - p[e]) * (k + 1)) / n) as P3); });
/** The lines and arrows, as thin strips on the asphalt. */
function paint(c: Civil, all: ReturnType<typeof c5Paint>) {
  const up = (p: P3): P3 => [p[0], p[1], p[2] + TOP + 0.062];
  for (const { p, w, yellow } of all.lines) {
    // In pieces as short as the road's own, so both follow the hills the same way and no line sinks into the asphalt.
    const path = short(thin(p.map(up), plain ? 0.05 : 0.008), 8);
    const { right } = Civil.frame(path);
    const side = (o: number) => path.map((q, i): P3 => [q[0] + right[i][0] * o, q[1] + right[i][1] * o, q[2]]);
    c.strip('line', side(w / 2), side(-w / 2), { color: yellow ? YELLOW : PAINT });
  }
  for (const { p, way } of all.arrows) {
    const l = Math.hypot(...way) || 1;
    const at = (x: number, y: number): P3 => up([p[0] + (way[0] * x + way[1] * y) / l, p[1] + (way[1] * x - way[0] * y) / l, p[2]]);
    const n: [P3, P3, P3] = [[0, 0, 1], [0, 0, 1], [0, 0, 1]];
    c.strip('line', [at(-2.2, 0.09), at(0.7, 0.09)], [at(-2.2, -0.09), at(0.7, -0.09)], { color: PAINT });
    c.tri('line', [at(2.2, 0), at(0.6, 0.46), at(0.6, -0.46)], [[0, 0], [1, 0], [0, 1]], rgb(PAINT), n);
  }
}
/** The whole lines painted at those splits and joins, for the roads' own to run on from. */
let gored: P3[][] = [];
/** The surface and the paint where a road splits off or joins: asphalt across, a solid line that breaks into dashes over the opening, and a small painted nose. */
function gore(c: Civil, j: Join, taken: P3[][], island: (p: Point) => boolean) {
  const { m, main, side, wm, wb, at, dE, d0, d1 } = j;
  /** Across the wedge from the one road's height to the other's. */
  const zAt = (u: number, o: number) => { let i = 1; while (i < at.length - 1 && at[i].u < u) i++; const [a, b] = [at[i - 1], at[i]]; const t = Math.max(0, Math.min(1, (u - a.u) / (b.u - a.u || 1))); const [z, zm] = [a.z + (b.z - a.z) * t, a.zm + (b.zm - a.zm) * t]; const over = Math.max(0, Math.min(1, (o - wm) / Math.max(0.2, oAt(u) - wb - wm))); return zm + (z - zm) * over; };
  const oAt = (u: number) => { let i = 1; while (i < at.length - 1 && at[i].u < u) i++; const [a, b] = [at[i - 1], at[i]]; const t = Math.max(0, Math.min(1, (u - a.u) / (b.u - a.u || 1))); return a.o + (b.o - a.o) * t; };
  /** `u` along the main road, `o` m out from its middle on the branch's side. */
  const G = (u: number, o: number, up: number): P3 => [...main.point(u, o * side), zAt(u, o) + TOP + up];
  const uOf = (d: number) => at.reduce((b, e) => (Math.abs(e.d - d) < Math.abs(b.d - d) ? e : b)).u;
  const steps = (a: number, b: number, by = 2.5) => { const n = Math.max(1, Math.ceil((b - a) / by)); return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n); };
  // Where the one is already well above the other a wall stands between them: the paint ends before it.
  const apart = at.find((e) => e.d > dE && Math.abs(e.z - e.zm) > STEP)?.u ?? Infinity;
  const [uE, u0] = [uOf(dE), uOf(d0)];
  const land = (() => { for (let u = u0; u < Math.min(main.long, uOf(d1)); u += 0.4) if (island(main.point(u, ((wm + oAt(u) - wb) / 2) * side))) return u; return Infinity; })();
  const u1 = Math.min(uOf(d1), apart - 1.9, land - 0.7);
  const end = Math.min(main.long, u1 + 7, apart, Math.max(u1, at[at.length - 1].u));
  c.solid('road', () => c.strip('tar', steps(Math.max(0.1, uE - 2), u0 + 0.6).map((u) => G(u, wm - 1.1, 0.045)), steps(Math.max(0.1, uE - 2), u0 + 0.6).map((u) => G(u, Math.max(wm, oAt(u) + wb) + 0.7, 0.045))), 0.045);
  c.solid('road', () => c.strip('tar', steps(u0 - 0.4, end).map((u) => G(u, wm - 0.25, -0.012)), steps(u0 - 0.4, end).map((u) => G(u, Math.max(oAt(u) - wb, wm) + 0.25, -0.012))), -0.012);
  // A road that turns off sharply has no wedge to paint, only its corner.
  const turn = (() => { const [a, b] = [at.find((e) => e.d >= d0) ?? at[0], at[at.length - 1]]; return Math.atan2(b.o - a.o, Math.abs(b.u - a.u)); })();
  if (turn > 0.5) return;
  const line = (us: number[], o: (u: number) => number, w = 0.15, col = PAINT) => {
    // Its little corners rounded off.
    let mid = us.map((u) => G(u, o(u), 0));
    if (us.length > 6) for (let k = 0; k < 4; k++) mid = mid.map((p, i) => (i && i < mid.length - 1 ? ([0, 1, 2].map((e) => (mid[i - 1][e] + 2 * p[e] + mid[i + 1][e]) / 4) as P3) : p));
    taken.push(mid);
    if (us.length > 3) gored.push(mid.map((q) => [q[0], q[1], q[2] - TOP]));
    const edge = (d: number) => mid.map((p, i): P3 => { const [a, b] = [mid[Math.max(0, i - 1)], mid[Math.min(mid.length - 1, i + 1)]]; const m = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [p[0] - ((b[1] - a[1]) / m) * d, p[1] + ((b[0] - a[0]) / m) * d, p[2] + 0.062]; });
    c.strip('line', edge(-w / 2), edge(w / 2), { color: col });
  };
  // White on the road's right, yellow on its left, in the way of travel.
  const onRight = m.splits === side > 0 || !MEDIAN.has(m.branch.part!);
  const uS = at.find((e) => e.o + wb >= wm)!.u;
  line(steps(Math.max(0.1, uS - 3), u0 + 0.6), (u) => Math.max(wm, oAt(u) + wb) - 0.62, 0.14, onRight ? PAINT : YELLOW);
  const [inner, natural] = [wm - 0.62, (u: number) => oAt(u) - wb + 0.62];
  // The point: a clear wedge, not two lines side by side for half the way. It opens evenly from there up to the roads' own lines.
  const open = at.find((e) => e.u > uE && natural(e.u) - inner >= NOSE.open)?.u ?? u0;
  const uT = Math.max(uE + 1, Math.min(u1 - 4, Math.max(open - NOSE.lead, u1 - NOSE.most)));
  const joined = uT + (u1 - uT) * 0.6;
  const outer = (u: number) => inner + Math.max(0, natural(u) - inner) * smooth((u - uT) / (joined - uT || 1));
  // Nothing else is painted where the roads' own lines would run.
  for (const o of [() => inner, natural]) taken.push(steps(uE, end).map((u) => G(u, o(u), 0)));
  // Before it only dashes, right up to where the two roads are one.
  for (let u = uT - NOSE.gap; u - NOSE.dash > uE + 1; u -= NOSE.dash + NOSE.gap) line([u - NOSE.dash, u], () => inner, 0.16);
  line(steps(uT, end), () => inner, 0.16); line(steps(uT, end, 1.5), outer, 0.16);
  // Filled with V stripes from the curb to the point, all as thick and as far apart as each other.
  const [top, long] = [u1 + 0.3, u1 + 0.3 - uT];
  const every = Math.max(NOSE.every[0], Math.min(NOSE.every[1], long / NOSE.stripes));
  for (let far = top - NOSE.thick * 1.5; far > uT; far -= every) {
    // Its arms run back from the middle to the two lines; the V points at the wedge's own point.
    const half = (outer(far) - inner) / 2;
    if (half < 0.3) break;
    const u = far - half * 0.9;
    const mid = (inner + outer(u)) / 2;
    const thick = NOSE.thick * 1.35;
    for (const s of [-1, 1]) {
      const lim = (e: number) => (s < 0 ? inner + 0.06 : outer(e) - 0.06);
      c.quad('line', G(u, mid, 0.078), G(far, lim(far), 0.078), G(far + thick, lim(far + thick), 0.078), G(u + thick, mid, 0.078), [[0, 0], [half, 0], [half, 0.5], [0, 0.5]], rgb(PAINT), [[0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 0, 1]]);
    }
  }
}
/**
 * The paint where roads split and join: the dashes past the point (m); how wide
 * the wedge is before it counts as open, how far before that its point lies, and the longest it gets (m); about how many
 * stripes fill it, one every so many meters at least and at most, and how thick they are (m).
 */
const NOSE = { dash: 3, gap: 3, open: 0.9, lead: 7, most: 30, stripes: 9, every: [1.6, 2.9], thick: 0.4 };

type Pair = { q: Station; l: Span; r: Span };
type Put = (q: Station, o: number, z: number) => P3;
type Wall = (path: P3[], except: C5Part[], rails?: boolean) => void;
interface Hill { run: Pair[]; /** Height at `x` m from the gap's start and `y` across: -1.7 at the service road's edge, 8.5 at C5's gutter. */ z: (x: number, y: number) => number; place: (p: P3) => P3; bare: (x: number, y: number) => number }

/** The grass slope from C5 up to the service road, and that road's rail along its top. */
function hillside(c: Civil, hills: Pair[][], P: Put, parapet: Wall): Hill | null {
  const run = hills.flat().sort((a, b) => a.q.s - b.q.s);
  if (run.length < 3) return null;
  const s0 = GAP.at;
  const at = (s: number) => { let i = 1; while (i < run.length - 1 && run[i].q.s < s) i++; const [a, b] = [run[i - 1], run[i]]; const t = Math.max(0, Math.min(1, (s - a.q.s) / (b.q.s - a.q.s))); const m = (u: number, v: number) => u + (v - u) * t; return { a, b, t, lo: m(a.l.b, b.l.b), hi: m(a.r.a, b.r.a), zl: m(a.l.z, b.l.z), zh: m(a.r.z, b.r.z) }; };
  const dug = (x: number, e: number) => smooth((x + e) / 4) * (1 - smooth((x - GAP.long - e + 3) / 4));
  const z = (x: number, y: number) => {
    const { zl, zh } = at(s0 + x);
    const dz = zh - zl;
    const t = Math.max(0, Math.min(1, (y + 1.7) / 10.2));
    const e = 0.5 * smooth(t) + 0.5 * t;
    const mid = Math.sin(Math.PI * t);
    return zl + Math.max(0, dz - 0.1) * (1 - e) + (mid * ((noise(x * 0.11, y * 0.2) - 0.5) * 1.1 + (noise(x * 0.4 + 7, y * 0.5) - 0.5) * 0.35) - dug(x, -1) * mid * 0.55) * Math.min(1, dz / 4);
  };
  // Along: meters from the gap. Across: the studio's numbers, stretched over however wide the slope is here.
  const place = ([x, y, h]: P3): P3 => {
    const { a, b, t, lo, hi } = at(s0 + x);
    const over = s0 + x - (a.q.s + (b.q.s - a.q.s) * t);
    const o = y < -1.7 ? hi - (y + 3) : hi - 1.3 + (lo + 0.9 - hi + 1.3) * ((y + 1.7) / 10.2);
    const [p, q] = [across(a.q, o), across(b.q, o)];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [p[0] + (q[0] - p[0]) * (t + over / l), p[1] + (q[1] - p[1]) * (t + over / l), h + TOP];
  };
  // Dry, trodden soil in the gap and under the bridge.
  const shaded = run.filter((e) => e.q.spans.length && underBridge(e.q));
  const [b0, b1] = [shaded[0]?.q.s ?? 1e9, shaded[shaded.length - 1]?.q.s ?? 1e9];
  const bare = (x: number, y: number) => Math.max(dug(x, 1) * 1.05, 0.9 * smooth((s0 + x - b0 + 3) / 4) * (1 - smooth((s0 + x - b1 - 1) / 4)), 0.2 * smooth((y - 6.4) / 2));
  const [x0, x1] = [run[0].q.s - s0, run[run.length - 1].q.s - s0];
  const n = Math.round((x1 - x0) / 2);
  const rows = plain ? 7 : 12;
  c.place = place;
  c.solid('road', () => c.sheet('grass', n, rows, (i, j) => { const [x, y] = [x0 + ((x1 - x0) * i) / n, -1.7 + (10.3 * j) / rows]; return [x, y, z(x, y)]; }, (p) => bare(p[0], p[1]), (p) => 0.86 + 0.14 * smooth((p[1] + 2) / 3)));
  c.place = null;
  // The gutter is a flat edge to a wheel.
  c.solid('road', () => c.strip('cast', run.map((e) => P(e.q, e.l.b + 1.3, e.l.z + 0.02)), run.map((e) => P(e.q, e.l.b - 0.1, e.l.z))), 0, true);
  // The gutter at its foot, soil along the road, and the rail, open where the road is dug up.
  c.sweep('cast', run.map((e) => P(e.q, e.l.b + 0.45, e.l.z)), [[0.62, 0.02], [0.62, 0.22], [0.46, 0.22], [0.36, -0.16], [-0.12, -0.16], [-0.22, 0.05], [-0.5, 0.03]], { color: '#cfcdc4' });
  c.solid('road', () => c.strip('dirt', run.map((e) => P(e.q, e.r.a + 0.1, e.r.z - 0.06)), run.map((e) => P(e.q, e.r.a - 1.4, e.r.z - 0.09)), { color: '#e4ddd0' }), -0.03);
  for (const [f, g] of [[run[0].q.s, s0], [s0 + GAP.long, run[run.length - 1].q.s]]) {
    const path = [f, ...run.map((e) => e.q.s).filter((s) => s > f + 0.5 && s < g - 0.5), g].filter((s) => at(s).zh - at(s).zl > 0.8);
    if (path.length > 1) parapet(path.reverse().map((s) => { const k = at(s); return place([s - s0, -2.65, k.zh]); }), ['service', 'nb', 'pocket', 'merge']);
  }
  return { run, z, place, bare };
}
/** Is 26th Street's bridge over this station's slope? Its parts carry no span here, so ask the map's service road: level and wide. */
let bridgeAt: [number, number] = [1e9, 1e9];
const underBridge = (q: Station) => q.s >= bridgeAt[0] && q.s <= bridgeAt[1];

/** The far side of the covered lane's roof at a station (m across). */
export const roofRight = (q: Station) => ROOF.get(q) ?? least(q);
const least = (q: Station) => { const [u, l, f] = [spanOf(q, 'upper'), spanOf(q, 'lane')!, spanOf(q, 'flyover')]; return f ? Math.max(f.b + 0.52, l.b + 1.2) : Math.max(u ? u.b + 1.9 : -Infinity, l.b + 1.7); };
/** How high the road or the ground over the covered lane lies. */
const lidZ = (q: Station) => spanOf(q, 'upper')?.z ?? 0;
const ROOF = new WeakMap<Station, number>();
/** Its side as one smooth line: it swings out before the road above bends, not in steps. */
function smoothRoof(low: Station[]) {
  for (const run of runs(low, (q) => (covered(q) ? q : null))) {
    const at = (list: number[], i: number) => list[Math.max(0, Math.min(list.length - 1, i))];
    const need = run.map(least);
    const wide = need.map((v, i) => Math.max(...[-3, -2, -1, 0, 1, 2, 3].map((d) => { const o = run[Math.max(0, Math.min(run.length - 1, i + d))]; return spanOf(o, 'flyover') ? v : at(need, i + d); })));
    let line = wide;
    for (let k = 0; k < 2; k++) line = line.map((_, i) => [-1, 0, 1].reduce((s, d) => s + at(line, i + d), 0) / 3);
    // Along the flyover it's that road's own edge.
    run.forEach((q, i) => ROOF.set(q, spanOf(q, 'flyover') ? need[i] : Math.max(need[i], line[i])));
  }
}

/** Where a map point lies among a run of stations, evenly from one to the next: how far across, and how far from the first and the last (m along). */
function among(run: Station[], p: Point) {
  const ahead = (q: Station) => (p[0] - q.p[0]) * -q.n[1] + (p[1] - q.p[1]) * q.n[0];
  let i = 1;
  while (i < run.length - 1 && ahead(run[i]) > 0) i++;
  const [a, b] = [run[i - 1], run[i]];
  const [u, v] = [ahead(a), ahead(b)];
  const t = Math.max(0, Math.min(1, u / (u - v || 1)));
  const o = (q: Station) => (p[0] - q.p[0]) * q.n[0] + (p[1] - q.p[1]) * q.n[1];
  return { a, b, t, o: o(a) + (o(b) - o(a)) * t, from: ahead(run[0]), to: -ahead(run[run.length - 1]) };
}

/** Level ground's curbs are cut round where two roads meet: the smallest radius (m), and how fine it's measured. */
const LAND_R = { corner: 2.4, wedge: 1, cell: 0.6 };
/**
 * Level ground between roads: paving, and one curb all round that keeps the same
 * distance from every road and turns every corner in a curve. It's what's left of the area between `L` and `R` once
 * the roads are taken out, so it fits whatever way they cross.
 */
function level(c: Civil, run: Station[], chains: Lane[], round: { arc: P3[]; corner: P3 }[], done: Point[][], L: (q: Station) => number, R: (q: Station) => number, ontoCurb: (p: P3[]) => P3[], theirs: (p: Point) => boolean): P3[][] {
  const z = lidZ(run[0]) + TOP;
  const wide0 = (q: Station) => (q.lid ? spanOf(q, 'ramp')?.b ?? L(q) - 8 : L(q));
  const pts = run.flatMap((q) => [across(q, wide0(q)), across(q, R(q))]);
  const [x0, y0, x1, y1] = [Math.min(...pts.map((p) => p[0])) - 1, Math.min(...pts.map((p) => p[1])) - 1, Math.max(...pts.map((p) => p[0])) + 1, Math.max(...pts.map((p) => p[1])) + 1];
  const h = plain ? LAND_R.cell * 1.6 : LAND_R.cell;
  const [nx, ny] = [Math.ceil((x1 - x0) / h), Math.ceil((y1 - y0) / h)];
  const at = (i: number, j: number): Point => [x0 + i * h, y0 + j * h];
  // How far each spot is from the nearest road's edge, and inside which strip between two halves of one street.
  const roadsUp = chains.filter((l) => ['upper', 'bridge', 'flyover', 'ramp'].includes(l.roads[0].part!)).map((l) => l.path.slice(1).map((b, i) => ({ a: l.path[i], b, w0: l.w[i] / 2 + l.room[i], w1: l.w[i + 1] / 2 + l.room[i + 1], bridge: l.roads[0].part === 'bridge' })).filter(({ a, b }) => Math.max(a[0], b[0]) > x0 - 12 && Math.min(a[0], b[0]) < x1 + 12 && Math.max(a[1], b[1]) > y0 - 12 && Math.min(a[1], b[1]) < y1 + 12 && Math.max(Math.abs(a[2]), Math.abs(b[2])) < 0.5)).filter((l) => l.length);
  const fillets = round.filter(({ corner }) => corner[0] > x0 - 9 && corner[0] < x1 + 9 && corner[1] > y0 - 9 && corner[1] < y1 + 9 && Math.abs(corner[2]) < 0.5).map(({ arc, corner }) => [corner, ...arc].map((p): Point => [p[0], p[1]]));
  const edge = (p: Point): number => {
    // A corner that has its paving and its curb already.
    if (done.some((ring) => pointInRing(p, ring))) return -1;
    let d = Infinity;
    const left: number[] = [];
    for (const l of roadsUp) {
      let [best, side] = [Infinity, 0];
      for (const { a, b, w0, w1 } of l) {
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        const e = Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]) - w0 - (w1 - w0) * t;
        if (e < best) { best = e; side = dx * (p[1] - a[1]) - dy * (p[0] - a[0]); }
      }
      d = Math.min(d, best);
      if (l[0].bridge && side > 0) left.push(best);
    }
    // Between 26th Street's two halves: that strip is the bridge's own.
    if (left.length > 1 && left.every((e) => e < 9)) d = Math.min(d, -1);
    for (const ring of fillets) { let e = Infinity; ring.forEach((q, i) => { e = Math.min(e, distanceToSegment(p, q, ring[(i + 1) % ring.length])); }); d = Math.min(d, pointInRing(p, ring) ? -e : e); }
    return d;
  };
  const f = Array.from({ length: (nx + 1) * (ny + 1) }, (_, k) => edge(at(k % (nx + 1), Math.floor(k / (nx + 1)))));
  const within = (west: (q: Station) => number) => Array.from({ length: (nx + 1) * (ny + 1) }, (_, k) => { const g = among(run, at(k % (nx + 1), Math.floor(k / (nx + 1)))); const mix = (o: (q: Station) => number) => o(g.a) + (o(g.b) - o(g.a)) * g.t; return Math.min(g.o - mix(west) + 0.24, mix(R) - 0.36 - g.o, g.from, g.to - 0.2); });
  const w = within(L);
  // The paving goes on over the city's own ground up to the ramp beside it: one square in one color, no seam across.
  const paved = within(wide0);
  type Seg = [Point, Point];
  /** Where a value crosses `iso` over the grid. */
  const contour = (v: number[], iso: number): Seg[] => {
    const out: Seg[] = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => ({ p: at(a, b), v: v[b * (nx + 1) + a] - iso }));
      const cut: Point[] = [];
      let up = 0;
      k.forEach((a, e) => { const b = k[(e + 1) % 4]; if (a.v < 0 === b.v < 0) return; const t = a.v / (a.v - b.v); cut.push([a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t]); if (cut.length === 1) up = a.v; });
      if (cut.length < 2) continue;
      // The higher side on its left.
      for (let e = 0; e + 1 < cut.length; e += 2) out.push(up > 0 ? [cut[e], cut[e + 1]] : [cut[e + 1], cut[e]]);
    }
    return out;
  };
  // Cut round: only what a disc of that size inside the land can reach.
  const opened = (r: number) => { const inner = contour(f, r); return f.map((d, k) => { if (d >= r) return d; if (d < -0.8 || w[k] < -3) return -1; const p = at(k % (nx + 1), Math.floor(k / (nx + 1))); let e = Infinity; for (const [a, b] of inner) if (Math.abs(a[0] - p[0]) < r + 2 && Math.abs(a[1] - p[1]) < r + 2) e = Math.min(e, distanceToSegment(p, a, b)); return Math.max(-1, r - e); }); };
  const [wide, tight] = [opened(LAND_R.corner), opened(LAND_R.wedge)];
  // Between two roads that part at a small angle the tip may be sharper.
  const turnsOff = run.find((q) => q.lid)?.s ?? 0;
  const v = wide.map((d, k) => { const g = among(run, at(k % (nx + 1), Math.floor(k / (nx + 1)))); return g.a.s < turnsOff + 14 ? Math.max(d, tight[k]) : d; });
  type Q = { p: Point; v: number; w: number };
  const clip = (poly: Q[], of: (q: Q) => number): Q[] => poly.flatMap((a, i) => { const b = poly[(i + 1) % poly.length]; const [x, y] = [of(a), of(b)]; const out: Q[] = x >= 0 ? [a] : []; if (x >= 0 !== y >= 0) { const t = x / (x - y); out.push({ p: [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t], v: a.v + (b.v - a.v) * t, w: a.w + (b.w - a.w) * t }); } return out; });
  // Grass between the roads; along BGC's side of the upper one it's a sidewalk.
  const upper = chains.filter((l) => l.roads[0].part === 'upper').flatMap((l) => l.path.slice(1).map((b, i) => [l.path[i], b] as const));
  const walked = (p: Point) => {
    let [best, side] = [22, 0];
    for (const [a, b] of upper) { const [dx, dy] = [b[0] - a[0], b[1] - a[1]]; const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1); if (t < 0 || t > 1) continue; const d = Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]); if (d < best) { best = d; const { q } = locate(run, p); side = (p[0] - a[0] - dx * t) * q.n[0] + (p[1] - a[1] - dy * t) * q.n[1]; } }
    return side < 0;
  };
  // (A little lower where the city's own grass lies as well.)
  const put = (poly: Q[]) => { const middle: Point = [poly.reduce((s, q) => s + q.p[0], 0) / poly.length, poly.reduce((s, q) => s + q.p[1], 0) / poly.length]; const lie = z + (theirs(middle) ? 0.1 : 0.142); const paving = walked(middle); for (let i = 1; i + 1 < poly.length; i++) { const t = [poly[0], poly[i], poly[i + 1]]; if (paving) { c.tri('slab', t.map((q): P3 => [q.p[0], q.p[1], lie]) as [P3, P3, P3], t.map((q): P2 => [q.p[0], q.p[1]]) as [P2, P2, P2], rgb(WALK), [[0, 0, 1], [0, 0, 1], [0, 0, 1]]); continue; } c.tri('grass', t.map((q): P3 => [q.p[0], q.p[1], lie]) as [P3, P3, P3], t.map((q): P2 => [q.p[0], q.p[1]]) as [P2, P2, P2], [1, 1, 1], [[0, 0, 1], [0, 0, 1], [0, 0, 1]], t.map((q) => soilAt(q.p)) as P3); } };
  const near = 0.28;
  c.solid('curb', () => {
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const cell = (e: number): Q[] => [[e, j], [e + 1, j], [e + 1, j + 1], [e, j + 1]].map(([a, b]) => ({ p: at(a, b), v: v[b * (nx + 1) + a], w: paved[b * (nx + 1) + a] }));
      const whole = (q: Q[]) => !q.some((e) => e.w < 0 || e.v < near);
      const q = cell(i);
      if (whole(q)) {
        // As one piece along the row as far as it stays the same.
        let e = i;
        // Short enough to follow the hills, and a hair over its neighbors so no speck shows between them.
        while (e + 1 < nx && (e + 1 - i) * h < 4.8 && whole(cell(e + 1))) e++;
        const last = cell(e);
        const over = (o: Q, x: number, y: number): Q => ({ ...o, p: [o.p[0] + x * 0.03, o.p[1] + y * 0.03] });
        put([over(q[0], -1, -1), over(last[1], 1, -1), over(last[2], 1, 1), over(q[3], -1, 1)]);
        i = e;
        continue;
      }
      const land = clip(clip(q, (e) => e.w), (e) => e.v - near);
      if (land.length < 3) continue;
      put(land);
    }
  });
  // The curb, its road on the right.
  const key = (p: Point) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`;
  const inside = (p: Point) => { const [i, j] = [Math.min(nx - 1, Math.floor((p[0] - x0) / h)), Math.min(ny - 1, Math.floor((p[1] - y0) / h))]; const [s, t] = [(p[0] - x0) / h - i, (p[1] - y0) / h - j]; const g = (a: number, b: number) => w[(j + b) * (nx + 1) + i + a]; return (g(0, 0) * (1 - s) + g(1, 0) * s) * (1 - t) + (g(0, 1) * (1 - s) + g(1, 1) * s) * t > 0; };
  const segs = contour(v, 0.15).filter(([a, b]) => inside([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]));
  const next = new Map(segs.map((e) => [key(e[0]), e]));
  const starts = new Set(segs.map((e) => key(e[1])));
  const used = new Set<Seg>();
  const shores: P3[][] = [];
  for (const s of [...segs.filter((e) => !starts.has(key(e[0]))), ...segs]) {
    if (used.has(s)) continue;
    const line: Point[] = [s[0]];
    for (let e: Seg | undefined = s; e && !used.has(e); e = next.get(key(e[1]))) { used.add(e); line.push(e[1]); }
    const path = thin(line.map(([x, y]): P3 => [x, y, z]), plain ? 0.06 : 0.02);
    if (path.length < 2 || Civil.frame(path).at[path.length - 1] < 4) continue;
    kerb(c, ontoCurb(path), { closed: plain ? 'under' : true, color: CURBS, crease: 60 });
    // The road's line beside it, as far from it everywhere.
    const { right, at: along } = Civil.frame(path);
    if (along[along.length - 1] > 6) shores.push(path.map((p, i): P3 => [p[0] + right[i][0] * SHORE, p[1] + right[i][1] * SHORE, p[2] - TOP]));
  }
  return shores;
}
/** The line beside a curb that goes round a corner with the wall behind it. */
function beside(curb: P3[], wall: P3[]): P3[] {
  const { right } = Civil.frame(curb);
  const m = curb.length >> 1;
  const w = wall[wall.length >> 1];
  const s = Math.sign(right[m][0] * (curb[m][0] - w[0]) + right[m][1] * (curb[m][1] - w[1])) || 1;
  return curb.map((p, i): P3 => [p[0] + right[i][0] * s * SHORE, p[1] + right[i][1] * s * SHORE, p[2] - TOP]);
}
/** The line round the round end of a strip between the two halves of a street, a little back along both its sides. */
function aroundNose(l: P3, r: P3, on: Point): P3[] {
  const [mx, my] = [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2];
  const rad = Math.hypot(l[0] - r[0], l[1] - r[1]) / 2;
  const [ax, ay] = [(l[0] - r[0]) / 2 / rad, (l[1] - r[1]) / 2 / rad];
  const at = (x: number, y: number): P3 => [mx + ax * x + on[0] * y, my + ay * x + on[1] * y, l[2] - TOP];
  const [w, h] = [rad + SHORE, rad * 1.25 + SHORE];
  return [at(w, -1.5), ...Array.from({ length: 15 }, (_, i) => { const t = (i / 14) * Math.PI; return at(w * Math.cos(t), h * Math.sin(t)); }), at(-w, -1.5)];
}
/** The last stretch of an edge line up to the city's own: along the curb the whole way, in one even line round the corner or the island's end, from as far out as it runs itself to as far out as the city's. */
function hugCurbs(map: MapData, lines: { p: P3[]; w: number; yellow: boolean }[]) {
  const curbs = (map.streets?.curb ?? []).map((l) => unpack(l) as Point[]);
  const around = (map.streets?.around ?? []).map((l) => unpack(l) as Point[]);
  const left = new Set(around);
  const apart = (a: P3 | Point, b: P3 | Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  /** Where along a curb a spot is, and how far out on the road's side (its left). */
  const beside = (c: Point[], at: number[], q: P3 | Point) => {
    let best = { d: Infinity, s: 0, o: 0 };
    for (let i = 1; i < c.length; i++) {
      const [dx, dy] = [c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]];
      const l = Math.hypot(dx, dy) || 1;
      const on = Math.max(0, Math.min(l, ((q[0] - c[i - 1][0]) * dx + (q[1] - c[i - 1][1]) * dy) / l));
      const d = Math.hypot(q[0] - c[i - 1][0] - (dx / l) * on, q[1] - c[i - 1][1] - (dy / l) * on);
      if (d < best.d) best = { d, s: at[i - 1] + on, o: ((q[1] - c[i - 1][1]) * dx - (q[0] - c[i - 1][0]) * dy) / l < 0 ? -d : d };
    }
    return best;
  };
  for (const l of [...lines]) for (const back of [false, true]) {
    if (!lines.includes(l) || l.p.length < 2) continue;
    let p = back ? l.p.slice().reverse() : l.p.slice();
    const end = cityEnds(map, p[0]).find((e) => apart(e, p[0]) < 0.25);
    if (!end || Math.abs(p[0][2]) > 0.12) continue;
    // With the line it came from: one line up to there.
    const used: typeof lines = [l];
    while (Civil.frame(p).at[p.length - 1] < 60) {
      const tail = p[p.length - 1];
      const next = lines.filter((o) => !used.includes(o) && o.yellow === l.yellow && o.p.length > 1 && [o.p[0], o.p[o.p.length - 1]].some((e) => apart(e, tail) < 0.12 && Math.abs(e[2] - tail[2]) < 0.1));
      if (next.length !== 1) break;
      used.push(next[0]);
      const more = apart(next[0].p[0], tail) < 0.12 ? next[0].p : next[0].p.slice().reverse();
      p = [...p, ...more.slice(1)];
    }
    p = short(p, 0.4);
    const { at } = Civil.frame(p);
    let found: { c: Point[]; along: number[]; to: number; spots: { s: number; o: number }[] } | null = null;
    for (const c of curbs) {
      if (!c.some((q) => apart(q, p[0]) < 25)) continue;
      const along = Civil.frame(c.map(([x, y]): P3 => [x, y, 0])).at;
      const first = beside(c, along, p[0]);
      if (first.d > 0.9 || first.o < 0) continue;
      const spots = [first];
      for (let i = 1; i < p.length && at[i] < 34 && Math.abs(p[i][2]) < 0.12; i++) {
        const q = beside(c, along, p[i]);
        if (q.d > 1.9 || Math.abs(q.s - spots[i - 1].s) > 1.6) break;
        spots.push(q);
      }
      if (!found || spots.length > found.to + 1) found = { c, along, to: spots.length - 1, spots };
    }
    if (!found || at[found.to] < 5) continue;
    const { c, along, to, spots } = found;
    const dir = spots[to].s > spots[0].s ? 1 : -1;
    // On round the island's end as well, where that bit is ours.
    const ring = around.find((r) => [r[0], r[r.length - 1]].some((e) => apart(e, end) < 0.05));
    let [from, out] = [spots[0].s, Math.max(0.34, Math.min(0.5, spots[0].o))];
    // (A longer one runs on along the same median: drawn on its own, in the same color.)
    if (ring && Civil.frame(ring.map(([x, y]): P3 => [x, y, 0])).at[ring.length - 1] < 14) { const far = apart(ring[0], end) < 0.05 ? ring[ring.length - 1] : ring[0]; const q = beside(c, along, far); if (q.d < 0.9 && (q.s - from) * dir < 0) { from = q.s; out = Math.max(0.34, Math.min(0.5, q.o)); left.delete(ring); } }
    const reach = Math.abs(spots[to].s - from);
    const steps = Math.ceil(reach / 0.3);
    const on = (s: number): Point => { let i = 1; while (i < c.length - 1 && along[i] < s) i++; const f = Math.max(0, Math.min(1, (s - along[i - 1]) / (along[i] - along[i - 1] || 1))); return [c[i - 1][0] + (c[i][0] - c[i - 1][0]) * f, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * f]; };
    let base = Array.from({ length: steps + 1 }, (_, i) => on(from + (dir * reach * i) / steps));
    for (let r = 0; r < 6; r++) base = base.map((q, i) => (i && i < steps ? [(base[i - 1][0] + 2 * q[0] + base[i + 1][0]) / 4, (base[i - 1][1] + 2 * q[1] + base[i + 1][1]) / 4] : q));
    const offs = base.map((_, i) => out + (spots[to].o - out) * smooth(((reach * i) / steps - 4) / Math.max(1, reach - 4)));
    const side = base.map((_, i): Point => { const [a, b] = [base[Math.max(0, i - 1)], base[Math.min(steps, i + 1)]]; const m = (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1) * dir; return [-(b[1] - a[1]) / m, (b[0] - a[0]) / m]; });
    // Pulled tight like a string, no closer to the curb than that and little farther: a small jog in the curb doesn't show in the line.
    for (let r = 0; r < 240; r++) {
      const at = base.map((q, i): Point => [q[0] + side[i][0] * offs[i], q[1] + side[i][1] * offs[i]]);
      for (let i = 1; i < steps; i++) {
        const e = Math.min(i, steps - i, 4);
        const mid: Point = [(at[i - e][0] + at[i + e][0]) / 2, (at[i - e][1] + at[i + e][1]) / 2];
        const o = (mid[0] - base[i][0]) * side[i][0] + (mid[1] - base[i][1]) * side[i][1];
        offs[i] = Math.max(0.34, Math.min(Math.max(1.1, spots[to].o), (offs[i] + o) / 2));
      }
    }
    let line = base.map((q, i): P3 => {
      const [a, b] = [base[Math.max(0, i - 1)], base[Math.min(steps, i + 1)]];
      const m = (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1) * dir;
      const o = offs[i];
      let z = p[to][2];
      for (let k = 0, d = Infinity; k <= to; k++) { const e = apart(p[k], q); if (e < d) [d, z] = [e, p[k][2]]; }
      return [q[0] - ((b[1] - a[1]) / m) * o, q[1] + ((b[0] - a[0]) / m) * o, z];
    });
    line = line.concat(p.slice(to + 1));
    for (const o of used) lines.splice(lines.indexOf(o), 1);
    lines.push({ p: line, w: l.w, yellow: l.yellow });
    break;
  }
  // The others as they are, in the color of the line that comes to them.
  for (const r of left) {
    const p = r.map(([x, y]): P3 => [x, y, 0]);
    let yellow = false;
    for (const end of [0, p.length - 1]) for (const l of lines) for (const e of [l.p[0], l.p[l.p.length - 1]]) if (l.yellow && !yellow && Math.abs(e[2]) < 0.2 && apart(e, p[end]) < 1.6) {
      yellow = true;
      // From that one's very end, eased over to its own way.
      const [dx, dy] = [e[0] - p[end][0], e[1] - p[end][1]];
      const fine = short(end ? p.slice().reverse() : p, 2);
      const { at } = Civil.frame(fine);
      p.splice(0, p.length, ...fine.map((q, i): P3 => { const s = 1 - smooth(at[i] / 14); return [q[0] + dx * s, q[1] + dy * s, q[2]]; }));
      break;
    }
    lines.push({ p, w: 0.15, yellow });
  }
}
/** From its start eased over to end in `to`, in the way `u` it's coming from. */
function easeOnto(l: P3[], to: P3 | Point, u: Point, long: number): P3[] {
  let p = short(l, 0.8);
  while (p.length > 3 && (p[0][0] - to[0]) * u[0] + (p[0][1] - to[1]) * u[1] < 0.6) p.shift();
  const off = (p[0][0] - to[0]) * -u[1] + (p[0][1] - to[1]) * u[0];
  const { at: d } = Civil.frame(p);
  const way = Math.min(long, d[d.length - 1] * 0.9);
  p = p.map((q, k): P3 => { const s = off * (1 - smooth(d[k] / way)); return [q[0] + u[1] * s, q[1] - u[0] * s, q[2]]; });
  return [[to[0], to[1], p[0][2]], ...p];
}
/**
 * The lines round the medians and islands outside C5's cut (`Streets.rings`), each in one go: C5's own
 * lines stop there and meet them. Not beside a painted wedge in front of an island, whose sides run on
 * into the lines. And where two ways lie side by side with no strip between them, from one median's end
 * to the next one's: a double yellow line.
 */
function closeRings(map: MapData, lines: { p: P3[]; w: number; yellow: boolean }[], wedges: P3[][], chains: Lane[]) {
  type Line = (typeof lines)[number];
  const flat = (p: P3 | Point) => Math.abs(p[2] ?? 0) < 0.3;
  const far = (a: P3 | Point, b: P3 | Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const size = (p: P3[]) => p.reduce((s, q, i) => (i ? s + far(q, p[i - 1]) : 0), 0);
  /** Spots in squares, to find the ones near another. */
  const cells = (list: (P3 | Point)[], r: number) => {
    const m = new Map<string, (P3 | Point)[]>();
    for (const p of list) { const k = `${Math.floor(p[0] / r)},${Math.floor(p[1] / r)}`; const e = m.get(k); if (e) e.push(p); else m.set(k, [p]); }
    return (p: P3 | Point): number => { let d = Infinity; const [i, j] = [Math.floor(p[0] / r), Math.floor(p[1] / r)]; for (let x = i - 1; x <= i + 1; x++) for (let y = j - 1; y <= j + 1; y++) for (const q of m.get(`${x},${y}`) ?? []) d = Math.min(d, far(p, q)); return d; };
  };
  const rings = (map.streets?.rings ?? []).map((r) => ({ p: short((unpack(r.p) as Point[]).map(([x, y]): P3 => [x, y, 0]), 0.4), yellow: !!r.yellow }));
  const byWedge = cells(wedges.flatMap((g) => short(g, 0.4)).filter(flat), 5);
  const byLine = cells(lines.flatMap((l) => (size(l.p) > 4.5 ? short(l.p, 0.4) : [])).filter(flat), 1.2);
  // In front of a wedge an island's end needs no line of its own.
  const kept: Line[] = [];
  for (const r of rings) {
    const off = r.p.map((q) => byWedge(q) < 4.5 && byLine(q) > 0.5);
    for (let i = 0; i < off.length; ) { let j = i; while (j < off.length && off[j] === off[i]) j++; if (!off[i] && i > 0 && j < off.length && (j - i) * 0.4 < 5) for (let k = i; k < j; k++) off[k] = true; i = j; }
    if (!off.some(Boolean) || off.filter(Boolean).length < 4) { kept.push({ p: r.p, w: 0.14, yellow: r.yellow }); continue; }
    for (const t of runs(r.p.map((_, i) => i), (i: number) => (off[i] ? null : r.p[i]))) if (size(t) > 9) kept.push({ p: t, w: 0.14, yellow: r.yellow });
  }
  /** Without the small jogs of the curb it follows: no point moves more than a few centimeters. */
  const soft = (p: P3[], most = 0.07): P3[] => {
    const q = short(p, 0.4);
    const round = far(q[0], q[q.length - 1]) < 0.02;
    let o = q;
    const n = q.length;
    for (let k = 0; k < 14; k++) o = o.map((e, i) => { const [a, b] = i && i < n - 1 ? [o[i - 1], o[i + 1]] : round ? [o[n - 2], o[1]] : [e, e]; return [(a[0] + 2 * e[0] + b[0]) / 4, (a[1] + 2 * e[1] + b[1]) / 4, e[2]]; });
    return thin(o.map((e, i): P3 => { const d = far(e, q[i]); const t = d > most ? most / d : 1; return [q[i][0] + (e[0] - q[i][0]) * t, q[i][1] + (e[1] - q[i][1]) * t, e[2]]; }), 0.004);
  };
  /** A line on from the end of a wedge's side: in one even curve. */
  const into = (l: P3[], g: P3): P3[] => {
    const w = wedges.find((e) => e[0] === g || e[e.length - 1] === g)!;
    const q = short(w[0] === g ? w : w.slice().reverse(), 0.5);
    const back = q[Math.min(q.length - 1, 6)];
    const p = short(l, 0.5);
    const { at } = Civil.frame(p);
    const k = Math.min(p.length - 2, at.findIndex((d) => d > Math.min(12, at[at.length - 1] * 0.6)));
    if (k < 2) return [g, ...p];
    const [a, b] = [far(g, back) || 1, far(p[k], p[k + 1]) || 1];
    const d = far(g, p[k]);
    const [u, v]: Point[] = [[((g[0] - back[0]) / a) * d, ((g[1] - back[1]) / a) * d], [((p[k + 1][0] - p[k][0]) / b) * d, ((p[k + 1][1] - p[k][1]) / b) * d]];
    const n = Math.ceil(d / 0.5);
    return [...Array.from({ length: n }, (_, i): P3 => { const t = i / n; const [h0, h1, h2, h3] = [2 * t ** 3 - 3 * t * t + 1, t ** 3 - 2 * t * t + t, -2 * t ** 3 + 3 * t * t, t ** 3 - t * t]; return [g[0] * h0 + u[0] * h1 + p[k][0] * h2 + v[0] * h3, g[1] * h0 + u[1] * h1 + p[k][1] * h2 + v[1] * h3, g[2] + (p[k][2] - g[2]) * t]; }), ...p.slice(k)];
  };
  // C5's own lines that start at one with a corner as well.
  for (const l of lines) for (const end of [0, 1]) {
    if (size(l.p) < 9) continue;
    const p = end ? l.p.slice().reverse() : l.p;
    const g = wedges.flatMap((e) => [e[0], e[e.length - 1]]).find((e) => Math.abs(e[2] - p[0][2]) < 0.3 && far(e, p[0]) < 0.3);
    if (!g || !flat(p[0])) continue;
    const n = into(p, g);
    if (n.some((q) => Math.min(...p.map((e) => far(e, q))) > 0.8)) continue;
    l.p = end ? n.reverse() : n;
  }
  // A little back from C5's cut, where the two curbs may be a few centimeters off each other. And into the side of the wedge in front of an island.
  for (const r of kept) if (far(r.p[0], r.p[r.p.length - 1]) > 0.05) for (const end of [0, 1]) {
    if (end) r.p.reverse();
    const e = r.p[0];
    const inn = r.p[Math.min(r.p.length - 1, 10)];
    const m = far(e, inn) || 1;
    const u: Point = [(inn[0] - e[0]) / m, (inn[1] - e[1]) / m];
    const other = kept.some((o) => o !== r && [o.p[0], o.p[o.p.length - 1]].some((q) => far(q, e) < 0.6));
    const side = other ? null : wedges.flatMap((g) => [g[0], g[g.length - 1]]).filter((g) => flat(g) && far(g, e) < 5 && Math.abs((g[0] - e[0]) * u[1] - (g[1] - e[1]) * u[0]) < 1.6).sort((a, b) => far(a, e) - far(b, e))[0];
    if (side && size(r.p) > 6) r.p = into(r.p, side);
    else if (!other && size(r.p) > 8 && lines.some((l) => size(l.p) > 4.5 && l.p.some((q) => flat(q) && far(q, e) < 8 && (q[0] - e[0]) * u[0] + (q[1] - e[1]) * u[1] < -0.3 && Math.abs((q[0] - e[0]) * u[1] - (q[1] - e[1]) * u[0]) < 2))) { let gone = 0; while (r.p.length > 4 && gone < 1.4) { gone += far(r.p[0], r.p[1]); r.p.shift(); } }
    if (end) r.p.reverse();
  }
  for (const r of kept) r.p = soft(r.p);
  // Two ways side by side: the line between them, half way.
  const sides: { p: Point[]; }[] = [];
  const left = (p: Point[], half: (i: number) => number) => p.map((q, i): Point => { const [a, b] = [p[Math.max(0, i - 1)], p[Math.min(p.length - 1, i + 1)]]; const m = far(a, b) || 1; return [q[0] - ((b[1] - a[1]) / m) * half(i), q[1] + ((b[0] - a[0]) / m) * half(i)]; });
  for (const l of chains) {
    const n = Math.ceil(l.at[l.at.length - 1] / 2);
    if (!l.roads[0].oneway) continue;
    const at = Array.from({ length: n + 1 }, (_, i) => onLane(l, (l.at[l.at.length - 1] * i) / n));
    const p = left(at.map((e): Point => [e.p[0], e.p[1]]), (i) => at[i].half);
    for (const t of runs(at.map((_, i) => i), (i: number) => (Math.abs(at[i].p[2]) < 0.3 ? p[i] : null))) if (t.length > 4) sides.push({ p: t });
  }
  for (const r of map.roads) if (!r.part && r.oneway && r.cls === 'major' && !r.scenery && !(r.z ?? []).some((z) => Math.abs(z) > 0.3)) { const p = short(r.points.map(([x, y]): P3 => [x, y, 0]), 2).map((q): Point => [q[0], q[1]]); if (chains.some((l) => l.path.some((q) => p.some((e, i) => i % 8 === 0 && far(e, q) < 30)))) sides.push({ p: left(p, () => r.w / 2) }); }
  const onRing = cells(kept.flatMap((l) => short(l.p, 0.4)), 1.2);
  const planting = greenAt(map);
  const between: Point[][] = [];
  sides.forEach((a, k) => {
    const mids = a.p.map((q, i): Point | null => {
      const [u, v] = [a.p[Math.max(0, i - 1)], a.p[Math.min(a.p.length - 1, i + 1)]];
      const m = far(u, v) || 1;
      const way: Point = [(v[0] - u[0]) / m, (v[1] - u[1]) / m];
      let best: { gap: number; p: Point } | null = null;
      for (let j = k + 1; j < sides.length; j++) for (let i2 = 1; i2 < sides[j].p.length; i2++) {
        const [e, f] = [sides[j].p[i2 - 1], sides[j].p[i2]];
        if (Math.abs(e[0] - q[0]) > 8 || Math.abs(e[1] - q[1]) > 8) continue;
        const l2 = far(e, f) || 1;
        if (((f[0] - e[0]) * way[0] + (f[1] - e[1]) * way[1]) / l2 > -0.9) continue;
        const t = Math.max(0, Math.min(1, ((q[0] - e[0]) * (f[0] - e[0]) + (q[1] - e[1]) * (f[1] - e[1])) / l2 / l2));
        const o: Point = [e[0] + (f[0] - e[0]) * t, e[1] + (f[1] - e[1]) * t];
        const gap = (o[0] - q[0]) * -way[1] + (o[1] - q[1]) * way[0];
        if (gap > -3.2 && gap < 3.2 && far(o, q) < 3.4 && (!best || Math.abs(gap) < Math.abs(best.gap))) best = { gap, p: [(o[0] + q[0]) / 2, (o[1] + q[1]) / 2] };
      }
      return best && onRing(best.p) > 1.1 && !planting(best.p) ? best.p : null;
    });
    for (const t of runs(mids, (p: Point | null) => p)) if (t.length > 4) between.push(t);
  });
  for (let i = 0; i < between.length; i++) for (let j = 0; j < between.length; j++) {
    const [a, b] = [between[i], between[j]];
    if (i === j) continue;
    const m = far(a[a.length - 1], b[0]) < 5 ? [...a, ...b.slice(2)] : far(a[a.length - 1], b[b.length - 1]) < 5 ? [...a, ...b.slice().reverse().slice(2)] : far(a[0], b[0]) < 5 ? [...a.slice().reverse(), ...b.slice(2)] : null;
    if (m) { between[Math.min(i, j)] = m; between.splice(Math.max(i, j), 1); i = -1; break; }
  }
  const doubles: P3[][] = [];
  const tips = kept.flatMap((l) => short(l.p, 0.4));
  for (const run of between) {
    // On to the ends of the two medians it runs between.
    let p = run.slice();
    let whole = true;
    for (const end of [0, 1]) {
      if (end) p.reverse();
      const [a, b] = [p[0], p[Math.min(4, p.length - 1)]];
      const m = far(a, b) || 1;
      const u: Point = [(a[0] - b[0]) / m, (a[1] - b[1]) / m];
      const to = tips.map((q) => ({ q, on: (q[0] - a[0]) * u[0] + (q[1] - a[1]) * u[1], off: Math.abs((q[0] - a[0]) * u[1] - (q[1] - a[1]) * u[0]) })).filter((e) => e.on > -4 && e.on < 40 && e.off < 1.5 + Math.max(0, e.on) * 0.12).sort((x, y) => x.on + x.off - y.on - y.off)[0];
      if (to) { p = p.filter((q) => far(q, to.q) > 3); p.unshift([to.q[0], to.q[1]]); } else whole = false;
      if (end) p.reverse();
    }
    // Not across a junction.
    if (!whole || p.length < 3 || p.some((q) => map.crossings.some((x) => far(x.c, q) < 12)) || map.junctions.some((x) => !x.part && Math.abs(x.z) < 0.5 && x.ring.length > 2 && pointInRing(p[Math.floor(p.length / 2)], x.ring))) continue;
    let fine = short(p.map(([x, y]): P3 => [x, y, 0]), 1.5);
    for (let k = 0; k < 60; k++) fine = fine.map((q, i) => (i && i < fine.length - 1 ? [(fine[i - 1][0] + 2 * q[0] + fine[i + 1][0]) / 4, (fine[i - 1][1] + 2 * q[1] + fine[i + 1][1]) / 4, 0] : q));
    doubles.push(fine);
  }
  // C5's own lines stop where one of these runs.
  const near = cells([...kept.flatMap((l) => short(l.p, 0.4)), ...doubles.flatMap((p) => short(p, 0.4))], 1.2);
  const cutAt: { l: Line; end: 0 | 1 }[] = [];
  for (const l of lines.slice()) {
    if (!l.p.some(flat)) continue;
    const p = short(l.p, 0.3);
    if (!p.some((q) => flat(q) && near(q) < 1.15)) continue;
    lines.splice(lines.indexOf(l), 1);
    const on = p.map((q) => !(flat(q) && near(q) < 1.15));
    for (let i = 0; i < p.length; ) { let j = i; while (j < p.length && on[j] === on[i]) j++; const t = p.slice(i, j); if (on[i] && size(t) > 0.8) { const n = { ...l, p: t }; lines.push(n); if (i > 0) cutAt.push({ l: n, end: 0 }); if (j < p.length) cutAt.push({ l: n, end: 1 }); } i = j; }
  }
  // And meet it.
  const used = new Map<Line, Set<0 | 1>>();
  for (const r of kept) if (far(r.p[0], r.p[r.p.length - 1]) > 0.05) for (const at of [0, r.p.length - 1]) {
    const e = r.p[at];
    if (kept.some((o) => o !== r && [o.p[0], o.p[o.p.length - 1]].some((q) => far(q, e) < 0.6))) continue;
    const inward = short(r.p, 0.4).at(at ? -13 : 12) ?? r.p[at ? 0 : r.p.length - 1];
    const m = far(e, inward) || 1;
    const u: Point = [(e[0] - inward[0]) / m, (e[1] - inward[1]) / m];
    const next = lines.flatMap((l) => ([0, 1] as const).map((end) => ({ l, end, q: end ? l.p[l.p.length - 1] : l.p[0] }))).filter((c) => !used.get(c.l)?.has(c.end) && flat(c.q) && size(c.l.p) > 4.5 && far(c.q, e) < 8).map((c) => ({ ...c, on: (c.q[0] - e[0]) * u[0] + (c.q[1] - e[1]) * u[1], off: Math.abs((c.q[0] - e[0]) * u[1] - (c.q[1] - e[1]) * u[0]) })).filter((c) => c.on > -1.3 && c.off < 1.3 + Math.max(0, c.on) * 0.3).sort((a, b) => far(a.q, e) - far(b.q, e))[0];
    if (!next) continue;
    const p = soft(easeOnto(next.end ? next.l.p.slice().reverse() : next.l.p, e, u, 16), 0.12);
    next.l.p = next.end ? p.reverse() : p;
    used.set(next.l, new Set([...(used.get(next.l) ?? []), next.end]));
  }
  // What's left of them past an island's end leads nowhere.
  const ends = lines.flatMap((l) => [l.p[0], l.p[l.p.length - 1]]);
  for (const { l } of cutAt) if (lines.includes(l) && size(l.p) < 45 && !used.has(l)) {
    const others = [l.p[0], l.p[l.p.length - 1]].filter((q) => ends.some((e) => e !== q && far(e, q) < 0.3 && Math.abs(e[2] - q[2]) < 0.3) || wedges.some((g) => [g[0], g[g.length - 1]].some((e) => far(e, q) < 0.3)));
    if (!others.length) lines.splice(lines.indexOf(l), 1);
  }
  lines.push(...kept);
  // Pieces of one color that meet are one line: no hairline between them.
  const near2 = (p: P3, q: P3) => Math.abs(p[0] - q[0]) < 0.03 && Math.abs(p[1] - q[1]) < 0.03 && Math.abs(p[2] - q[2]) < 0.1;
  const left2 = lines.filter((l) => size(l.p) > 1.5 && !near2(l.p[0], l.p[l.p.length - 1]) && Math.min(...[l.p[0], l.p[l.p.length - 1]].map((q) => near(q))) < 1.2);
  for (let i = 0; i < left2.length; i++) for (let j = i + 1; j < left2.length; j++) {
    const [a, b] = [left2[i], left2[j]];
    if (a.yellow !== b.yellow) continue;
    const [p, q] = [a.p, b.p];
    const m = near2(p[p.length - 1], q[0]) ? [...p, ...q.slice(1)] : near2(p[p.length - 1], q[q.length - 1]) ? [...p, ...q.slice().reverse().slice(1)] : near2(p[0], q[q.length - 1]) ? [...q, ...p.slice(1)] : near2(p[0], q[0]) ? [...q.slice().reverse(), ...p.slice(1)] : null;
    if (!m) continue;
    a.p = m;
    left2.splice(j, 1);
    lines.splice(lines.indexOf(b), 1);
    j = i;
    if (near2(m[0], m[m.length - 1])) break;
  }
  for (const p of doubles) for (const side of [0.17, -0.17]) lines.push({ p: left(p.map((q): Point => [q[0], q[1]]), () => side).map(([x, y]): P3 => [x, y, 0]), w: 0.14, yellow: true });
}
/** The ends of the city's own edge lines round a spot. */
const cityEnds = (map: MapData, p: P3): Point[] => {
  let ends = endsOf.get(map);
  if (!ends) endsOf.set(map, (ends = [...(map.streets?.edge ?? []), ...(map.streets?.around ?? [])].flatMap((l) => { const q = unpack(l) as Point[]; return [q[0], q[q.length - 1]]; })));
  return ends.filter((q) => Math.abs(q[0] - p[0]) < 32 && Math.abs(q[1] - p[1]) < 32 && Math.hypot(q[0] - p[0], q[1] - p[1]) < 32);
};
const endsOf = new WeakMap<MapData, Point[]>();
/** Is a spot on the city's own asphalt? */
function tarOf(map: MapData): (p: P3) => boolean {
  const shapes = (map.streets?.main ?? []).map((q) => { const rings = q.map((r) => unpack(r) as Point[]); const [xs, ys] = [rings[0].map((e) => e[0]), rings[0].map((e) => e[1])]; return { rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }; });
  return ([x, y, z]) => Math.abs(z) < 0.2 && shapes.some(({ rings, box }) => x > box[0] && x < box[2] && y > box[1] && y < box[3] && pointInRing([x, y], rings[0]) && !rings.slice(1).some((h) => pointInRing([x, y], h)));
}
/** Where one of C5's roads ends at a crossing of the city's: its edge line goes on along the curb there, round the corner or the island's end, to where the city's own line starts. */
function onAlong(map: MapData): (p: P3, way: Point, side: 1 | -1, to?: Point[]) => P3[] | null {
  const fine = (l: Point[]) => l.flatMap((q, i): Point[] => { const a = l[i - 1]; if (!a) return [q]; const n = Math.max(1, Math.ceil(Math.hypot(q[0] - a[0], q[1] - a[1]) / 0.7)); return Array.from({ length: n }, (_, k): Point => [a[0] + ((q[0] - a[0]) * (k + 1)) / n, a[1] + ((q[1] - a[1]) * (k + 1)) / n]); });
  const near = (l: Point[], p: P3) => l.some((q) => Math.abs(q[0] - p[0]) < 45 && Math.abs(q[1] - p[1]) < 45);
  const [curbs, edges] = [map.streets?.curb ?? [], [...(map.streets?.edge ?? []), ...(map.streets?.around ?? [])]].map((k) => k.map((l) => unpack(l) as Point[]));
  return (p, way, side, to) => {
    const lines = curbs.filter((l) => l.length > 1 && near(l, p)).map(fine);
    const ends = to ?? edges.filter((l) => near(l, p)).flatMap((l) => [l[0], l[l.length - 1]]);
    const m = Math.hypot(...way) || 1;
    const u: Point = [way[0] / m, way[1] / m];
    // The curb beside it, and which way along that it goes.
    let [k, i, d] = [-1, 0, 2.4];
    lines.forEach((l, a) => l.forEach((q, b) => { const e = Math.hypot(q[0] - p[0], q[1] - p[1]); if (e < d && ((q[0] - p[0]) * u[1] - (q[1] - p[1]) * u[0]) * side > 0) [k, i, d] = [a, b, e]; }));
    // Straight on into a street of the city's: over to its line in one gentle curve.
    const straight = (): P3[] | null => {
      const t = to ? undefined : ends.map((e) => ({ e, on: (e[0] - p[0]) * u[0] + (e[1] - p[1]) * u[1], off: (e[0] - p[0]) * u[1] - (e[1] - p[1]) * u[0] })).filter((e) => e.on > 0.3 && e.on < 11 && Math.abs(e.off) < 1.1 && !ends.some((o) => Math.hypot(o[0] - p[0], o[1] - p[1]) < e.on * 0.6)).sort((a, b) => a.on - b.on)[0];
      return t ? [p, ...Array.from({ length: 6 }, (_, j): P3 => { const f = (j + 1) / 6; const o = t.off * smooth(f); return [p[0] + u[0] * t.on * f + u[1] * o, p[1] + u[1] * t.on * f - u[0] * o, p[2]]; })] : null;
    };
    const first = straight();
    if (first || k < 0) return first;
    const turn = (l: Point[], b: number): 1 | -1 => { const [e, f] = [l[Math.max(0, b - 1)], l[Math.min(l.length - 1, b + 1)]]; return (f[0] - e[0]) * u[0] + (f[1] - e[1]) * u[1] > 0 ? 1 : -1; };
    let dir = turn(lines[k], i);
    const used = new Set([k]);
    const path: Point[] = [];
    for (let far = 0; far < 60; far++) {
      const l = lines[k];
      path.push(l[i]);
      const [e, f] = [path[Math.max(0, path.length - 2)], l[i + dir] ?? l[i]];
      const h = Math.hypot(f[0] - e[0], f[1] - e[1]) || 1;
      const out: Point = [-((f[1] - e[1]) / h) * side, ((f[0] - e[0]) / h) * side];
      const q: Point = [l[i][0] + out[0] * 0.35, l[i][1] + out[1] * 0.35];
      const end = path.length > 3 ? ends.find((t) => Math.hypot(t[0] - q[0], t[1] - q[1]) < 0.9) : undefined;
      if (end) {
        const { right } = Civil.frame(path.map(([x, y]): P3 => [x, y, 0]));
        const n = path.length - 1;
        const last = Math.abs((end[0] - path[n][0]) * right[n][0] + (end[1] - path[n][1]) * right[n][1]);
        // As far from the curb as its own line at first, and as the city's at last.
        let line = path.map((e, j): P3 => { const o = d + (last - d) * smooth(j / Math.min(n, 12)); return [e[0] - right[j][0] * side * o, e[1] - right[j][1] * side * o, p[2]]; });
        for (let r = 0; r < 3; r++) line = line.map((e, j) => (j && j < n ? ([0, 1, 2].map((a) => (line[j - 1][a] + 2 * e[a] + line[j + 1][a]) / 4) as P3) : e));
        return [p, ...line.slice(1, -1), [end[0], end[1], p[2]]];
      }
      if (l[i + dir]) { i += dir; continue; }
      // On to the next piece of curb.
      const tip = l[i];
      let best = 6;
      let next: [number, number, 1 | -1] | null = null;
      for (const [a, o] of lines.entries()) if (!used.has(a)) for (const b of [0, o.length - 1]) { const g = Math.hypot(o[b][0] - tip[0], o[b][1] - tip[1]); if (g < best) { best = g; next = [a, b, b ? -1 : 1]; } }
      if (!next) return null;
      [k, i, dir] = next;
      used.add(k);
    }
    return null;
  };
}
/** From a level island's curb to the middle of the line beside it (m): as far as a road's own line is from its edge. */
const SHORE = 0.77;

/** The covered lane: BGC's street runs on over it. Posts, beams, lights, the upper road's curbs and its parapet. */
function roof(c: Civil, low: Station[], P: Put, parapet: Wall, curb: (path: P3[], except: C5Part[]) => void, glows: Works['glows'], chains: Lane[], round: { arc: P3[]; corner: P3 }[], paved: Point[][], ontoCurb: (p: P3[]) => P3[], theirs: (p: Point) => boolean): P3[][] {
  const shores: P3[][] = [];
  for (const run of runs(low, (q) => (covered(q) ? q : null))) {
    const z = lidZ;
    // The open ground up there: from where the road above bends away to the lid's end.
    const free = (() => { const i = run.findIndex((q) => q.lid); return i < 0 ? Infinity : run[Math.max(0, i - 13)].s; })();
    const [L, R] = [(q: Station) => westEdge(q), roofRight];
    // Lanes above and below, the slab between them.
    c.solid('road', () => c.strip('tar', run.map((q) => P(q, R(q), z(q) - 0.03)), run.map((q) => P(q, L(q) - 0.2, z(q) - 0.03))), -0.03);
    if (free < Infinity) shores.push(...level(c, run.filter((q) => q.s >= free - 8), chains, round, paved, L, R, ontoCurb, theirs));
    c.solid('post', () => c.strip('cast', run.map((q) => P(q, L(q), z(q) - 0.75)), run.map((q) => P(q, R(q), z(q) - 0.75)), { color: '#c9c6bc', down: true }));
    c.sweep('cast', run.map((q) => P(q, R(q), z(q))), [[-0.1, -0.95], [0.08, -0.95], [0.12, -0.9], [0.12, 0]], { color: '#e2dfd6' });
    // Under the flyover the lid's edge is that one's own wall.
    for (const t of runs(run, (q) => ((spanOf(q, 'flyover')?.z ?? 0) > STEP - 0.05 ? null : P(q, R(q), z(q))))) parapet(t, ['upper', 'lane', 'flyover']);
    // Its curbs along its own edges: it bends away from C5 here and there.
    const over = new Set(run);
    for (const lane of chains) if (lane.roads[0].part === 'upper') {
      const n = Math.ceil(lane.at[lane.at.length - 1] / 3);
      const on = Array.from({ length: n + 1 }, (_, i) => (i / n) * lane.at[lane.at.length - 1]);
      for (const t of runs(on, (s: number) => { const { p } = onLane(lane, s); const { q, o } = locate(low, [p[0], p[1]]); return over.has(q) && q.s < free && o > L(q) - 0.5 && o < R(q) + 0.5 ? s : null; })) for (const side of [1, -1]) {
        const edge = t.map((s): P3 => { const { p } = onLane(lane, s, side * (onLane(lane, s).half + 0.16)); return [p[0], p[1], p[2] + TOP]; });
        // The road on the right of the way a curb runs.
        curb(side > 0 ? [...edge].reverse() : edge, ['upper']);
        // Behind it a sidewalk, and on BGC's side the street level's ground on up to where the city's own begins.
        const west = (s: number) => { const [m, e] = [onLane(lane, s).p, onLane(lane, s, side).p]; const { q } = locate(low, [m[0], m[1]]); return (e[0] - m[0]) * q.n[0] + (e[1] - m[1]) * q.n[1] < 0; };
        const city = west(t[Math.floor(t.length / 2)]);
        for (const rows of runs(t, (s: number) => {
          const at = onLane(lane, s, side * (onLane(lane, s).half + 0.3)).p;
          const { q, o } = locate(low, [at[0], at[1]]);
          if (!covered(q) || q.s > free + 2) return null;
          const end = city ? L(q) - 0.25 : R(q) - 0.45;
          // Straight across from this spot, not from the station.
          const to = (e: number, z: number): P3 => [at[0] + q.n[0] * (e - o), at[1] + q.n[1] * (e - o), at[2] + TOP + z];
          const row = { a: to(o, 0.125), b: to(city ? Math.max(end, o - 3) : end, 0.125), c: to(end, 0.12), open: city ? end < o - 0.2 : end > o + 0.2 };
          return row.open ? row : null;
        })) {
        // Between it and C5: planted. On BGC's side: a sidewalk.
        c.solid('curb', () => (city ? c.strip('slab', rows.map((e) => e.a), rows.map((e) => e.b), { color: WALK }) : c.strip('grass', rows.map((e) => e.a), rows.map((e) => e.b), { soil: 0.12 })));
        if (city) c.solid('curb', () => c.strip('slab', rows.map((e) => e.b), rows.map((e) => e.c), { color: WALK }));
        }
      }
    }
    // The wall's painted foot in the lane.
    const lane = (q: Station) => spanOf(q, 'lane')!;
    for (const [z0, z1, col] of [[0.12, 1.15, '#3f474c'], [1.15, 1.32, '#d8a13a']] as const) c.strip('paint', run.map((q) => P(q, L(q) + 0.03, lane(q).z + z0)), run.map((q) => P(q, L(q) + 0.03, lane(q).z + z1)), { color: col });
    const [s0, s1] = [run[0].s, run[run.length - 1].s];
    const at = (s: number) => { let i = 1; while (i < run.length - 1 && run[i].s < s) i++; const [a, b] = [run[i - 1], run[i]]; const t = (s - a.s) / (b.s - a.s); return { t, a, b }; };
    const point = (s: number, o: (q: Station) => number, h: (q: Station) => number): P3 => { const { a, b, t } = at(s); const [p, q] = [P(a, o(a), h(a)), P(b, o(b), h(b))]; return [0, 1, 2].map((e) => p[e] + (q[e] - p[e]) * t) as P3; };
    for (let s = s0 + 1; s < s1; s += plain ? 7.5 : 2.8) c.sweep('cast', [point(s, L, z), point(s, (q) => R(q) - 0.2, z)], rect(-0.16, 0.16, -1.2, -0.7), { closed: true, caps: false, color: '#c4c1b7' });
    const rows: ((q: Station) => number)[] = [(q) => R(q) - 1, (q) => lane(q).b + 1.1];
    for (const o of rows) {
      const twin = o === rows[1];
      const use = runs(run, (q) => (!twin || R(q) - lane(q).b > 5 ? q : null));
      for (const t of use) c.sweep('cast', t.map((q) => P(q, o(q), z(q))), [[-0.42, -0.7], [-0.42, -1.62], [-0.36, -1.7], [0.36, -1.7], [0.42, -1.62], [0.42, -0.7]], { closed: true, color: '#dcd9cf' });
      for (const t of use) for (let s = t[0].s + 2; s < t[t.length - 1].s; s += 7.5) {
        const [base, top] = [point(s, o, (q) => lane(q).z), point(s, o, z)];
        const [f, g] = [point(Math.min(s1, s + 0.5), o, z), point(Math.max(s0, s - 0.5), o, z)];
        const d = unit([f[0] - g[0], f[1] - g[1], 0]);
        const ring = (h: number, k: number, w = h): P3[] => { const e = 0.09; return ([[-h + e, -w], [h - e, -w], [h, -w + e], [h, w - e], [h - e, w], [-h + e, w], [-h, w - e], [-h, -w + e]] as P2[]).map(([a, b]): P3 => [base[0] + d[0] * a - d[1] * b, base[1] + d[1] * a + d[0] * b, k]); };
        c.loft('cast', [ring(0.52, base[2] + 0.1), ring(0.52, base[2] + 0.72), ring(0.46, base[2] + 0.8)], '#cfccc2');
        c.loft('plaster', [ring(0.4, base[2] + 0.78), ring(0.4, top[2] - 2.9), ring(0.9, top[2] - 1.68, 0.42)], POST, false);
        const foot = (k: number): P3[] => [[-0.48, -0.48], [0.48, -0.48], [0.48, 0.48], [-0.48, 0.48]].map(([a, b]): P3 => [base[0] + d[0] * a - d[1] * b, base[1] + d[1] * a + d[0] * b, k]);
        c.solid('post', () => c.loft('cast', [foot(base[2] - 0.2), foot(top[2] - 0.8)], '#ffffff', false), 0, true);
      }
    }
    // Lights over the lane.
    for (let s = s0 + 5; s < s1; s += 7.5) { const mid = (q: Station) => (lane(q).a + lane(q).b) / 2; const [a, b] = [point(s, mid, z), point(s + 1.5, mid, z)]; const d = unit([b[0] - a[0], b[1] - a[1], 0]); const e = (p: P3, k: number): P3 => [p[0] - d[1] * k, p[1] + d[0] * k, p[2] - 1.24]; glows.push([e(a, -0.12), e(b, -0.12), e(b, 0.12), e(a, 0.12)]); }
    // Its two mouths: a deep beam across over the lane, and a wall under what reaches past it.
    for (const m of [run[0], run[run.length - 1]]) {
      c.sweep('cast', [P(m, L(m), z(m)), P(m, R(m), z(m))], rect(-0.3, 0.3, -1.75, -0.02), { closed: true, color: '#dedbd1' });
      if (R(m) > lane(m).b + 2.2) c.solid('wall', () => c.strip('wall', [P(m, lane(m).b + 1.9, lane(m).z - 0.2), P(m, R(m) + 0.1, lane(m).z - 0.2)], [P(m, lane(m).b + 1.9, z(m) - 0.3), P(m, R(m) + 0.1, z(m) - 0.3)], { fit: true, color: '#efece3' }));
    }
  }
  return shores;
}

/** Where a map point is among the stations: the nearest one and how far across. */
export function locate(low: Station[], p: Point): { q: Station; o: number } {
  let best = low[0];
  let d = Infinity;
  for (const q of low) { const e = Math.abs((p[0] - q.p[0]) * -q.n[1] + (p[1] - q.p[1]) * q.n[0]); if (e < d) { d = e; best = q; } }
  return { q: best, o: (p[0] - best.p[0]) * best.n[0] + (p[1] - best.p[1]) * best.n[1] };
}
/** A whole road's points every `step` m, with heights. */
function fine(l: Lane, step = 2): P3[] {
  const long = l.at[l.at.length - 1];
  const n = Math.ceil(long / step);
  return Array.from({ length: n + 1 }, (_, i): P3 => { const { p } = onLane(l, (i / n) * long); return [p[0], p[1], p[2] + TOP]; });
}
const angleOf = (path: P3[], i: number) => { const [a, b] = [path[Math.max(0, i - 1)], path[Math.min(path.length - 1, i + 1)]]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };

/** Where one of these roads ends at another's side: the corner between them cut round, so there's asphalt to turn on and no hole. */
function corners(c: Civil, chains: Lane[], asphalt: Asphalt): { arc: P3[]; corner: P3 }[] {
  const R = 5;
  const done: { arc: P3[]; corner: P3 }[] = [];
  for (const lane of chains) for (const end of [0, 1] as const) {
    // The bridge's sidewalks turn its corners themselves.
    if (lane.roads[0].part === 'bridge') continue;
    const long = lane.at[lane.at.length - 1];
    const s = (d: number) => (end ? long - d : d);
    const tip = onLane(lane, s(0)).p;
    const near = onLane(lane, s(12)).p;
    // The road it runs into: of those that pass here, the one most square to it.
    const crossed = chains.filter((o) => (o !== lane) && o.roads.some((r) => r.points.some((p, i) => Math.hypot(p[0] - tip[0], p[1] - tip[1]) < 0.05 && (o.at.length > 2 && !(i === 0 && r === o.roads[0]) || i > 0)))).map((other) => {
      const at = other.path.reduce((b, p, i) => (Math.hypot(p[0] - tip[0], p[1] - tip[1]) < Math.hypot(other.path[b][0] - tip[0], other.path[b][1] - tip[1]) ? i : b), 0);
      const [f, g] = [other.path[Math.max(0, at - 1)], other.path[Math.min(other.path.length - 1, at + 1)]];
      return { other, f, g, square: Math.abs(Math.sin(Math.atan2(g[1] - f[1], g[0] - f[0]) - Math.atan2(near[1] - tip[1], near[0] - tip[0]))) };
    }).sort((a, b) => b.square - a.square)[0];
    if (!crossed || crossed.square < 0.4) continue;
    const { other, f, g } = crossed;
    const on = (p: P3) => asphalt.under([p[0], p[1]], p[2], 0, (r) => !other.roads.includes(r));
    for (const side of [-1, 1]) {
      const edge = (d: number) => { const { half } = onLane(lane, s(d)); return onLane(lane, s(d), side * half).p; };
      let d = 0;
      while (d < 30 && on(edge(d))) d += 0.25;
      if (d >= 30 || d === 0) continue;
      const [corner, back] = [edge(d - 0.25), edge(d + R)];
      // Along the other road's edge, away from this one.
      const out = Math.sign((corner[0] - onLane(lane, s(d)).p[0]) * (g[0] - f[0]) + (corner[1] - onLane(lane, s(d)).p[1]) * (g[1] - f[1])) || 1;
      const l = Math.hypot(g[0] - f[0], g[1] - f[1]) || 1;
      const far: P3 = [corner[0] + ((g[0] - f[0]) / l) * out * R, corner[1] + ((g[1] - f[1]) / l) * out * R, corner[2]];
      const arc = Array.from({ length: 9 }, (_, i): P3 => { const t = i / 8; const k = [(1 - t) ** 2, 2 * t * (1 - t), t * t]; return [0, 1, 2].map((e) => back[e] * k[0] + corner[e] * k[1] + far[e] * k[2]) as P3; });
      done.push({ arc, corner });
      const up = (p: P3): P3 => [p[0], p[1], p[2] + TOP - 0.012];
      const inner: P3 = [corner[0] - (far[0] - corner[0]) * 0.1 - (back[0] - corner[0]) * 0.1, corner[1] - (far[1] - corner[1]) * 0.1 - (back[1] - corner[1]) * 0.1, corner[2]];
      for (let i = 1; i < arc.length; i++) c.solid('road', () => c.tri('tar', [up(inner), up(arc[i - 1]), up(arc[i])], [inner, arc[i - 1], arc[i]].map((p): P2 => [p[0], p[1]]) as [P2, P2, P2], [1, 1, 1], [[0, 0, 1], [0, 0, 1], [0, 0, 1]]), -0.012);
    }
  }
  return done;
}

/** The streets of Pembo at the foot of the wall: a curb and a sidewalk along each, walls and a parapet where the way down is still above the ground. */
function lowerStreets(c: Civil, map: MapData, chains: Lane[], asphalt: Asphalt, round: { arc: P3[]; corner: P3 }[], guard: (path: P3[]) => void) {
  const t = map.terrain!;
  const WIDE = 1.7;
  /** `less`: how much narrower the sidewalk is at each point. */
  const rows = (path: P3[], out: P2[], less?: number[]) => {
    // Curb, sidewalk, and what lies between it and the ground.
    const at = (o: number, z: number) => path.map((p, i): P3 => { const e = o > 1 ? o - (less?.[i] ?? 0) : o; return [p[0] + out[i][0] * e, p[1] + out[i][1] * e, p[2] + z]; });
    const slab = [at(0.3, 0.12), at(WIDE, 0.12)];
    const ccw = (slab[1][0][0] - slab[0][0][0]) * (path[1][1] - path[0][1]) - (slab[1][0][1] - slab[0][0][1]) * (path[1][0] - path[0][0]) > 0;
    const strip = (a: P3[], b: P3[], color: string) => (ccw ? c.strip('cast', a, b, { color }) : c.strip('cast', b, a, { color }));
    strip(at(0.02, 0.13), at(0.02, -0.05), '#c9c7be'); strip(at(0.3, 0.13), at(0, 0.13), '#dedcd4');
    c.solid('curb', () => strip(at(0.3, 0.12), at(-0.1, -0.01), '#ffffff'), 0, true);
    c.solid('curb', () => c.strip('slab', ccw ? slab[1] : slab[0], ccw ? slab[0] : slab[1], { color: WALK }));
    const drop = slab[1].map((p) => p[2] - (groundAt(t, [p[0], p[1]]) - 0.17 + TOP));
    const foot = slab[1].map((p, i): P3 => { const far = drop[i] < 0.7 ? 0.5 : 0; return [p[0] + out[i][0] * far, p[1] + out[i][1] * far, p[2] - Math.max(0, drop[i]) - 0.35]; });
    c.solid('road', () => { c.strip('slab', slab[1], foot, { color: LAND }); });
    for (const k of runs(path.map((_, i) => i), (i: number) => (drop[i] >= 0.7 ? i : null))) {
      if (k.length < 4) continue;
      c.solid('wall', () => { c.strip('wall', k.map((i) => foot[i]), k.map((i) => slab[1][i]), { fit: true, color: '#ebe7dd' }); c.strip('wall', k.map((i) => slab[1][i]), k.map((i) => foot[i]), { fit: true, color: '#ebe7dd' }); });
      const top = at(WIDE - 0.2, 0.1);
      const rail = k.map((i) => top[i]);
      // Traffic on its left.
      guard(ccw ? rail : [...rail].reverse());
    }
  };
  for (const lane of chains) {
    if (lane.roads[0].part !== 'lower') continue;
    const long = lane.at[lane.at.length - 1];
    const n = Math.ceil(long / (plain ? 4 : 1.5));
    for (const side of [1, -1]) {
      const all = Array.from({ length: n + 1 }, (_, i) => (i / n) * long);
      for (const run of runs(all, (s: number) => {
        const { half } = onLane(lane, s);
        const [p, q] = [onLane(lane, s, side * half).p, onLane(lane, s, side * (half + 1)).p];
        if (asphalt.under([q[0], q[1]], q[2], 0.1, (r) => lane.roads.includes(r) && !near(lane, s, q))) return null;
        // Where the corner is cut round the curb goes along the arc.
        if (round.some(({ arc, corner }) => Math.abs(corner[2] - p[2]) < 2 && pointInRing([p[0] + (q[0] - p[0]) * 0.05, p[1] + (q[1] - p[1]) * 0.05], [corner, ...arc].map((e): Point => [e[0], e[1]])))) return null;
        return { p: [p[0], p[1], p[2] + TOP] as P3, o: [q[0] - p[0], q[1] - p[1]] as P2 };
      })) rows(run.map((e) => e.p), run.map((e) => unit2(e.o)));
    }
  }
  for (const { arc, corner } of round) {
    if (!asphalt.under([corner[0], corner[1]], corner[2], -0.5, (r) => r.part !== 'lower')) continue;
    const path = arc.map((p): P3 => [p[0], p[1], p[2] + TOP]);
    const mid = outward(arc, corner);
    // A little on past both ends, over the seam with the straight pieces.
    const on = (i: number, j: number): P3 => { const [a, b] = [path[i], path[j]]; const l = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; return [a[0] + ((a[0] - b[0]) / l) * 0.9, a[1] + ((a[1] - b[1]) / l) * 0.9, a[2]]; };
    rows([on(0, 1), ...path, on(path.length - 1, path.length - 2)], [mid[0], ...mid, mid[mid.length - 1]], [0, ...path.map((_, i) => 0.85 * smooth(i / (path.length - 1))), 0.85]);
  }
}
/** Straight away from the road at each point of a round corner. */
const outward = (arc: P3[], corner: P3): P2[] => { const { right } = Civil.frame(arc); const m = arc.length >> 1; const s = Math.sign(right[m][0] * (arc[m][0] - corner[0]) + right[m][1] * (arc[m][1] - corner[1])) || 1; return right.map(([x, y]): P2 => [x * s, y * s]); };
const unit2 = ([x, y]: P2): P2 => { const l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
/** Is this spot beside a road part of the same road coming past again? */
const near = (lane: Lane, s: number, q: P3) => lane.path.some((p, i) => Math.abs(lane.at[i] - s) > 30 && Math.hypot(p[0] - q[0], p[1] - q[1]) < 12);

/** 26th Street over C5: beams, two decks with a strip between them, sidewalks, parapets, columns between the lanes below. */
function bridge(c: Civil, chains: Lane[], low: Station[], seams: Weld[], medians: [P3, P3, Point][], guards: P3[][], parapet: Wall, onRoad: (p: Point, z: number, room?: number) => boolean) {
  const decks: P3[][] = [];
  const long: P3[][] = [];
  const all: P3[] = [];
  /** Where the deck starts: at the covered lane's far side, which carries that end, or at BGC's edge. */
  const from = (q: Station) => (covered(q) ? roofRight(q) - 0.4 : westEdge(q) - 0.5);
  for (const lane of chains) {
    if (lane.roads[0].part !== 'bridge') continue;
    const within = (room: number) => fine(lane).filter((p) => { const { q, o } = locate(low, [p[0], p[1]]); const s = spanOf(q, 'service'); return !!s && o > (room ? westEdge(q) - 0.5 - room : from(q)) && o < s.a - 0.6 + room / 4; });
    if (within(0).length > 12) { decks.push(within(0)); long.push(within(9)); }
  }
  /** On to the edge of the service road, whatever angle it crosses at. */
  const reach = (line: P3[], wall = false): P3[] => part(part(line, true, wall), false, wall);
  const part = (line: P3[], end: boolean, wall: boolean): P3[] => {
    // Back off that road first, where the deck's side already lies on it.
    line = [...line];
    while (line.length > 3) { const q = line[end ? line.length - 1 : 0]; if (!onRoad([q[0], q[1]], q[2], wall ? 0.75 : 0.2)) break; if (end) line.pop(); else line.shift(); }
    const [b, a] = end ? [line[line.length - 1], line[line.length - 2]] : [line[0], line[1]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const more: P3[] = [];
    for (let k = 1; k <= 26; k++) {
      const q: P3 = [b[0] + ((b[0] - a[0]) / l) * 0.5 * k, b[1] + ((b[1] - a[1]) / l) * 0.5 * k, b[2]];
      const { q: st, o } = locate(low, [q[0], q[1]]);
      // The wall and what's along it stop at the wall of the road they meet.
      if (onRoad([q[0], q[1]], q[2], wall ? 0.75 : 0.2) || o < (covered(st) ? roofRight(st) - 0.3 : westEdge(st) - 0.6)) return end ? [...line, ...more] : [...more.reverse(), ...line];
      more.push(q);
    }
    return line;
  };
  for (const d of decks) {
    all.push(...d);
    const half = 6.12;
    c.sweep('cast', d, [[-half - 0.2, -0.04], [-half - 0.2, plain ? -1.5 : -0.42], [half + 2.4, plain ? -1.5 : -0.42], [half + 2.4, -0.04]], { color: '#d8d5cb' });
    if (!plain) for (let k = 0; k < 6; k++) c.sweep('cast', d, BEAM.map(([a, b]): P2 => [a - 5.4 + k * 2.6, b]), { closed: true, color: '#d3d0c6', crease: 20 });
    const { right } = Civil.frame(d);
    const side = (o: number, z = 0) => d.map((p, i): P3 => [p[0] + right[i][0] * o, p[1] + right[i][1] * o, p[2] + z]);
    // The sidewalk, its curb turning in a curve to the wall where it ends at a road.
    const [walk, far] = [reach(side(half + 0.16)), reach(side(half + 2.1, 0.13), true)];
    const ahead = (l: P3[], end: boolean): P3 => { const [q, o] = end ? [l[l.length - 1], l[l.length - 2]] : [l[0], l[1]]; const m = Math.hypot(q[0] - o[0], q[1] - o[1]) || 1; return [q[0] + ((q[0] - o[0]) / m) * 0.9, q[1] + ((q[1] - o[1]) / m) * 0.9, q[2]]; };
    let line = walk;
    const skip = [0, 0];
    for (const end of [false, true]) {
      const tip = ahead(line, end);
      if (!onRoad([tip[0], tip[1]], tip[2])) continue;
      const way = end ? [...line].reverse() : [...line];
      const corner = way[0];
      let run = 0;
      // Where the walls meet in a curve the curb goes round with them.
      const seam = seams.find((w) => Math.hypot(w.corner[0] - corner[0], w.corner[1] - corner[1]) < 6);
      while (way.length > 2 && run < (seam ? 3.6 : 2.4)) { run += Math.hypot(way[1][0] - way[0][0], way[1][1] - way[0][1]); way.shift(); }
      const last: P3 = seam ? [seam.arc[0][0] - seam.v[0] * 0.42, seam.arc[0][1] - seam.v[1] * 0.42, corner[2]] : far[end ? far.length - 1 : 0];
      // The asphalt reaches a little past it, under the road's own.
      const apex: P3 = [0, 1, 2].map((e) => corner[e] + (e < 2 ? (corner[e] - (last[e] + way[0][e]) / 2) * 0.8 : 0)) as P3;
      const turn = Array.from({ length: 8 }, (_, i): P3 => { const t = i / 8; return [0, 1, 2].map((e) => (1 - t) ** 2 * (e < 2 ? last[e] : corner[2]) + 2 * t * (1 - t) * corner[e] + t * t * way[0][e]) as P3; });
      c.solid('road', () => turn.forEach((p, i) => { const q = turn[i + 1] ?? way[0]; c.tri('tar', [apex, p, q].map((e): P3 => [e[0], e[1], e[2] - 0.012]) as [P3, P3, P3], [apex, p, q].map((e): P2 => [e[0], e[1]]) as [P2, P2, P2], [1, 1, 1], [[0, 0, 1], [0, 0, 1], [0, 0, 1]]); }), -0.012);
      if (seam) { seam.curb = [...turn, way[0], ...way.slice(1, 2)]; skip[end ? 1 : 0] = turn.length; }
      line = end ? [...way.reverse(), ...turn.reverse()] : [...turn, ...way];
    }
    kerb(c, line, { closed: plain ? 'under' : true, color: CURBS, crease: 60 }, flip);
    c.solid('curb', () => {
      const inn = (() => { const { right: r } = Civil.frame(line); return line.map((p, i): P3 => [p[0] + r[i][0] * 0.1, p[1] + r[i][1] * 0.1, p[2] + 0.13]); })();
      // Each spot of the curb with the spot of the wall straight across from it.
      const wall = Civil.frame(far);
      const beside = inn.map((p): P3 => { let [d, best] = [Infinity, far[0]]; for (let i = 1; i < far.length; i++) { const [u, v] = [far[i - 1], far[i]]; const t = Math.max(0, Math.min(1, ((p[0] - u[0]) * (v[0] - u[0]) + (p[1] - u[1]) * (v[1] - u[1])) / ((v[0] - u[0]) ** 2 + (v[1] - u[1]) ** 2 || 1))); const q = [0, 1, 2].map((e) => u[e] + (v[e] - u[e]) * t) as P3; const e = Math.hypot(q[0] - p[0], q[1] - p[1]); if (e < d) [d, best] = [e, q]; } return best; });
      // Where the curb goes round with the walls that corner paves itself (`weld`).
      if (wall.at.length > 1) for (const t of runs(inn.map((_, i) => i), (i: number) => (i < skip[0] || i >= inn.length - skip[1] ? null : i))) c.strip('slab', t.map((i) => beside[i]), t.map((i) => inn[i]), { color: WALK });
    });
    parapet(reach(side(half + 2.35), true), ['bridge'], true);
    // Columns: beside the lanes below, never in one.
    let last = -99;
    const spots = d.map((p, i) => ({ i, ...locate(low, [p[0], p[1]]) })).filter(({ q, o }) => { const g = q.spans.filter((x) => x.z < -5); return !g.some((x) => o > x.a - 1.1 && o < x.b + 1.1); });
    for (const e of spots) { const at = Civil.frame(d).at[e.i]; if (at - last < 13 || at < 6 || at > Civil.frame(d).at[d.length - 1] - 9) continue; last = at; const a = angleOf(d, e.i); const lvl = Math.min(...e.q.spans.map((x) => x.z)); for (const k of [-3.2, 4.2]) pier(c, d[e.i][0] + right[e.i][0] * k, d[e.i][1] + right[e.i][1] * k, lvl + TOP, d[e.i][2] - 1.66, 0.6, a + Math.PI / 2, 3.2, 1.3); }
  }
  // The strip between the two.
  if (decks.length === 2) {
    const [a, b] = long;
    const [fa, fb] = [Civil.frame(a).right, Civil.frame(b).right];
    const n = 24;
    const pick = (d: P3[], f: P2[], t: number): P3 => { const i = Math.round(t * (d.length - 1)); return [d[i][0] - f[i][0] * 6.25, d[i][1] - f[i][1] * 6.25, d[i][2]]; };
    const [ea, eb] = [Array.from({ length: n + 1 }, (_, i) => pick(a, fa, i / n)), Array.from({ length: n + 1 }, (_, i) => pick(b, fb, 1 - i / n))];
    // On to the streets at both ends, whatever angle they cross at.
    for (const line of [ea, eb]) for (const first of [true, false]) {
      for (let k = 0; k < 28; k++) {
        const [a, b] = first ? [line[1], line[0]] : [line[line.length - 2], line[line.length - 1]];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const q: P3 = [b[0] + ((b[0] - a[0]) / l) * 0.5, b[1] + ((b[1] - a[1]) / l) * 0.5, b[2]];
        const far = k === 0 && onRoad([b[0], b[1]], b[2]);
        const { q: st, o } = locate(low, [q[0], q[1]]);
        if (far || onRoad([q[0], q[1]], q[2]) || o < westEdge(st) - 1.2) break;
        line[first ? 0 : line.length - 1] = q;
      }
    }
    // A round nose where the strip ends at a road: the nose reaches as far as the strip did.
    const noses: [P3, P3, Point][] = [];
    for (const first of [true, false]) {
      const [i, o] = first ? [0, 1] : [ea.length - 1, ea.length - 2];
      const [m, n] = [i, o].map((k): Point => [(ea[k][0] + eb[k][0]) / 2, (ea[k][1] + eb[k][1]) / 2]);
      const l = Math.hypot(m[0] - n[0], m[1] - n[1]) || 1;
      const on: Point = [(m[0] - n[0]) / l, (m[1] - n[1]) / l];
      if (!onRoad([m[0] + on[0] * 1.6, m[1] + on[1] * 1.6], ea[i][2])) continue;
      const wide = Math.hypot(ea[i][0] - eb[i][0], ea[i][1] - eb[i][1]);
      // Square across, at the end that's farther back.
      const back = Math.min(...[ea[i], eb[i]].map((p) => (p[0] - m[0]) * on[0] + (p[1] - m[1]) * on[1])) - wide * 0.62;
      for (const line of [ea, eb]) { const d = back - ((line[i][0] - m[0]) * on[0] + (line[i][1] - m[1]) * on[1]); line[i] = [line[i][0] + on[0] * d, line[i][1] + on[1] * d, line[i][2]]; }
      noses.push([ea[i], eb[i], on]);
    }
    const up = (z: number) => (p: P3): P3 => [p[0], p[1], p[2] + z];
    kerb(c, ea, { closed: plain ? 'under' : true, color: CURBS }); kerb(c, [...eb].reverse(), { closed: plain ? 'under' : true, color: CURBS });
    medians.push(...noses);
    for (const [l, r, on] of noses) { nose(c, l, r, on, false, true); const far = (p: P3, d: number): P3 => [p[0] + on[0] * d, p[1] + on[1] * d, p[2] - 0.03]; c.strip('tar', [far(l, -0.5), far(l, 4.5)], [far(r, -0.5), far(r, 4.5)]); }
    c.solid('curb', () => c.strip('cast', ea.map(up(0.12)), eb.map(up(0.12)), { color: '#d3d1c8' })); c.strip('cast', ea.map(up(-0.42)), eb.map(up(-0.42)), { color: '#c9c6bc', down: true });
    const middle = ea.map((p, i): P3 => [(p[0] + eb[i][0]) / 2, (p[1] + eb[i][1]) / 2, p[2] + 0.14]);
    c.sweep('cast', middle, jerseyShape(), { closed: plain ? 'under' : true, color: '#e6e4dc' });
    c.solid('rail', () => SOLID_JERSEY.forEach((p) => c.sweep('cast', middle, p)), 0, true);
    guards.push(middle);
    freestanding.add(middle);
  }
  if (all.length) { const s = all.filter((p) => locate(low, [p[0], p[1]]).o > 8).map((p) => locate(low, [p[0], p[1]]).q.s); bridgeAt = [Math.min(...s) - 8, Math.max(...s) + 8]; }
}

/** A corner in the air between the covered lane's edge and a side of 26th Street's bridge: one wall round it in a curve, the deck filled in behind it. */
interface Weld { arc: P3[]; corner: P3; /** Along the two walls, away from the corner. */ u: P2; v: P2; /** Inside it neither wall has a piece of its own. */ ring: Point[]; /** The curb that goes round with it, if there's a road on this side. */ curb?: P3[] }
/** From the middle of a half of the bridge to its wall (m), and how far from the corner the curve starts. */
const [SIDE, WELD] = [8.47, 7.5];
function weldsOf(chains: Lane[], low: Station[]): Weld[] {
  const out: Weld[] = [];
  // The covered lane's edge at the one end, the inner wall of the service road at the other.
  const edges = [
    ...runs(low, (q) => (covered(q) ? { q, p: [...across(q, roofRight(q)), lidZ(q) + TOP] as P3 } : null)).map((e) => ({ e, on: 1, size: WELD })),
    ...runs(low, (q) => { const x = spanOf(q, 'service'); return x && Math.abs(x.z) < 0.3 ? { q, p: [...across(q, x.a - 0.35), x.z + TOP] as P3 } : null; }).map((e) => ({ e, on: -1, size: 3.4 })),
  ];
  for (const { e: stations, on: outward1, size } of edges) {
    if (stations.length < 4) continue;
    const [run, lid] = [stations.map((x) => x.q), stations.map((x) => x.p)];
    for (const lane of chains) {
      if (lane.roads[0].part !== 'bridge') continue;
      const mid = fine(lane, 1);
      const { right } = Civil.frame(mid);
      const side = mid.map((p, i): P3 => [p[0] + right[i][0] * SIDE, p[1] + right[i][1] * SIDE, p[2]]);
      for (let i = 1; i < lid.length; i++) for (let k = 1; k < side.length; k++) {
        const [a, b, e, f] = [lid[i - 1], lid[i], side[k - 1], side[k]];
        const [r, s]: P2[] = [[b[0] - a[0], b[1] - a[1]], [f[0] - e[0], f[1] - e[1]]];
        const d = r[0] * s[1] - r[1] * s[0];
        if (Math.abs(d) < 1e-9) continue;
        const [t, w] = [((e[0] - a[0]) * s[1] - (e[1] - a[1]) * s[0]) / d, ((e[0] - a[0]) * r[1] - (e[1] - a[1]) * r[0]) / d];
        if (t < 0 || t >= 1 || w < 0 || w >= 1) continue;
        const corner: P3 = [a[0] + r[0] * t, a[1] + r[1] * t, a[2]];
        // Along the lid away from the bridge, along the bridge away from the lid.
        const n = right[k];
        const back = r[0] * n[0] + r[1] * n[1] > 0;
        const far = (s[0] * run[i].n[0] + s[1] * run[i].n[1]) * outward1 > 0;
        const walk = (line: P3[], from: number, dir: 1 | -1): { p: P3; way: P2 } | null => {
          let [p, left] = [corner, size];
          for (let j = from; j >= 0 && j < line.length; j += dir) { const l = Math.hypot(line[j][0] - p[0], line[j][1] - p[1]); if (l >= left) { const g = left / l; return { p: [p[0] + (line[j][0] - p[0]) * g, p[1] + (line[j][1] - p[1]) * g, corner[2]], way: [(line[j][0] - p[0]) / l, (line[j][1] - p[1]) / l] }; } left -= l; p = line[j]; }
          return null;
        };
        const [x, y] = [walk(lid, back ? i : i - 1, back ? 1 : -1), walk(side, far ? k : k - 1, far ? 1 : -1)];
        if (!x || !y) continue;
        const h = size * 0.56;
        const arc = Array.from({ length: 13 }, (_, j): P3 => { const q = j / 12; const g = [(1 - q) ** 3, 3 * q * (1 - q) ** 2, 3 * q * q * (1 - q), q ** 3]; return [0, 1].map((m) => g[0] * x.p[m] + g[1] * (x.p[m] - x.way[m] * h) + g[2] * (y.p[m] - y.way[m] * h) + g[3] * y.p[m]).concat(corner[2]) as P3; });
        const [u, v] = [unit2([x.p[0] - corner[0], x.p[1] - corner[1]]), unit2([y.p[0] - corner[0], y.p[1] - corner[1]])];
        const on = (p: P3, m: P2, g: number): Point => [p[0] + m[0] * g, p[1] + m[1] * g];
        // On past the corner under the bridge's sidewalk, where the first wall would run on.
        const lead = [-1.2, 0.8].map((e): Point => [corner[0] - u[0] * 3.4 + v[0] * e, corner[1] - u[1] * 3.4 + v[1] * e]);
        out.push({ arc, corner, u, v, ring: [on(x.p, v, -1.2), ...lead, on(y.p, u, -1.2), ...[...arc].reverse().map((p): Point => [p[0], p[1]])] });
      }
    }
  }
  return out;
}
function weld(c: Civil, { arc, corner, u, v, curb }: Weld, guard: (path: P3[]) => void) {
  const start: P3 = [corner[0] - (u[0] + v[0]) * 0.5, corner[1] - (u[1] + v[1]) * 0.5, corner[2]];
  const ring = [start, [arc[0][0] - v[0] * 0.5, arc[0][1] - v[1] * 0.5, corner[2]] as P3, ...arc, [arc[12][0] - u[0] * 0.5, arc[12][1] - u[1] * 0.5, corner[2]] as P3];
  const turn = u[0] * v[1] - u[1] * v[0] > 0;
  const put = (z: number, up: boolean) => { for (let i = 1; i + 1 < ring.length; i++) { const t = (turn === up ? [start, ring[i], ring[i + 1]] : [start, ring[i + 1], ring[i]]).map((p): P3 => [p[0], p[1], p[2] + z]); c.tri(up ? 'slab' : 'cast', t as [P3, P3, P3], t.map((p): P2 => [p[0], p[1]]) as [P2, P2, P2], rgb(up ? WALK : '#c9c6bc'), [0, 1, 2].map(() => [0, 0, up ? 1 : -1]) as [P3, P3, P3]); } };
  if (curb) {
    // From the curb to the wall, step by step along both.
    const at = (l: P3[], t: number): P3 => { const { at: d } = Civil.frame(l); const s = t * d[d.length - 1]; let i = 1; while (i < d.length - 1 && d[i] < s) i++; const g = (s - d[i - 1]) / (d[i] - d[i - 1] || 1); return [l[i - 1][0] + (l[i][0] - l[i - 1][0]) * g, l[i - 1][1] + (l[i][1] - l[i - 1][1]) * g, corner[2] + 0.142]; };
    const rows = Array.from({ length: 13 }, (_, i): [P3, P3] => { const [p, q] = [at(curb, i / 12), at(arc, i / 12)]; return [[p[0] + (q[0] - p[0]) * 0.03, p[1] + (q[1] - p[1]) * 0.03, p[2]], q]; });
    c.solid('curb', () => { for (let i = 1; i < rows.length; i++) for (const t of [[rows[i - 1][0], rows[i][0], rows[i][1]], [rows[i - 1][0], rows[i][1], rows[i - 1][1]]]) { const [a, b, d] = t; const up = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]) > 0; const r = (up ? [a, b, d] : [a, d, b]) as [P3, P3, P3]; c.tri('slab', r, r.map((p): P2 => [p[0], p[1]]) as [P2, P2, P2], rgb(WALK), [[0, 0, 1], [0, 0, 1], [0, 0, 1]]); } });
  } else c.solid('curb', () => put(0.142, true));
  put(-0.75, false);
  // The land on the wall's left, the drop on its right.
  const wall = turn ? arc : [...arc].reverse();
  c.sweep('cast', wall, [[-0.1, -0.95], [0.08, -0.95], [0.12, -0.9], [0.12, 0]], { color: '#e2dfd6' });
  guard(wall);
}

/** Wherever a road up on the bridges has nothing beside it but the road below: a parapet there, joined to the ones next to it. */
function openEdges(chains: Lane[], asphalt: Asphalt, low: Station[], outline: Point[], guards: P3[][], guard: (path: P3[]) => void, welded: (p: P3) => boolean) {
  const solid = guards.flatMap((g) => g.flatMap((p, i) => { const q = g[i - 1]; if (!q) return [p]; const n = Math.max(1, Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / 0.5)); return Array.from({ length: n }, (_, k) => [0, 1, 2].map((e) => q[e] + ((p[e] - q[e]) * (k + 1)) / n) as P3); }));
  const ends = guards.flatMap((g) => [g[0], g[g.length - 1]]);
  const walled = (p: P3, room: number) => solid.some((g) => Math.abs(g[0] - p[0]) < room && Math.abs(g[1] - p[1]) < room && Math.abs(g[2] - p[2]) < 1.2);
  for (const lane of chains) {
    if (!['bridge', 'upper', 'flyover', 'ramp'].includes(lane.roads[0].part!)) continue;
    const long = lane.at[lane.at.length - 1];
    const n = Math.ceil(long / 0.5);
    for (const side of [1, -1]) {
      const spot = (s: number, out: number): P3 => { const { half, room } = onLane(lane, s); const { p } = onLane(lane, s, side * (half + room + out)); return [p[0], p[1], p[2] + TOP]; };
      const gaps = runs(Array.from({ length: n + 1 }, (_, i) => (i / n) * long), (s: number) => {
        const p = spot(s, 0.42);
        const { q, o } = locate(low, [p[0], p[1]]);
        const z = p[2] - TOP;
        if (!pointInRing([p[0], p[1]], outline) || z - Math.min(...q.spans.map((x) => x.z), 0) < 1.2) return null;
        if (covered(q) && o > westEdge(q) - 0.3 && o < roofRight(q)) return null;
        // A corner that's one curved wall already; and a street of BGC's own beside the wall down to the lane.
        if (welded(p) || (lane.roads[0].part === 'ramp' && Math.abs(z) < 0.1)) return null;
        // Right beside the wall up to the street.
        if (z < -0.08 && o < westEdge(q) + 1.4) return null;
        if (asphalt.under([p[0], p[1]], z, -0.05, (r) => lane.roads.includes(r), 1.1)) return null;
        for (let e = 0.2; e < 3.4; e += 0.4) if (walled(spot(s, e), 0.45)) return null;
        return p;
      });
      for (const gap of gaps) {
        // Not across the end of a strip between two halves of a street.
        if (Civil.frame(gap).at[gap.length - 1] < 4) continue;
        const path = [...gap];
        for (const at of [0, 1]) {
          const tip = at ? path[path.length - 1] : path[0];
          const near = ends.filter((e) => Math.abs(e[2] - tip[2]) < 1).map((e) => ({ e, d: Math.hypot(e[0] - tip[0], e[1] - tip[1]) })).sort((a, b) => a.d - b.d)[0];
          if (near && near.d < 3) while (path.length > 2 && Math.hypot(near.e[0] - path[at ? path.length - 1 : 0][0], near.e[1] - path[at ? path.length - 1 : 0][1]) < 1.2) { if (at) path.pop(); else path.shift(); }
          if (near && near.d < 3) { if (at) path.push(near.e); else path.unshift(near.e); }
        }
        guard(side > 0 ? path : path.reverse());
      }
    }
  }
}

/** Two walls that end within a few steps of each other with no road between them: joined. */
function joinWalls(asphalt: Asphalt, guards: P3[][], guard: (path: P3[], rails?: boolean) => void) {
  const tips = guards.flatMap((g, k) => (g.length > 1 && !freestanding.has(g) ? [{ k, p: g[0] }, { k, p: g[g.length - 1] }] : []));
  const solid = (p: P3, not: number[]) => guards.some((g, k) => !not.includes(k) && g.some((q, i) => i > 0 && Math.abs(q[2] - p[2]) < 1.2 && distanceToSegment([p[0], p[1]], [g[i - 1][0], g[i - 1][1]], [q[0], q[1]]) < 0.4));
  const more: P3[][] = [];
  const used = new Set<object>();
  for (const a of tips) {
    if (used.has(a) || solid(a.p, [a.k])) continue;
    const b = tips.filter((e) => e.k !== a.k && !used.has(e) && Math.abs(e.p[2] - a.p[2]) < 0.8 && !solid(e.p, [e.k])).map((e) => ({ e, d: Math.hypot(e.p[0] - a.p[0], e.p[1] - a.p[1]) })).filter(({ d }) => d > 0.25 && d < 5.5).sort((x, y) => x.d - y.d)[0]?.e;
    if (!b || [0.15, 0.3, 0.5, 0.7, 0.85].some((t) => asphalt.under([a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t], a.p[2] - TOP, 0.25, () => false, 1.1))) continue;
    used.add(a); used.add(b);
    // In a curve from the way the one goes to the way the other does.
    const out = (t: { k: number; p: P3 }): P2 => { const g = guards[t.k]; const o = g[0] === t.p ? g[1] : g[g.length - 2]; const l = Math.hypot(t.p[0] - o[0], t.p[1] - o[1]) || 1; return [(t.p[0] - o[0]) / l, (t.p[1] - o[1]) / l]; };
    const [u, v] = [out(a), out(b)];
    const reach = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]) * 0.35;
    const [m, n]: P2[] = [[a.p[0] + u[0] * reach, a.p[1] + u[1] * reach], [b.p[0] + v[0] * reach, b.p[1] + v[1] * reach]];
    // The way the walls on both sides of it run.
    const bend = Array.from({ length: 9 }, (_, i): P3 => { const t = i / 8; const k = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3]; return [k[0] * a.p[0] + k[1] * m[0] + k[2] * n[0] + k[3] * b.p[0], k[0] * a.p[1] + k[1] * m[1] + k[2] * n[1] + k[3] * b.p[1], a.p[2] + (b.p[2] - a.p[2]) * t]; });
    more.push(guards[a.k][0] === a.p ? bend.reverse() : bend);
  }
  for (const m of more) guard(m);
}

/** A round curb island at a wall's end, out on the asphalt in front of it. `p` is the wall's middle there at the ground, `on` points away from the wall. */
export function endIsland(c: Civil, p: P3, on: P2, half = 0.52) {
  const ring = (z: number, w: number): P3[] => {
    const at = (x: number, y: number): P3 => [p[0] + on[0] * x - on[1] * y, p[1] + on[1] * x + on[0] * y, p[2] + z];
    return [at(-1.2, -w), at(0.9, -w), ...Array.from({ length: 7 }, (_, i) => { const t = -Math.PI / 2 + ((i + 1) / 8) * Math.PI; return at(0.9 + Math.cos(t) * w * 1.3, Math.sin(t) * w); }), at(0.9, w), at(-1.2, w)];
  };
  c.solid('road', () => c.loft('cast', [ring(-0.06, half), ring(0.14, half), ring(0.18, half - 0.07)], '#dedcd4', true, false));
}

/** Where one of C5's walls simply starts beside the traffic: its first meters black and white, and an island in front, as on the city's flyovers. */
const freestanding = new WeakSet<P3[]>();
/** How far ahead of a free wall's end a road may begin for it to be an end the traffic sees (m). */
const on2 = [1, 2.5, 4, 5];
function wallEnds(c: Civil, asphalt: Asphalt, guards: P3[][], city: P3[]) {
  const lone = (p: P3, k: number) => !guards.some((g, i) => g.some((q, j) => { const r = g[j - 1]; return !!r && i !== k && Math.abs(q[2] - p[2]) < 1.5 && distanceToSegment([p[0], p[1]], [r[0], r[1]], [q[0], q[1]]) < 0.8; }));
  guards.forEach((g, k) => {
    for (const end of [0, 1]) {
      const path = end ? [...g].reverse() : g;
      const { at } = Civil.frame(path);
      if (at[at.length - 1] < 8 || !lone(path[0], k) || city.some((p) => Math.hypot(p[0] - path[0][0], p[1] - path[0][1]) < 0.8 && Math.abs(p[2] - path[0][2]) < 0.5)) continue;
      const [a, b] = [path[0], path[1]];
      const l = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
      const on: P2 = [(a[0] - b[0]) / l, (a[1] - b[1]) / l];
      // Only where the way on is asphalt or a strip of ground beside it.
      const front: Point = [a[0] + on[0] * 1.4, a[1] + on[1] * 1.4];
      const near = (o: number) => asphalt.under([front[0] - on[1] * o, front[1] + on[0] * o], a[2] - TOP, 0, (r) => r.part === 'lower', 0.6);
      if (!freestanding.has(g) && ![-2.4, -1.6, 0, 1.6, 2.4].some(near)) continue;
      if (freestanding.has(g) && !on2.some((d) => asphalt.under([a[0] + on[0] * d, a[1] + on[1] * d], a[2] - TOP, 0, () => false, 0.6))) continue;
      const spot = (s: number): P3 => { let i = 1; while (i < at.length - 1 && at[i] < s) i++; const t = (s - at[i - 1]) / (at[i] - at[i - 1] || 1); return [0, 1, 2].map((e) => path[i - 1][e] + (path[i][e] - path[i - 1][e]) * t) as P3; };
      const alone = freestanding.has(g);
      const skin = (alone ? jerseyShape() : parapetShape()).map(([x, y]): P2 => [x + Math.sign(alone ? x : x + 0.05) * 0.012, y > 0.5 ? y + 0.012 : y]);
      for (let i = 0; i < 8; i++) { const q = [spot(i * 0.6), spot(i * 0.6 + 0.3), spot((i + 1) * 0.6)]; c.sweep('cast', end ? q.reverse() : q, skin, { closed: true, caps: i === 0, color: i % 2 ? '#e6e2d6' : '#55534d' }); }
      if (near(-0.6) || near(0.6) || (near(-1.6) && near(1.6))) endIsland(c, a, on);
    }
  });
}

/** The flyover from C5 up to 26th Street: one hollow beam with sloped sides; solid where it comes down. */
function flyover(c: Civil, chains: Lane[], low: Station[], parapet: Wall) {
  for (const lane of chains) {
    if (lane.roads[0].part !== 'flyover') continue;
    const long = lane.at[lane.at.length - 1];
    const n = Math.ceil(long / 2);
    const spots = Array.from({ length: n + 1 }, (_, i) => onLane(lane, (i / n) * long));
    const all = spots.map(({ p }): P3 => [p[0], p[1], p[2] + TOP]);
    const floor = all.map((p) => { const { q, o } = locate(low, [p[0], p[1]]); if (q === low[low.length - 1]) return TOP; if (o < westEdge(q) || (covered(q) && o < roofRight(q) + 1)) return TOP; return Math.min(...q.spans.filter((x) => x.part !== 'flyover').map((x) => x.z), 0) + TOP; });
    let run: number[] = [];
    const flush = () => {
      if (run.length > 2) {
        const path = run.map((i) => all[i]);
        const high = Math.max(...run.map((i) => all[i][2] - floor[i])) > 2.2;
        const { at } = Civil.frame(path);
        const right = run.map((i): P2 => { const [p, q] = [spots[i].p, onLane(lane, (i / n) * long, 1).p]; return [q[0] - p[0], q[1] - p[1]]; });
        // As wide as the road is there, with the room beside its lanes: the same walls as the city's flyovers it runs on as.
        const half = run.map((i) => spots[i].half + spots[i].room);
        const side = (o: number, z: (i: number) => number) => path.map((p, i): P3 => { const e = Math.sign(o) * (half[i] + Math.abs(o)); return [p[0] + right[i][0] * e, p[1] + right[i][1] * e, z(i)]; });
        for (let k = 1; k < GIRDER.length; k++) {
          const [f, g] = [GIRDER[k - 1], GIRDER[k]].map(([x, y]) => path.map((p, i): P3 => { const e = (x / 4.75) * (half[i] + 0.55); return [p[0] + right[i][0] * e, p[1] + right[i][1] * e, p[2] + y]; }));
          c.strip('cast', f, g, { color: '#dedbd1', down: true });
        }
        // Where it goes on as a street of the city, on up to that one's wall.
        const wall = (o: number): P3[] => {
          const l = side(o, (i) => path[i][2]);
          for (const e of [0, 1] as const) {
            const [k, q] = e ? [run.length - 1, lane.path[lane.path.length - 1]] : [0, lane.path[0]];
            const far = lane.beyond[e];
            if (!far || run[k] !== (e ? n : 0)) continue;
            const m = Math.hypot(far[0] - q[0], far[1] - q[1]) || 1;
            const p = l[k];
            const more: P3 = [p[0] + ((far[0] - q[0]) / m) * 0.03, p[1] + ((far[1] - q[1]) / m) * 0.03, p[2]];
            if (e) l.push(more); else l.unshift(more);
          }
          return l;
        };
        parapet(wall(0.52), ['flyover']);
        parapet(wall(-0.52).reverse(), ['flyover']);
        // The curb along their foot, as up on the city's.
        const curbs = run.map((i, k) => ({ i, k })).filter(({ i }) => spots[i].room > 0.01).map(({ k }) => k);
        if (curbs.length > 2) for (const o of [1, -1]) { const edge = (inn: number, up: number) => curbs.map((k): P3 => { // It grows out of the wall as the road gets its room.
          const g = Math.min(1, spots[run[k]].room / 0.5); const e = o * (half[k] - inn * g); return [path[k][0] + right[k][0] * e, path[k][1] + right[k][1] * e, path[k][2] + up * g]; }); c.strip('cast', edge(0.24, 0.13), edge(-0.05, 0.13), { color: '#dedcd4' }); c.strip('cast', edge(0.3, 0), edge(0.24, 0.13), { color: '#c9c7be' }); }
        // Solid while it's still low.
        // At each end of its own: it's high in between.
        for (const solid of runs(run.map((i, k) => ({ i, k })), (e: { i: number; k: number }) => (all[e.i][2] - floor[e.i] < 2.4 ? e : null))) for (const o of [1, -1]) c.solid('wall', () => c.strip('wall', solid.map(({ i, k }): P3 => [path[k][0] + right[k][0] * o * (half[k] + 0.4), path[k][1] + right[k][1] * o * (half[k] + 0.4), floor[i] - 0.3]), solid.map(({ k }): P3 => [path[k][0] + right[k][0] * o * (half[k] + 0.4), path[k][1] + right[k][1] * o * (half[k] + 0.4), path[k][2] - 0.2]), { fit: true }));
        if (high) {
          let last = -20;
          path.forEach((p, k) => {
            const { q, o } = locate(low, [p[0], p[1]]);
            if (q === low[low.length - 1] || at[k] - last < 27 || at[k] < 9 || p[2] - floor[run[k]] < 3.4) return;
            const a = angleOf(path, k);
            const under = q.spans.filter((x) => x.part !== 'flyover' && x.z + TOP < p[2] - 3);
            const free = (e: number, room: number) => e > westEdge(q) + 0.8 && !under.some((x) => e > x.a - room && e < x.b + room);
            const spot = (e: number): P2 => [p[0] + q.n[0] * (e - o), p[1] + q.n[1] * (e - o)];
            // Right under it, or a little to one side.
            const near = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6].find((d) => free(o + d, 1.25));
            if (near !== undefined) { last = at[k]; const [x, y] = spot(o + near); pier(c, x, y, floor[run[k]], p[2] - 1.6, 0.8, a + Math.PI / 2, 2.1 + Math.abs(near) * 0.5, 1.5); return; }
            // Over a lane: a column on each side of it and a beam across them, square to the lane.
            const side = (d: number) => { for (let e = 0.6; e < 9.5; e += 0.2) if (free(o + d * e, 0.95)) return o + d * e; return null; };
            const [l, r] = [side(-1), side(1)];
            const top = p[2] - 1.6;
            if (l === null || r === null || under.some((x) => x.b > l && x.a < r && top - 1.3 - x.z - TOP < 4.3)) return;
            last = at[k];
            const [s, t] = [spot(l - 0.95), spot(r + 0.95)];
            c.sweep('cast', [[...s, top], [...t, top]], rect(-0.75, 0.75, -1.3, 0), { closed: true, color: '#e2e0d8' });
            for (const e of [l, r]) {
              const [x, y] = spot(e);
              const foot = floor[run[k]];
              c.solid('post', () => c.loft('cast', [c.ring(x, y, foot - 0.2, 0.75, 8), c.ring(x, y, top - 1, 0.75, 8)], '#ffffff', false), 0, true);
              c.loft('cast', [c.ring(x, y, foot - 0.2, 0.62, plain ? 8 : 16), c.ring(x, y, top - 1.2, 0.62, plain ? 8 : 16)], '#e2e0d8', false, false, true);
            }
          });
        }
      }
      run = [];
    };
    all.forEach((p, i) => { if (p[2] - floor[i] > STEP - 0.05) run.push(i); else flush(); });
    flush();
  }
}

/** Where the road is dug up: the rail is out, a heap of soil makes the ramp, barriers and a lit arrow send traffic round it. Built in the studio's numbers and set down along the service road. */
function digUp(c: Civil, hill: Hill, signs: WorksSign[], loose: Roadwork[]) {
  const [ga, gb] = [0, GAP.long];
  const r = seeded(77);
  const { z: ground, place } = hill;
  const sign = (key: WorksSign['key'], x: number, y: number, z: number, w: number, h: number) => signs.push({ key, at: ([[x, y, z], [x, y - w, z], [x, y - w, z + h], [x, y, z + h]] as P3[]).map(place) as WorksSign['at'] });
  c.place = place;
  c.solid('road', () => c.sheet('dirt', 34, 16, (i, j) => {
    const [x, y] = [ga - 1 + ((gb - ga + 2) * i) / 34, -5.4 + (6.6 * j) / 16];
    const side = smooth((x - ga + 1) / 3.6) * (1 - smooth((x - gb - 1 + 3.6) / 3.6));
    const rise = smooth((y + 5.4) / 3.4);
    const base = y < -1.7 ? 0 : ground(x, y);
    const top = 1.05 * rise + (noise(x * 0.7, y * 0.9) - 0.5) * 0.32 * rise;
    const fall = smooth((y + 1.7) / 2.9);
    const h = y < -1.9 ? top : top * (1 - fall) + (base + 0.04) * fall;
    return [x, y, base + (h - base) * side - 0.05 * (1 - side) + 0.03];
  }, () => 0, (p) => 0.92 + 0.12 * noise(p[0], p[1])), 0.03);
  if (!plain) for (let i = 0; i < 34; i++) { const [x, y, s] = [ga + r() * (gb - ga), -4.6 + r() * 9.5, 0.09 + r() * 0.24]; const z = y < -1.8 ? 0.35 * smooth((y + 5.4) / 3) : ground(x, y) + 0.05; c.loft('dirt', [c.ring(x, y, z - 0.1, s, 6), c.ring(x + 0.03, y, z + s * 0.55, s * 0.85, 6, 0.9), c.ring(x + 0.05, y, z + s * 0.95, s * 0.4, 6)], r() > 0.5 ? '#cfc6b8' : '#a99c8a'); }
  if (!plain) for (const [x, s] of [[ga, 1], [gb, -1]] as const) for (let k = 0; k < 7; k++) c.bar('paint', [x - 0.1 * s, -2.72 + (k % 2) * 0.2, 0.1 + k * 0.11], [x + s * (0.3 + r() * 0.5), -2.72 + (k % 2) * 0.2 + (r() - 0.5) * 0.12, 0.1 + k * 0.11 + (r() - 0.6) * 0.18], 0.018, '#7a4a30', 5);
  // What a car can send flying (the map carries it, the roadblocks' bodies and models do the rest): plastic barriers along the work, cones that lead traffic over, the sign before them.
  const put = (kind: Roadwork['kind'], x: number, y: number, turn = 0) => {
    const [p, q] = [place([x, y, 0]), place([x - 1, y, 0])];
    // Barriers stand along the road, the sign and the cones face the traffic.
    const back = Math.atan2(q[1] - p[1], q[0] - p[0]) + (kind === 'plastic' ? Math.PI / 2 : 0) + turn;
    loose.push({ kind, p: [round2(p[0]), round2(p[1])], rot: round2(Math.atan2(Math.sin(back), Math.cos(back))), y: round2(p[2]) });
  };
  for (let i = 0; i < 12; i++) put('plastic', ga + 1.6 + i * 1.9, -6.15 + Math.sin(i * 1.7) * 0.1, (r() - 0.5) * 0.16);
  for (let i = 0; i < 9; i++) put('cone', ga - 26 + i * 3, -3.7 - i * 0.3);
  put('sign', ga - 34, -3.9);
  // The lit arrow on its trailer, and the sign before it.
  const T: P2 = [ga - 10, -4.15];
  c.box('paint', T[0] - 0.9, T[1] - 0.6, T[0] + 0.9, T[1] + 0.6, 0.5, 0.75, '#d9942b');
  for (const s of [-1, 1]) { c.bar('paint', [T[0], T[1] + s * 0.66, 0.36], [T[0], T[1] + s * 0.82, 0.36], 0.32, '#1c1e20', 14); c.bar('paint', [T[0] + 0.1, T[1] + s * 0.42, 0.7], [T[0] + 0.1, T[1] + s * 0.42, 2.9], 0.05, '#d9942b'); }
  c.solid('post', () => { c.box('paint', T[0] - 0.9, T[1] - 0.85, T[0] + 0.9, T[1] + 0.85, 0, 1.2); c.box('cast', gb + 3, -4.8, gb + 6.4, -2.9, 0, 1.3); }, 0, true);
  c.box('paint', T[0] + 0.02, T[1] - 1.15, T[0] + 0.14, T[1] + 1.15, 1.75, 3, '#17191b');
  sign('arrow', T[0] - 0.01, T[1] + 1.1, 1.8, 2.2, 1.152);
  // Pipes waiting beside the work.
  for (const [i, k] of [[0, 0], [1, 0], [0.5, 1]]) { const [y, z] = [-4.3 + i * 0.92, 0.47 + k * 0.78]; for (const [ra, col] of [[0.45, '#d6d3ca'], [0.34, '#77756f']] as const) c.bar('cast', [gb + 3, y, z], [gb + 6.4, y, z], ra, col, 18); for (const x of [gb + 3, gb + 6.4]) for (let q = 0; q < 18; q++) { const [a, b] = [(q / 18) * 6.2832, ((q + 1) / 18) * 6.2832]; const p = (t: number, ra: number): P3 => [x, y + Math.cos(t) * ra, z + Math.sin(t) * ra]; c.quad('cast', p(a, 0.34), p(b, 0.34), p(b, 0.45), p(a, 0.45), [[0, 0], [0.1, 0], [0.1, 0.1], [0, 0.1]], rgb('#cfccc2')); } }
  c.place = null;
}

/** The green guide sign over C5's northbound side. */
function guide(c: Civil, low: Station[], P: Put, signs: WorksSign[]) {
  const q = low.reduce((m, x) => (Math.abs(x.s - 480) < Math.abs(m.s - 480) ? x : m));
  const [n, s] = [spanOf(q, 'nb'), spanOf(q, 'sb')];
  if (!n || !s) return;
  const [a, b] = [(s.b + n.a) / 2, n.b + 1.3];
  const at = (o: number, h: number) => P(q, o, n.z + h);
  for (const o of [a, b]) { const p = at(o, 0); c.solid('post', () => c.pole('paint', p[0], p[1], p[2] - 0.3, p[2] + 6, 0.2, 0.2, '#ffffff', 6), 0, true); c.pole('paint', p[0], p[1], p[2], p[2] + 7.4, 0.17, 0.14, STEEL, 12); }
  c.bar('paint', at(a, 7.2), at(b, 7.2), 0.1, STEEL, 8); c.bar('paint', at(a, 6.4), at(b, 6.4), 0.08, STEEL, 8);
  const k = Math.round((b - a) / 1.7);
  if (!plain) for (let i = 0; i < k; i++) { const o = a + ((b - a) * i) / k; const w = (b - a) / k; c.bar('paint', at(o, 6.4), at(o + w / 2, 7.2), 0.035, STEEL, 5); c.bar('paint', at(o + w / 2, 7.2), at(o + w, 6.4), 0.035, STEEL, 5); }
  const back = (p: P3, d: number): P3 => [p[0] + q.n[1] * d, p[1] - q.n[0] * d, p[2]];
  const m = (a + b) / 2;
  signs.push({ key: 'guide', at: [back(at(m - 3.2, 5.7), 0.22), back(at(m + 3.2, 5.7), 0.22), back(at(m + 3.2, 8), 0.22), back(at(m - 3.2, 8), 0.22)] });
}

/** The lower ground away from the wall: the terrain's own grid, up to where it's level with the streets again. */
function ground(c: Civil, map: MapData, low: Station[], chains: Lane[]) {
  const t = map.terrain!;
  // Never up through a road that crosses the slope.
  const under = new Map<number, number>();
  for (const l of chains) if (l.roads[0].part === 'lower') for (const [x, y, z] of l.path) for (let j = Math.floor((y - 12 - t.y0) / t.s); j <= (y + 12 - t.y0) / t.s; j++) for (let i = Math.floor((x - 12 - t.x0) / t.s); i <= (x + 12 - t.x0) / t.s; i++) { const k = j * t.nx + i; if (Math.hypot(t.x0 + i * t.s - x, t.y0 + j * t.s - y) < 12) under.set(k, Math.min(under.get(k) ?? Infinity, z - 0.12)); }
  const at = (i: number, j: number): P3 => [t.x0 + i * t.s, t.y0 + j * t.s, Math.min(t.h[j * t.nx + i] - 0.17, under.get(j * t.nx + i) ?? Infinity) + TOP];
  const inner = new Set<number>();
  const [lo, hi] = [low[0], low[low.length - 1]];
  const ends = (y: number) => y > lo.p[1] - 30 && y < hi.p[1] + 30;
  for (let j = 0; j < t.ny; j++) for (let i = 0; i < t.nx; i++) { const p = at(i, j); if (!ends(p[1])) { inner.add(j * t.nx + i); continue; } const { q, o } = locate(low, [p[0], p[1]]); if (o < eastEdge(q) + 1.5) inner.add(j * t.nx + i); }
  const col = rgb(LAND);
  // Two cells at a time, or four: the ground is smooth out here.
  const by = plain ? 4 : 2;
  for (let j = 0; j + by < t.ny; j += by) for (let i = 0; i + by < t.nx; i += by) {
    const k = [[i, j], [i + by, j], [i + by, j + by], [i, j + by]];
    if (k.some(([a, b]) => inner.has(b * t.nx + a))) continue;
    const p = k.map(([a, b]) => at(a, b));
    const put = () => c.quad('slab', p[0], p[1], p[2], p[3], p.map((e): P2 => [e[0], e[1]]) as [P2, P2, P2, P2], col);
    // Solid where you can drive.
    if (map.playable && p.some((e) => pointInRing([e[0], e[1]], map.playable!))) c.solid('road', put); else put();
  }
}

/** Grass where it would grow by itself: on the slope, not where it's dug up or in the bridge's shade. */
function grass(hill: Hill): Works['tufts'] {
  const out: Works['tufts'] = [];
  const r = seeded(91);
  const [s0, s1] = [hill.run[0].q.s - GAP.at, hill.run[hill.run.length - 1].q.s - GAP.at];
  for (let i = 0; i < 26000 && out.length < 9000; i++) {
    const [x, y] = [s0 + r() * (s1 - s0), -1.6 + r() * 10];
    if (hill.bare(x, y) + (noise(x * 0.9, y * 0.9) - 0.5) * 0.5 > 0.36) continue;
    if (hill.z(x, -1.7) - hill.z(x, 8.5) < 1.5) continue;
    const p = hill.place([x, y, hill.z(x, y) - 0.03]);
    const [a, b] = [hill.place([x + 0.4, y, hill.z(x + 0.4, y)]), hill.place([x, y + 0.4, hill.z(x, y + 0.4)])];
    const o = hill.place([x, y, hill.z(x, y)]);
    const [d, e] = [[a[0] - o[0], a[1] - o[1], a[2] - o[2]], [b[0] - o[0], b[1] - o[1], b[2] - o[2]]];
    const n = unit([d[1] * e[2] - d[2] * e[1], d[2] * e[0] - d[0] * e[2], d[0] * e[1] - d[1] * e[0]]);
    out.push({ p, n: n[2] < 0 ? [-n[0], -n[1], -n[2]] : n, s: 0.42 + r() * 0.5, dry: noise(x * 0.1, y * 0.2) });
  }
  return out;
}

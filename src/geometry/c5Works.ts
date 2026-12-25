/**
 * C5 by SM Aura in three dimensions: the road down in its cut with the walls, the hillside, the
 * covered lane, 26th Street's bridge, the flyover and one gap in the rail where the road is dug
 * up. Everything follows the map's own roads through the cross-sections of c5Frame.ts.
 */
import type { C5Part, MapData, Point, Road, Roadwork } from '../map/types';
import { Civil, rgb, seeded, thin, unit, type P2, type P3 } from './civil';
import { across, c5Stations, covered, eastEdge, groundSpans, lowStations, spanOf, westEdge, type Span, type Station } from './c5Frame';
import { cutBackPieces } from './road';
import { findMerges, lines, MERGE, type Line, type Merge } from './merges';
import { distanceToSegment } from './polygon';
import { SegmentGrid } from './spatialGrid';
import { groundAt, terrainBox } from './terrain';
import type { Mat } from './civilTiles';

/** Road surfaces lie this far over a road's `z`, as everywhere in the city (cityGeometry.ts ROAD_Y). */
const TOP = 0.2;
const PARA = '#dcdad3';
const STEEL = '#8f979c';
const POST = '#a4624f';
/** Where along C5 the rail is out (m along the northbound side), and its length. */
export const GAP = { at: 332, long: 24 };

const round2 = (n: number) => Math.round(n * 100) / 100;
const smooth = (t: number) => { const q = Math.max(0, Math.min(1, t)); return q * q * (3 - 2 * q); };
const hash = (i: number, j: number) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
const noise = (x: number, y: number) => { const [i, j] = [Math.floor(x), Math.floor(y)]; const [f, g] = [smooth(x - i), smooth(y - j)]; return (hash(i, j) * (1 - f) + hash(i + 1, j) * f) * (1 - g) + (hash(i, j + 1) * (1 - f) + hash(i + 1, j + 1) * f) * g; };

/** A parapet, its traffic side to the left of the path: sloped foot, soft top edges, a lip over the wall. */
const PARAPET: P2[] = [[0.1, -0.42], [0.1, -0.06], [0.03, 0], [0.03, 0.8], [-0.02, 0.88], [-0.27, 0.88], [-0.32, 0.82], [-0.36, 0.32], [-0.5, 0.1], [-0.5, -0.42]];
const flip = (p: P2[]): P2[] => p.map(([a, b]): P2 => [-a, b]);
/** What a car hits of a parapet, and of the barrier between C5's sides: plain sides, a little higher than they look, so a car leans on them instead of climbing over. */
const SOLID_PARAPET: P2[] = [[0.08, -0.4], [0.08, 1.15], [-0.34, 1.15], [-0.42, -0.4]];
const SOLID_JERSEY: P2[] = [[-0.2, -0.1], [-0.12, 1.0], [0.12, 1.0], [0.2, -0.1]];
const LOW_PARAPET: P2[] = [[0.06, -0.42], [0.06, 0.88], [-0.32, 0.88], [-0.42, -0.42]];
const LOW_CURB: P2[] = [[-0.15, -0.1], [-0.15, 0.17], [0.14, 0.17], [0.17, -0.1]];
const LOW_JERSEY: P2[] = [[-0.3, 0], [-0.07, 0.86], [0.07, 0.86], [0.3, 0]];
const parapetShape = () => (plain ? LOW_PARAPET : PARAPET);
const curbShape = () => (plain ? LOW_CURB : CURB);
const jerseyShape = () => (plain ? LOW_JERSEY : JERSEY);
const JERSEY: P2[] = [[-0.32, 0], [-0.32, 0.08], [-0.13, 0.32], [-0.085, 0.82], [-0.05, 0.86], [0.05, 0.86], [0.085, 0.82], [0.13, 0.32], [0.32, 0.08], [0.32, 0]];
/** A curb, its road to the right of the path. */
const CURB: P2[] = [[-0.16, -0.1], [-0.16, 0.14], [-0.13, 0.17], [0.09, 0.17], [0.15, 0.12], [0.17, -0.1]];
const GIRDER: P2[] = [[-4.75, 0.0], [-4.75, -0.28], [-2.75, -0.58], [-2.45, -0.7], [-1.95, -1.55], [-1.8, -1.62], [1.8, -1.62], [1.95, -1.55], [2.45, -0.7], [2.75, -0.58], [4.75, -0.28], [4.75, 0.0]];
const BEAM: P2[] = [[-0.42, -0.42], [-0.42, -0.55], [-0.13, -0.72], [-0.13, -1.32], [-0.34, -1.48], [-0.34, -1.68], [0.34, -1.68], [0.34, -1.48], [0.13, -1.32], [0.13, -0.72], [0.42, -0.55], [0.42, -0.42]];
const rect = (a: number, b: number, z0: number, z1: number): P2[] => [[a, z0], [a, z1], [b, z1], [b, z0]];

export interface WorksSign { key: 'arrow' | 'guide'; at: [P3, P3, P3, P3] }
export interface Works { civil: Civil; tufts: { p: P3; n: P3; s: number; dry: number }[]; signs: WorksSign[]; glows: [P3, P3, P3, P3][]; /** What stands loose where the road is dug up, for the map. */ loose: Roadwork[] }

const materialOf = (r: Road): Mat => (r.w > 17 ? 'r5' : r.w > 11 ? 'r3' : r.w > 5.5 ? 'r2' : 'r1');

/** Pieces of a line of stations where `f` gives something, each piece at least two long. */
function runs<T>(qs: Station[], f: (q: Station) => T | null): T[][] {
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

function rail(c: Civil, line: P3[], up: number) {
  if (plain) return;
  const path = thin(line);
  const { at } = Civil.frame(path);
  for (let i = 0; i + 1 < path.length; i++) c.bar('paint', [path[i][0], path[i][1], path[i][2] + up], [path[i + 1][0], path[i + 1][1], path[i + 1][2] + up], 0.055, STEEL, 5);
  let k = 0;
  for (let d = 0.6; d < at[at.length - 1]; d += 2.6) { while (at[k + 1] < d) k++; const t = (d - at[k]) / (at[k + 1] - at[k]); const p = [0, 1, 2].map((e) => path[k][e] * (1 - t) + path[k + 1][e] * t); c.bar('paint', [p[0], p[1], p[2] + 0.84], [p[0], p[1], p[2] + up], 0.045, STEEL, 4); }
}

/** A round column with a cap that widens toward the deck. `along` is the cap's angle on the map. */
function pier(c: Civil, x: number, y: number, z0: number, top: number, r: number, along: number, half: number, deep = 1.4) {
  c.loft('cast', [c.ring(x, y, z0 - 0.3, r * 1.6, 16), c.ring(x, y, z0 + 0.35, r * 1.6, 16), c.ring(x, y, z0 + 0.45, r * 1.5, 16)], '#d2d0c8');
  c.loft('cast', [c.ring(x, y, z0 + 0.3, r, 16), c.ring(x, y, top - 1.2, r, 16)], '#e2e0d8', false, false, true);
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
/** The version being built. */
let plain = false;

function build(map: MapData, lite: boolean): Works | null {
  plain = lite;
  const all = c5Stations(map);
  const low = lowStations(all);
  if (low.length < 3 || !map.terrain) return null;
  const { terrain } = map;
  const c = new Civil();
  if (lite) c.tolerance = 0.09;
  const signs: WorksSign[] = [];
  const glows: Works['glows'] = [];
  const loose: Roadwork[] = [];
  const parts = map.roads.filter((r) => r.part);
  const near = map.roads.filter((r) => r.cls !== 'path' && !r.part && r.points.some((p) => { const b = terrainBox(terrain); return p[0] > b.minX && p[0] < b.maxX && p[1] > b.minY && p[1] < b.maxY; }));
  const P = (q: Station, o: number, z: number): P3 => [...across(q, o), z + TOP];

  /** Does another road run through here at about this height? Then no curb or parapet stands there. */
  const grid = new SegmentGrid<{ r: Road; z: number }>(30);
  for (const r of [...parts, ...near]) for (let i = 0; i + 1 < r.points.length; i++) grid.insert(r.points[i], r.points[i + 1], { r, z: r.z?.[i] ?? 0 });
  const open = (p: P3, except: C5Part[], room = 0.9) => grid.query([p[0], p[1]], [p[0], p[1]], 14).some(({ a, b, item: { r, z } }) => !(r.part && except.includes(r.part)) && Math.abs(z + TOP - p[2]) < 1.1 && distanceToSegment([p[0], p[1]], a, b) <= r.w / 2 + room);
  /** The pieces of a path that no other road runs through. */
  const clear = (path: P3[], except: C5Part[], room?: number): P3[][] => {
    const out: P3[][] = [];
    let now: P3[] = [];
    for (const p of path) if (open(p, except, room)) { if (now.length > 1) out.push(now); now = []; } else now.push(p);
    if (now.length > 1) out.push(now);
    return out;
  };
  /** A parapet with its rail; traffic on the left of the way the path runs. */
  const parapet = (path: P3[], except: C5Part[], rails = true) => { for (const q of clear(path, except)) { c.sweep('cast', q, parapetShape(), { closed: plain ? 'under' : true, color: PARA }); c.solid('wall', () => c.sweep('cast', q, SOLID_PARAPET, { closed: true }), 0, true); if (rails) { const { right } = Civil.frame(q); rail(c, q.map((p, i): P3 => [p[0] - right[i][0] * 0.15, p[1] - right[i][1] * 0.15, p[2]]), 1.14); } } };
  /** A curb; its road on the right of the path. */
  const curb = (path: P3[], except: C5Part[]) => { for (const q of clear(path, except, 0.1)) c.solid('road', () => c.sweep('cast', q, curbShape(), { closed: plain ? 'under' : true, color: '#dedcd4' })); };

  const joins = findMerges(parts).map((m) => joint(m, parts)).filter((j) => j !== null);
  roads(c, map, parts, joins);
  for (const j of joins) gore(c, j, low);
  /** Two roads that split or join here: paint between them until there's room for a curb. */
  const merging = (a: C5Part, b: C5Part) => joins.some(({ m }) => { const q = [m.before.part, m.after.part]; return (q.includes(a) && m.branch.part === b) || (q.includes(b) && m.branch.part === a); });
  // Plain asphalt under the service road where it's wider than its lanes.
  for (const t of runs(low, (q) => { const x = spanOf(q, 'service'); return x ? { q, x } : null; })) c.solid('road', () => c.strip('tar', t.map(({ q, x }) => P(q, x.b + 0.1, x.z - 0.02)), t.map(({ q, x }) => P(q, x.a - 0.1, x.z - 0.02))), -0.02);

  // --- The outer edges. West: BGC's street level over a wall. East: the service road's wall, the Embo side below.
  for (const w of runs(low, (q) => q)) {
    const first = (q: Station) => groundSpans(q).reduce((m, x) => (x.a < m.a ? x : m));
    c.solid('road', () => c.strip('cast', w.map((q) => P(q, first(q).a + 0.1, first(q).z - 0.01)), w.map((q) => P(q, westEdge(q) - 0.15, first(q).z + 0.09)), { color: '#cfcdc4' }));
    for (const run of runs(w, (q) => (first(q).z < -0.25 ? q : null))) {
      const face = run.map((q) => ({ q, o: westEdge(q), z: first(q).z }));
      // Where another road starts between BGC and the lane, the wall runs on behind the lane, up to that road's own.
      const [i, j] = [low.indexOf(run[0]), low.indexOf(run[run.length - 1])];
      for (const [k, part, end] of [[i - 1, first(run[0]).part, 0], [j + 1, first(run[run.length - 1]).part, 1]] as const) { const x = low[k] && spanOf(low[k], part); if (!x || x.z > -0.25) continue; const beside = groundSpans(low[k]).filter((s) => s.b <= x.a + 0.1).pop(); const e = { q: low[k], o: beside ? beside.b + Math.max(0.15, Math.min(0.6, x.a - beside.b - 0.1)) : x.a - 0.5, z: x.z }; if (end) face.push(e); else face.unshift(e); }
      c.solid('wall', () => c.strip('wall', face.map((e) => P(e.q, e.o, e.z - 0.2)), face.map((e) => P(e.q, e.o, -0.2)), { fit: true, color: '#ebe7dd' }));
      const top = run.filter((q) => first(q).z < -0.8 && !covered(q));
      for (const t of runs(run, (q) => (top.includes(q) ? P(q, westEdge(q), 0) : null))) parapet(t, first(run[0]).part === 'ramp' ? ['ramp', 'lane'] : ['lane']);
    }
  }
  const lastOf = (q: Station) => groundSpans(q).reduce((m, x) => (x.b > m.b ? x : m));
  const below = (q: Station) => groundAt(terrain, across(q, eastEdge(q) + 9)) - 0.12;
  for (const run of runs(low, (q) => q)) {
    const wall = runs(run, (q) => (lastOf(q).z - below(q) > 0.35 ? q : null));
    for (const w of wall) {
      const mouth = (q: Station) => open(P(q, eastEdge(q), lastOf(q).z), [lastOf(q).part], 0.3);
      c.strip('wall', w.map((q) => P(q, eastEdge(q) + 0.42, below(q) - 0.4)), w.map((q) => P(q, eastEdge(q), lastOf(q).z - 0.3)), { fit: true });
      parapet(w.map((q) => P(q, eastEdge(q), lastOf(q).z)), [lastOf(w[0]).part]);
      // The edge of the drivable area up here: nothing drawn, as along the rest of it (geometry/collision.ts).
      c.solid('wall', () => c.strip('cast', w.map((q) => P(q, eastEdge(q), lastOf(q).z - 0.5)), w.map((q) => P(q, eastEdge(q), lastOf(q).z + 30))), 0, true);
      for (const t of runs(w, (q) => (mouth(q) ? null : q))) c.sweep('cast', t.map((q) => P(q, eastEdge(q) + 1.6, below(q))), [[-0.3, 0], [-0.3, 0.12], [-0.25, 0.15], [0.25, 0.15], [0.3, 0.12], [0.3, 0]], { closed: true, color: '#cfccc2' });
    }
    // The ground from the wall outward.
    c.strip('dirt', run.map((q) => P(q, eastEdge(q) + 14, Math.min(0, groundAt(terrain, across(q, eastEdge(q) + 14))) - 0.12)), run.map((q) => P(q, eastEdge(q) + 0.3, Math.min(lastOf(q).z, below(q)))), { color: '#cbbfab', rows: lite ? 1 : 3 });
  }

  // --- Between the way up to 26th Street and the lane's wall: a sidewalk, down to where the ramp has walls of its own.
  for (const t of runs(low, (q) => { const [r, l] = [spanOf(q, 'ramp'), spanOf(q, 'lane')]; return r && l && r.a < l.a && r.z - l.z > 0.5 ? { q, r, l } : null; })) c.solid('road', () => c.strip('paver', t.map(({ q, r, l }) => P(q, l.a - 0.55, r.z + (r.z > -0.05 ? 0.1 : -0.03))), t.map(({ q, r }) => P(q, r.a - 1.1, r.z - 0.03))));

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
      if (g[i + 1].a - g[i].b < (level && merging(g[i].part, g[i + 1].part) ? MERGE.nose : 0.12) && key !== 'sb|nb') continue;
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
      c.solid('road', () => c.strip('cast', ks.map((k) => M(k, half(k) - 0.2, 0.13)), ks.map((k) => M(k, 0.2 - half(k), 0.13)), { color: '#d3d1c8' }));
      c.solid('wall', () => c.sweep('cast', ks.map((k) => M(k, 0, 0.12)), SOLID_JERSEY, { closed: true }), 0, true);
      c.sweep('cast', ks.map((k) => M(k, 0, 0.12)), jerseyShape(), { closed: plain ? 'under' : true, color: '#e6e4dc' });
      continue;
    }
    if (key.endsWith('hill')) { hills.push(run); continue; }
    const steep = Math.max(...run.map((x) => Math.abs(x.r.z - x.l.z)));
    if (steep < 0.4 || (rp === 'service' && steep < 1.3)) {
      // A strip between two roads at the same level: paved under the covered lane's roof, grass outside.
      curb(back.map((k) => L(k, 0.16)), both); curb(ks.map((k) => R(k, 0.16)), both);
      const edge = (k: number) => { const { q, l, r } = run[k]; if (!covered(q)) return null; const o = roofRight(q); return o > l.b + 1 && o < r.a - 1 ? o + 0.4 : null; };
      for (const t of runs(low, (q) => { const k = run.findIndex((x) => x.q === q); return k < 0 || edge(k) === null ? null : k; })) {
        c.solid('road', () => c.strip('paver', t.map((k) => P(run[k].q, edge(k)!, run[k].l.z + 0.16)), t.map((k) => L(k, 0.2, 0.16)), {}));
        c.sweep('cast', t.map((k) => P(run[k].q, edge(k)!, run[k].l.z)), rect(-0.12, 0.12, -0.1, 0.24), { closed: true, color: '#cfccc2' });
      }
      const wide = (k: number) => run[k].r.a - run[k].l.b;
      const from = (k: number) => (edge(k) === null ? run[k].l.b + 0.2 : edge(k)! + 0.1);
      const lift = (k: number, t: number) => 0.12 + Math.min(0.9, (run[k].r.a - from(k)) * 0.06) * Math.sin(Math.PI * t) + (t > 0 && t < 1 ? (noise(run[k].q.s * 0.13, t * 5) - 0.5) * 0.25 * Math.min(1, wide(k) / 8) : 0);
      const n = Math.max(...ks.map(wide)) > 4 ? 6 : 2;
      c.solid('road', () => c.sheet('grass', run.length - 1, n, (i, j) => { const [t, { q, l, r }] = [j / n, run[i]]; const o = from(i) + (r.a - 0.2 - from(i)) * t; return P(q, o, l.z + (r.z - l.z) * t + lift(i, t)); }, (p) => 0.04 + 0.3 * noise(p[0] * 0.2, p[1] * 0.2)));
      for (const [k, on] of [[0, -1], [run.length - 1, 1]] as const) if (merging(lp, rp) && wide(k) < 6) nose(c, L(k, 0.16), R(k, 0.16), [-run[k].q.n[1] * on, run[k].q.n[0] * on]);
      continue;
    }
    // One road higher than the other: a wall under the higher one's edge.
    const up = run[Math.floor(run.length / 2)].r.z > run[Math.floor(run.length / 2)].l.z;
    const hi = (k: number) => (up ? run[k].r.z : run[k].l.z);
    const lo = (k: number) => (up ? run[k].l.z : run[k].r.z);
    const face = (k: number) => { const { l, r } = run[k]; const g = Math.max(0.15, Math.min(0.6, r.a - l.b - 0.1)); return up ? r.a - g : l.b + g; };
    const lowEdge = (k: number) => (up ? run[k].l.b : run[k].r.a);
    const w = Math.max(...ks.map((k) => Math.abs(face(k) - lowEdge(k))));
    c.solid('wall', () => c.strip('wall', ks.map((k) => P(run[k].q, face(k), Math.min(hi(k), lo(k)) - 0.3)), ks.map((k) => P(run[k].q, face(k), Math.max(hi(k) - 0.25, lo(k) - 0.3))), { fit: true, color: '#efece3' }));
    // Up there: solid from the road's edge out to the wall's face.
    c.solid('road', () => c.strip('cast', ks.map((k) => P(run[k].q, face(k) + (up ? 0 : 0.05), hi(k) - 0.02)), ks.map((k) => P(run[k].q, up ? run[k].r.a + 0.1 : run[k].l.b - 0.1, hi(k) - 0.02)), { color: '#cfcdc4' }));
    c.solid('road', () => c.strip(w > 2.4 ? 'grass' : 'cast', ks.map((k) => P(run[k].q, Math.max(face(k), lowEdge(k)), lo(k) + 0.1)), ks.map((k) => P(run[k].q, Math.min(face(k), lowEdge(k)), lo(k) + 0.1)), { color: w > 2.4 ? '#ffffff' : '#cfcdc4', soil: 0.2 }));
    const edge = up ? back : ks;
    for (const t of runs(edge.map((k) => run[k].q), (q) => { const k = run.findIndex((x) => x.q === q); return hi(k) - lo(k) > 0.8 ? P(q, face(k), hi(k)) : null; })) parapet(t, both);
    curb((up ? back : ks).map((k) => P(run[k].q, lowEdge(k) + (up ? 0.16 : -0.16), lo(k))), both);
  }

  bridge(c, map, low, parapet);
  const hill = hillside(c, hills, P, parapet);
  roof(c, low, P, parapet, curb, glows);
  flyover(c, map, low, parapet);
  if (hill) digUp(c, hill, signs, loose);
  if (hill) guide(c, low, P, signs);
  ground(c, map, low);
  return { civil: c, tufts: hill && !lite ? grass(hill) : [], signs, glows, loose };
}

/** Every road's own surface, its cut-back ends, and the junctions between them. */
function roads(c: Civil, map: MapData, parts: Road[], joins: Join[]) {
  const order: Record<string, number> = { sb: 0, nb: 0, bridge: 1, service: 1, lane: 2, inner: 1, pocket: 1, merge: 2, upper: 2, ramp: 3, flyover: 2 };
  // Lines run on from one piece of a road to the next.
  const from = new Map<string, number>();
  const key = (p: Point) => `${p[0]},${p[1]}`;
  const waiting = [...parts];
  while (waiting.length) {
    const i = Math.max(0, waiting.findIndex((r) => !waiting.some((o) => o !== r && o.part === r.part && o.w === r.w && key(o.points[o.points.length - 1]) === key(r.points[0]))));
    const [r] = waiting.splice(i, 1);
    const y = TOP + (order[r.part!] ?? 0) * 0.012 + (r.lift ?? 0) * 0.004;
    const pts = r.points.map((p, i): P3 => [p[0], p[1], (r.z?.[i] ?? 0) + y]);
    const { at } = Civil.frame(pts);
    const total = at[at.length - 1];
    // A joining road's own surface starts where it's clear of the main one.
    const opens = joins.filter((j) => j.m.branch === r);
    const [t0, t1] = [Math.max(0, r.trim?.[0] ?? 0, ...opens.filter((j) => j.m.splits).map((j) => j.d0 - 0.5)), total - Math.max(0, r.trim?.[1] ?? 0, ...opens.filter((j) => !j.m.splits).map((j) => j.d0 - 0.5))];
    const start = from.get(`${r.part} ${r.w} ${key(r.points[0])}`) ?? r.points[0][0] % 40;
    from.set(`${r.part} ${r.w} ${key(r.points[r.points.length - 1])}`, start + total);
    const cut: P3[] = [];
    const point = (d: number): P3 => { let i = 1; while (i < at.length - 1 && at[i] < d) i++; const t = (d - at[i - 1]) / (at[i] - at[i - 1] || 1); return [0, 1, 2].map((e) => pts[i - 1][e] + (pts[i][e] - pts[i - 1][e]) * t) as P3; };
    if (t1 - t0 < 0.5) continue;
    cut.push(point(t0));
    for (let i = 0; i < pts.length; i++) if (at[i] > t0 + 0.4 && at[i] < t1 - 0.4) cut.push(pts[i]);
    cut.push(point(t1));
    c.solid('road', () => c.road(materialOf(r), cut, r.w, 0.015, start + t0), y - TOP);
    for (const piece of cutBackPieces(r.points, r.z, r.trim)) c.solid('road', () => c.sweep('tar', piece.pts.map((p, i): P3 => [p[0], p[1], (piece.zs?.[i] ?? 0) + y - 0.01]), [[-r.w / 2, 0], [r.w / 2, 0]]), y - 0.01 - TOP);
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
    const top = (p: Point): P3 => [p[0], p[1], level(p, j.z) + TOP + (j.patch ? -0.01 : 0.03)];
    j.ring.forEach((p, i) => { const q = j.ring[(i + 1) % j.ring.length]; c.solid('road', () => c.tri('tar', [top(m), top(p), top(q)], [m, p, q], [1, 1, 1]), j.patch ? -0.01 : 0.03); });
  }
}

interface Join { m: Merge; main: Line; /** Which side of the main road, going from the shared end: 1 right, -1 left. */ side: 1 | -1; /** Half the main road and half the branch (m). */ wm: number; wb: number; /** Along the branch: every step's place beside the main road, and heights (the branch's, the main road's). */ at: { d: number; u: number; o: number; z: number; zm: number }[]; /** Where the branch starts to stick out, is clear of the main road, and has room for the curb's nose. */ dE: number; d0: number; d1: number }

/** Measures one split or merge. */
function joint(m: Merge, parts: Road[]): Join | null {
  const { main, branch } = lines(m, parts);
  const apart = m.splits ? m.after : m.before;
  const [wm, wb] = [apart.w / 2, m.branch.w / 2];
  const zs = m.branch.z && (m.splits ? m.branch.z : [...m.branch.z].reverse());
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
    at.push({ d, u: f.u, o: f.o, z: zs ? zs[i - 1] + (zs[i] - zs[i - 1]) * t : 0, zm: level(main.point(f.u)) });
    if (Math.abs(f.o) - wm - wb > MERGE.nose + 1.5) break;
  }
  if (!side) return null;
  for (const e of at) e.o *= side;
  const first = (f: (o: number) => boolean) => at.find((e) => f(e.o))?.d;
  const [dE, d0] = [first((o) => o + wb > wm + 0.05), first((o) => o - wb >= wm)];
  if (dE === undefined || d0 === undefined) return null;
  return { m, main, side: side as 1 | -1, wm, wb, at, dE, d0, d1: first((o) => o - wb >= wm + MERGE.nose) ?? at[at.length - 1].d };
}

/** A round nose on the curb where two roads part: from the end of the left curb round to the right one. `on` points away from the strip. */
function nose(c: Civil, l: P3, r: P3, on: Point) {
  const [mx, my, z] = [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2, (l[2] + r[2]) / 2];
  const [ax, ay] = [(l[0] - r[0]) / 2, (l[1] - r[1]) / 2];
  const rad = Math.hypot(ax, ay);
  const arc = Array.from({ length: 11 }, (_, i): P3 => { const t = (i / 10) * Math.PI; return [mx + ax * Math.cos(t) + on[0] * rad * 1.25 * Math.sin(t), my + ay * Math.cos(t) + on[1] * rad * 1.25 * Math.sin(t), z]; });
  // The road stays on the right of the way the curb runs.
  const turn = ax * on[1] - ay * on[0];
  c.solid('road', () => c.sweep('cast', turn > 0 ? [...arc].reverse() : arc, curbShape(), { closed: plain ? 'under' : true, color: '#dedcd4', crease: 60 }));
  for (let i = 0; i < 10; i++) c.solid('road', () => c.tri('cast', [[mx, my, z + 0.17], [arc[i][0], arc[i][1], z + 0.15], [arc[i + 1][0], arc[i + 1][1], z + 0.15]], [[mx, my], [arc[i][0], arc[i][1]], [arc[i + 1][0], arc[i + 1][1]]], rgb('#dedcd4'), [[0, 0, 1], [0, 0, 1], [0, 0, 1]]));
}

const PAINT = '#dfe1dc';
/** The surface and the paint where a road splits off or joins: asphalt across, a dashed line over the opening, white chevrons in the wedge. */
function gore(c: Civil, j: Join, low: Station[]) {
  const { m, main, side, wm, wb, at, dE, d0, d1 } = j;
  /** Across the wedge from the one road's height to the other's. */
  const zAt = (u: number, o: number) => { let i = 1; while (i < at.length - 1 && at[i].u < u) i++; const [a, b] = [at[i - 1], at[i]]; const t = Math.max(0, Math.min(1, (u - a.u) / (b.u - a.u || 1))); const [z, zm] = [a.z + (b.z - a.z) * t, a.zm + (b.zm - a.zm) * t]; const over = Math.max(0, Math.min(1, (o - wm) / Math.max(0.2, oAt(u) - wb - wm))); return zm + (z - zm) * over; };
  const oAt = (u: number) => { let i = 1; while (i < at.length - 1 && at[i].u < u) i++; const [a, b] = [at[i - 1], at[i]]; const t = Math.max(0, Math.min(1, (u - a.u) / (b.u - a.u || 1))); return a.o + (b.o - a.o) * t; };
  /** `u` along the main road, `o` m out from its middle on the branch's side. */
  const G = (u: number, o: number, up: number): P3 => [...main.point(u, o * side), zAt(u, o) + TOP + up];
  const uOf = (d: number) => at.reduce((b, e) => (Math.abs(e.d - d) < Math.abs(b.d - d) ? e : b)).u;
  const steps = (a: number, b: number, by = 2.5) => { const n = Math.max(1, Math.ceil((b - a) / by)); return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n); };
  const [uE, u0, u1] = [uOf(dE), uOf(d0), uOf(d1)];
  const end = Math.min(main.long, u1 + 7);
  c.solid('road', () => c.strip('tar', steps(uE, u0 + 0.6).map((u) => G(u, wm - 1.1, 0.045)), steps(uE, u0 + 0.6).map((u) => G(u, oAt(u) + wb, 0.045))), 0.045);
  c.solid('road', () => c.strip('tar', steps(u0 - 0.4, end).map((u) => G(u, wm - 0.25, -0.012)), steps(u0 - 0.4, end).map((u) => G(u, Math.max(oAt(u) - wb, wm) + 0.25, -0.012))), -0.012);
  const line = (us: number[], o: (u: number) => number, w = 0.15, col = PAINT) => c.strip('paint', us.map((u) => G(u, o(u) - w / 2, 0.062)), us.map((u) => G(u, o(u) + w / 2, 0.062)), { color: col });
  // White on the road's right, yellow on its left, in the way of travel.
  const onRight = m.splits === side > 0;
  const uS = at.find((e) => e.o + wb >= wm)!.u;
  line(steps(uS, u0 + 0.6), (u) => Math.max(wm, oAt(u) + wb) - 0.62, 0.14, onRight ? PAINT : '#dba42e');
  // The wedge's tip: where the two roads' own lines meet.
  const uT = Math.max(uE, at.find((e) => e.o - wb + 0.62 >= wm - 0.62)?.u ?? u0);
  for (let u = uE + 3; u < uT - 2; u += 3.5) line([u, u + 1.6], () => wm - 0.62, 0.16);
  // The wedge: white along both roads, chevrons between, pointing at the traffic that has to choose.
  const [inner, outer] = [() => wm - 0.62, (u: number) => oAt(u) - wb + 0.62];
  line(steps(uT, end), inner, 0.2); line(steps(uT, end), (u) => Math.max(inner(), outer(u)), 0.2);
  const way = m.splits ? 1 : -1;
  for (let u = uT + 2; u < u1 + 2.5; u += 3) {
    const half = (outer(u) - inner()) / 2;
    if (half < 0.5) continue;
    const mid = inner() + half;
    const e = half * 0.85;
    const T = 0.62;
    for (const s of [-1, 1]) {
      // Each arm runs back from the point, and stops at the line on its side.
      const far = u + way * e;
      if (Math.max(u, far) + T > u1 + 0.6) continue;
      const lim = s < 0 ? inner() + 0.22 : outer(far) - 0.22;
      c.quad('paint', G(u, mid, 0.06), G(far, lim, 0.06), G(far + T, lim, 0.06), G(u + T, mid, 0.06), [[0, 0], [half, 0], [half, 0.5], [0, 0.5]], rgb(PAINT), [[0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 0, 1]]);
    }
  }
  void low;
}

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
export const roofRight = (q: Station) => { const [u, l] = [spanOf(q, 'upper')!, spanOf(q, 'lane')!]; return Math.max(u.b + 1.9, l.b + 1.7); };

/** The covered lane: BGC's street runs on over it. Posts, beams, lights, the upper road's curbs and its parapet. */
function roof(c: Civil, low: Station[], P: Put, parapet: Wall, curb: (path: P3[], except: C5Part[]) => void, glows: Works['glows']) {
  for (const run of runs(low, (q) => (covered(q) ? q : null))) {
    const z = (q: Station) => spanOf(q, 'upper')!.z;
    const [L, R] = [(q: Station) => westEdge(q), roofRight];
    // Lanes above and below, the slab between them.
    c.solid('road', () => c.strip('paver', run.map((q) => P(q, R(q), z(q) - 0.03)), run.map((q) => P(q, L(q) - 0.2, z(q) - 0.03)), {}), -0.03);
    c.solid('post', () => c.strip('cast', run.map((q) => P(q, L(q), z(q) - 0.75)), run.map((q) => P(q, R(q), z(q) - 0.75)), { color: '#c9c6bc', down: true }));
    c.sweep('cast', run.map((q) => P(q, R(q), z(q))), [[-0.1, -0.95], [0.08, -0.95], [0.12, -0.9], [0.12, 0]], { color: '#e2dfd6' });
    parapet(run.map((q) => P(q, R(q), z(q))), ['upper', 'lane']);
    const u = (q: Station) => spanOf(q, 'upper')!;
    curb([...run].reverse().map((q) => P(q, u(q).b + 0.16, z(q))), ['upper']); curb(run.map((q) => P(q, u(q).a - 0.16, z(q))), ['upper']);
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
    // Its mouth: a face over the lane and the end of the upper road's embankment.
    const m = run[0];
    c.sweep('cast', [P(m, L(m), z(m)), P(m, R(m), z(m))], rect(-0.3, 0.3, -1.75, -0.02), { closed: true, color: '#dedbd1' });
    c.solid('wall', () => c.strip('wall', [P(m, lane(m).b + 1.9, lane(m).z - 0.2), P(m, R(m) + 0.1, lane(m).z - 0.2)], [P(m, lane(m).b + 1.9, z(m) - 0.3), P(m, R(m) + 0.1, z(m) - 0.3)], { fit: true, color: '#efece3' }));
  }
}

/** Where a map point is among the stations: the nearest one and how far across. */
function locate(low: Station[], p: Point): { q: Station; o: number } {
  let best = low[0];
  let d = Infinity;
  for (const q of low) { const e = Math.abs((p[0] - q.p[0]) * -q.n[1] + (p[1] - q.p[1]) * q.n[0]); if (e < d) { d = e; best = q; } }
  return { q: best, o: (p[0] - best.p[0]) * best.n[0] + (p[1] - best.p[1]) * best.n[1] };
}
/** A road's points every `step` m, with heights. */
function fine(r: Road, step = 2): P3[] {
  const out: P3[] = [];
  for (let i = 0; i + 1 < r.points.length; i++) { const [a, b] = [r.points[i], r.points[i + 1]]; const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); for (let k = i ? 1 : 0; k <= n; k++) { const t = k / n; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (r.z?.[i] ?? 0) * (1 - t) + (r.z?.[i + 1] ?? 0) * t + TOP]); } }
  return out;
}
const angleOf = (path: P3[], i: number) => { const [a, b] = [path[Math.max(0, i - 1)], path[Math.min(path.length - 1, i + 1)]]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };

/** 26th Street over C5: beams, two decks with a strip between them, sidewalks, parapets, columns between the lanes below. */
function bridge(c: Civil, map: MapData, low: Station[], parapet: Wall) {
  const decks: P3[][] = [];
  const long: P3[][] = [];
  const all: P3[] = [];
  for (const r of map.roads) {
    if (r.part !== 'bridge') continue;
    const within = (room: number) => fine(r).filter((p) => { const { q, o } = locate(low, [p[0], p[1]]); const s = spanOf(q, 'service'); return !!s && o > westEdge(q) - 0.5 - room && o < s.a - 0.6 + room / 4; });
    if (within(0).length > 12) { decks.push(within(0)); long.push(within(9)); }
  }
  for (const d of decks) {
    all.push(...d);
    const half = 6.12;
    c.sweep('cast', d, [[-half - 0.2, -0.04], [-half - 0.2, plain ? -1.5 : -0.42], [half + 2.4, plain ? -1.5 : -0.42], [half + 2.4, -0.04]], { color: '#d8d5cb' });
    if (!plain) for (let k = 0; k < 6; k++) c.sweep('cast', d, BEAM.map(([a, b]): P2 => [a - 5.4 + k * 2.6, b]), { closed: true, color: '#d3d0c6', crease: 20 });
    const { right } = Civil.frame(d);
    const side = (o: number, z = 0) => d.map((p, i): P3 => [p[0] + right[i][0] * o, p[1] + right[i][1] * o, p[2] + z]);
    c.solid('road', () => { c.sweep('cast', side(half + 0.16), flip(curbShape()), { closed: plain ? 'under' : true, color: '#dedcd4' }); c.strip('paver', side(half + 2.1, 0.17), side(half + 0.25, 0.17)); });
    parapet(side(half + 2.35), ['bridge'], true);
    c.solid('road', () => c.sweep('cast', side(-half - 0.16), curbShape(), { closed: plain ? 'under' : true, color: '#dedcd4' }));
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
    const up = (z: number) => (p: P3): P3 => [p[0], p[1], p[2] + z];
    c.solid('road', () => c.strip('cast', ea.map(up(0.15)), eb.map(up(0.15)), { color: '#d3d1c8' })); c.strip('cast', ea.map(up(-0.42)), eb.map(up(-0.42)), { color: '#c9c6bc', down: true });
    const middle = ea.map((p, i): P3 => [(p[0] + eb[i][0]) / 2, (p[1] + eb[i][1]) / 2, p[2] + 0.14]);
    c.sweep('cast', middle, jerseyShape(), { closed: plain ? 'under' : true, color: '#e6e4dc' });
    c.solid('wall', () => c.sweep('cast', middle, SOLID_JERSEY, { closed: true }), 0, true);
  }
  if (all.length) { const s = all.filter((p) => locate(low, [p[0], p[1]]).o > 8).map((p) => locate(low, [p[0], p[1]]).q.s); bridgeAt = [Math.min(...s) - 8, Math.max(...s) + 8]; }
}

/** The flyover from C5 up to 26th Street: one hollow beam with sloped sides; solid where it comes down. */
function flyover(c: Civil, map: MapData, low: Station[], parapet: Wall) {
  for (const r of map.roads) {
    if (r.part !== 'flyover') continue;
    const all = fine(r);
    const floor = all.map((p) => { const { q, o } = locate(low, [p[0], p[1]]); if (q === low[low.length - 1]) return TOP; if (o < westEdge(q)) return TOP; return Math.min(...q.spans.filter((x) => x.part !== 'flyover').map((x) => x.z), 0) + TOP; });
    let run: number[] = [];
    const flush = () => {
      if (run.length > 2) {
        const path = run.map((i) => all[i]);
        const high = Math.max(...run.map((i) => all[i][2] - floor[i])) > 2.2;
        const { at, right } = Civil.frame(path);
        const side = (o: number, z: (i: number) => number) => path.map((p, i): P3 => [p[0] + right[i][0] * o, p[1] + right[i][1] * o, z(i)]);
        c.sweep('cast', path, GIRDER, { color: '#dedbd1', crease: 30 });
        parapet(side(4.72, (i) => path[i][2]), ['flyover']);
        parapet(side(-4.72, (i) => path[i][2]).reverse(), ['flyover']);
        // Solid while it's still low.
        const solid = run.map((i, k) => ({ i, k })).filter(({ i }) => all[i][2] - floor[i] < 2.4);
        if (solid.length > 1) for (const o of [4.6, -4.6]) c.solid('wall', () => c.strip('wall', solid.map(({ i, k }): P3 => [path[k][0] + right[k][0] * o, path[k][1] + right[k][1] * o, floor[i] - 0.3]), solid.map(({ k }): P3 => [path[k][0] + right[k][0] * o, path[k][1] + right[k][1] * o, path[k][2] - 0.2]), { fit: true }));
        if (high) {
          let last = -20;
          path.forEach((p, k) => {
            const { q, o } = locate(low, [p[0], p[1]]);
            if (q === low[low.length - 1] || at[k] - last < 27 || at[k] < 9 || p[2] - floor[run[k]] < 3.4) return;
            const a = angleOf(path, k);
            const lane = spanOf(q, 'lane');
            const free = !q.spans.some((x) => x.part !== 'flyover' && x.part !== 'ramp' && o > x.a - 1 && o < x.b + 1);
            if (free) { last = at[k]; pier(c, p[0], p[1], floor[run[k]], p[2] - 1.6, 0.8, a + Math.PI / 2, 2.1, 1.5); return; }
            // Over the lane: a beam from BGC's wall to a column on the lane's other side.
            if (!lane || p[2] > 1.2) return;
            last = at[k];
            const [w, e] = [westEdge(q) - 0.3, lane.b + 2.1];
            const top = p[2] - 1.6;
            const [s, t] = [across(q, w), across(q, e)];
            c.sweep('cast', [[...s, top], [...t, top]], rect(-0.7, 0.7, -1.3, 0), { closed: true, color: '#e2e0d8' });
            const col = across(q, lane.b + 1.4);
            c.solid('post', () => c.loft('cast', [c.ring(col[0], col[1], floor[run[k]] - 0.2, 0.8, 8), c.ring(col[0], col[1], top - 1, 0.8, 8)], '#ffffff', false), 0, true);
            c.loft('cast', [c.ring(col[0], col[1], floor[run[k]] - 0.2, 0.7, 16), c.ring(col[0], col[1], top - 1.2, 0.7, 16)], '#e2e0d8', false, false, true);
          });
        }
      }
      run = [];
    };
    all.forEach((p, i) => { if (p[2] - floor[i] > 0.35) run.push(i); else flush(); });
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
function ground(c: Civil, map: MapData, low: Station[]) {
  const t = map.terrain!;
  const at = (i: number, j: number): P3 => [t.x0 + i * t.s, t.y0 + j * t.s, t.h[j * t.nx + i] - 0.17 + TOP];
  const inner = new Set<number>();
  const [lo, hi] = [low[0], low[low.length - 1]];
  const ends = (y: number) => y > lo.p[1] - 30 && y < hi.p[1] + 30;
  for (let j = 0; j < t.ny; j++) for (let i = 0; i < t.nx; i++) { const p = at(i, j); if (!ends(p[1])) { inner.add(j * t.nx + i); continue; } const { q, o } = locate(low, [p[0], p[1]]); if (o < eastEdge(q) + 5) inner.add(j * t.nx + i); }
  const col = rgb('#cbbfab');
  // Two cells at a time, or four: the ground is smooth out here.
  const by = plain ? 4 : 2;
  for (let j = 0; j + by < t.ny; j += by) for (let i = 0; i + by < t.nx; i += by) {
    const k = [[i, j], [i + by, j], [i + by, j + by], [i, j + by]];
    if (k.some(([a, b]) => inner.has(b * t.nx + a))) continue;
    const p = k.map(([a, b]) => at(a, b));
    c.quad('dirt', p[0], p[1], p[2], p[3], p.map((e): P2 => [e[0], e[1]]) as [P2, P2, P2, P2], col);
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

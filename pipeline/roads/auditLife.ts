/**
 * The second look over the finished streets (roads/audit.ts is the first): do they work with everything on them? Where cars
 * really drive against where the paint is, what stands or parks in a bad place, where crossings lead, and the slopes.
 */
import type { MapData } from '../../src/map/types';
import { DRESSING, dressingCorners, ARMS } from '../../src/geometry/dressing';
import { hillAt, setHills } from '../../src/geometry/hills';
import { dist, Line, turnOf, type P } from '../../src/geometry/line';
import { PARKED_MODELS } from '../../src/car/parked';
import { unpack } from '../../src/map/streets';
import { buildRoadGraph } from '../../src/routing/graph';
import { junctionGroups } from '../../src/traffic/junctions';
import { Signals } from '../../src/traffic/signals';
import { lanePlace, openLanes, parkingRoom, TrafficSim } from '../../src/traffic/sim';
import { boxOf, deg, type Finding, Grid, r1, segDist } from './audit';
import { area, both, grow, Inside, minus, union, type Rings } from './surface';
import { blindApproaches } from './lamps';
import { group, pieces } from './lay';

const ccw = (q: P[]): P[] => (area([q]) > 0 ? q : [...q].reverse());

export function auditLife(map: MapData, opts: { spots?: number; seconds?: number } = {}): Finding[] {
  const S = map.streets;
  if (!S) return [];
  setHills(map.hills);
  const found: Finding[] = [];
  const add = (check: string, at: P, size: number, note: string) => found.push({ check, at: [r1(at[0]), r1(at[1])], size: r1(size), note });
  const rings = (l: number[][][]) => l.flatMap((q) => q.map(unpack)) as Rings;
  const main = grow(grow(union(rings(S.main)), 0.03), -0.03).filter((q) => Math.abs(area([q])) > 0.4);
  const side = union(rings(S.side));
  const all = grow(grow(union(main, side), 0.03), -0.03).filter((q) => Math.abs(area([q])) > 0.4);
  const walk = union([...rings(S.walk), ...rings(S.slopes ?? [])]);
  const [onMain, onAll, onWalk, onSide] = [new Inside(main), new Inside(all), new Inside(walk), new Inside(side)];
  const playable = map.playable ? new Inside([map.playable]) : null;
  const inPlay = (p: P) => !playable || playable.has(p);
  const curbs = new Grid<[P, P]>(12);
  for (const q of all) q.forEach((a, i) => { const b = q[(i + 1) % q.length]; curbs.add(boxOf([a, b]), [a, b]); });
  const toCurb = (p: P, reach = 14) => curbs.near(p, reach).reduce((d, [a, b]) => Math.min(d, segDist(p, a, b)), Infinity);
  const far = new Grid<[P, P, number]>(30);
  for (const r of map.roads) if (r.cls !== 'path' && (r.part || r.scenery)) for (let i = 1; i < r.points.length; i++) far.add(boxOf([r.points[i - 1], r.points[i]]), [r.points[i - 1], r.points[i], r.w]);
  const atJoint = (p: P, r = 12) => far.near(p, r + 12).some(([a, b, w]) => segDist(p, a, b) < w / 2 + r);
  const lines = S.lines.map((l) => new Line(unpack(l.p) as P[]));
  const zebras = map.crossings.filter((c) => Math.abs(c.z) < 0.1 && inPlay(c.c));
  const zebraGrid = new Grid<(typeof zebras)[0]>(20);
  for (const c of zebras) zebraGrid.add([c.c[0] - c.half, c.c[1] - c.half, c.c[0] + c.half, c.c[1] + c.half], c);
  const inZebra = (p: P, room = 0) => zebraGrid.near(p, 4).some((c) => { const [dx, dy] = [p[0] - c.c[0], p[1] - c.c[1]]; return Math.abs(dx * c.dir[0] + dy * c.dir[1]) < c.w / 2 + room && Math.abs(-dx * c.dir[1] + dy * c.dir[0]) < c.half; });
  const ramps = new Grid<number[]>(12);
  for (const r of S.ramps ?? []) ramps.add([r[0], r[1], r[0], r[1]], r);
  /** On a lowered bit of sidewalk. */
  const onRamp = (p: P) => ramps.near(p, 5).some(([x, y, rot, half]) => { const [c, s] = [Math.cos(rot), Math.sin(rot)]; const d = (p[0] - x) * c + (p[1] - y) * s; return d > -0.3 && d < 1.7 && Math.abs((p[1] - y) * c - (p[0] - x) * s) < half; });
  const solids = map.buildings.filter((b) => !b.scenery && (b.minH ?? 0) < 2.5);
  const houses = new Grid<{ i: number; has: Inside; rings: Rings }>(40);
  solids.forEach((b, i) => { const r = [ccw(b.rings[0] as P[]), ...b.rings.slice(1).map((h) => ccw(h as P[]).reverse())]; houses.add(boxOf(b.rings[0] as P[]), { i, has: new Inside(r), rings: r }); });
  const inHouse = (p: P) => houses.near(p, 1).some((h) => h.has.has(p));

  // --- Things
  const things: { k: string; p: P; corners: P[] }[] = [];
  for (const d of map.dressing ?? []) if (DRESSING[d.k].solid && !d.y) things.push({ k: d.k, p: d.p as P, corners: dressingCorners(d.k, d.p, d.rot) as P[] });
  for (const f of map.fixtures ?? []) { const [c, s] = [Math.cos(f.rot), Math.sin(f.rot)]; const h = (f.span ?? 0) / 2; for (const o of f.span ? [-h, h] : [0]) { const p: P = [f.p[0] + c * o, f.p[1] + s * o]; things.push({ k: f.kind, p, corners: [p] }); } }
  for (const t of map.trees ?? []) things.push({ k: 'tree', p: t.p as P, corners: [[0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]].map(([x, y]) => [t.p[0] + x, t.p[1] + y]) });
  for (const t of things) {
    if (!inPlay(t.p)) continue;
    if (t.corners.some((q) => onAll.has(q))) add('thing standing on the asphalt', t.p, 1, t.k);
    else if (t.corners.some(onRamp)) add('thing in the way on a ramp', t.p, 1, t.k);
    if (inHouse(t.p)) add('thing inside a building', t.p, 1, t.k);
  }
  for (const d of map.dressing ?? []) if (d.k === 'streetlight' && !d.y && inPlay(d.p as P)) { const [c, s] = [Math.cos(d.rot), Math.sin(d.rot)]; if (!onAll.has([d.p[0] + c * ARMS.streetlight, d.p[1] + s * ARMS.streetlight]) && !atJoint(d.p as P, 4)) add('lamp not over the road', d.p as P, toCurb(d.p as P), `${r1(toCurb(d.p as P))} m from the curb`); }
  for (const b of map.barriers ?? []) if (!b.scenery && b.kind !== 'island') { const l = new Line(b.points as P[]); let n = 0; let at: P | null = null; let road = 0; for (let s = 0.5; s < l.long; s += 0.5) { const p = l.point(s); if (onAll.has(p)) { road += 0.5; at ??= p; } else if (onWalk.has(p) && toCurb(p, 4) < 1.3) { n += 0.5; at ??= p; } } if (at && road > 0.6) add('wall on the asphalt', at, road, `${r1(road)} m, ${b.kind}`); else if (at && n > 1.5) add('wall on the sidewalk', at, n, `${r1(n)} m, ${b.kind}`); }
  for (const b of map.barriers ?? []) if (!b.scenery && b.kind !== 'island') { const l = new Line(b.points as P[]); let done = -99; for (let s = 0.3; s < l.long; s += 0.3) { const p = l.point(s); if (s - done > 8 && inPlay(p) && onRamp(p)) { done = s; add('fence across a crossing', p, 1, b.kind); } } }
  // Buildings over the pavement: none on the asphalt, and room to walk.
  {
    const strips = new Grid<Rings>(40);
    for (const q of pieces(minus(grow(main, 0.9), grow(side, 4)), 40)) strips.add(boxOf(q[0]), q);
    for (const h of new Set([...solids.keys()])) { const b = solids[h]; const p = b.rings[0][0] as P; if (!inPlay(p) || solids.length === 0) continue; const r = [ccw(b.rings[0] as P[])]; const box = boxOf(r[0]); if (!curbs.near([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], Math.max(box[2] - box[0], box[3] - box[1]) / 2 + 1).length) continue; const near = strips.near([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], Math.max(box[2] - box[0], box[3] - box[1]) / 2 + 1).flat(); const hit = both(r, near); const a = area(hit); if (a > 0.6) add('building right at the curb', (hit[0] ?? r[0])[0], a, `${r1(a)} m2 within 0.9 m of the curb`); }
  }

  // --- Parked cars
  const cars = (map.parked ?? []).filter((c) => c.y === undefined && inPlay(c.p as P)).map((c) => { const [l, w] = PARKED_MODELS[c.v].size; const [x, y] = [Math.cos(c.rot), Math.sin(c.rot)]; const at = (u: number, v: number): P => [c.p[0] + x * u - y * v, c.p[1] + y * u + x * v]; return { c, l, w, at, corners: [at(l / 2, w / 2), at(-l / 2, w / 2), at(-l / 2, -w / 2), at(l / 2, -w / 2)] }; });
  const carGrid = new Grid<(typeof cars)[0]>(10);
  for (const c of cars) carGrid.add(boxOf(c.corners), c);
  const barAt = S.bars.map(([i, at, lo, hi]) => [lines[i].point(at, lo), lines[i].point(at, hi)] as [P, P]);
  const barGrid = new Grid<[P, P]>(20);
  for (const b of barAt) barGrid.add(boxOf(b), b);
  const runGrid = new Grid<{ p: P; h: number; n: number; i: number; o: number }>(8);
  S.runs.forEach(([i, o, a, b, n]) => { for (let s = a; s <= b; s += 1.5) { const p = lines[i].point(s, o); runGrid.add([p[0], p[1], p[0], p[1]], { p, h: lines[i].heading(s), n, i, o }); } });
  for (const c of cars) {
    const p = c.c.p as P;
    if (!onAll.has(p)) continue; // in a yard
    const over = c.corners.filter((q) => !onAll.has(q)).length;
    if (over) add('parked car over the curb', p, over, `${over} corners`);
    if ([p, ...c.corners].some((q) => inZebra(q))) add('parked car on a crossing', p, 1, '');
    else if ([p, ...c.corners].some((q) => inZebra(q, 2))) add('parked car right by a crossing', p, 1, 'under 2 m');
    if (barGrid.near(p, 6).some(([a, b]) => c.corners.some((q) => segDist(q, a, b) < 0.4) || segDist(p, a, b) < 2)) add('parked car on a stop line', p, 1, '');
    // Across a way in: a driveway or a ramp right beside it.
    for (const v of [1, -1]) { const q = c.at(0, v * (c.w / 2 + 1.1)); if (onMain.has(p) && onSide.has(q) && !onMain.has(q)) add('parked car blocks a driveway', p, 1, ''); }
    if (ramps.near(p, 5).some(([x, y, , half]) => half > 1 && dist(p, [x, y]) < 1.9 + half * 0.6)) add('parked car in front of a ramp', p, 1, '');
    for (const d of carGrid.near(p, 6)) if (d !== c && d.c.p[0] >= p[0] && dist(p, d.c.p as P) < 5.5 && area(both([ccw(c.corners)], [ccw(d.corners)])) > 0.05) add('parked cars in each other', p, 1, '');
  }

  // --- Crossings: where they lead
  for (const c of zebras) for (const v of [-1, 1]) {
    let o = c.half - 2.5; const at = (u: number): P => [c.c[0] - c.dir[1] * v * u, c.c[1] + c.dir[0] * v * u];
    while (o < c.half + 8 && onAll.has(at(o))) o += 0.1;
    if (!onWalk.has(at(o + 0.8))) add('crossing leads to no sidewalk', at(o), 1, onSide.has(at(o)) ? 'a driveway' : '');
    else if (inHouse(at(o + 1.3))) add('crossing leads into a building', at(o), 1, '');
    if (!ramps.near(at(o), 4).some(([x, y]) => dist([x, y], at(o)) < 2.2)) add('crossing without a ramp', at(o), 1, '');
  }

  // --- Signals and signs against the streets
  const graph = buildRoadGraph(map);
  const groups = junctionGroups(graph);
  const signals = new Signals(graph, map.dressing ?? [], groups);
  graph.edges.forEach((e, i) => {
    if (signals.edgeLamp(i) === undefined || map.roads[e.road].part || !inPlay(graph.nodes[e.to] as P)) return;
    const l = new Line(e.points as P[]);
    const stop = l.point(Math.max(0, l.long - e.stopEnd)) as P;
    const h0 = l.heading(Math.max(0, l.long - e.stopEnd));
    const gaps = barGrid.near(stop, 32).flatMap(([a, b]) => { const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; const [x, y] = [m[0] - stop[0], m[1] - stop[1]]; const across = Math.abs(-x * Math.sin(h0) + y * Math.cos(h0)); return across < e.w * 0.6 && Math.abs(Math.sin(Math.atan2(b[1] - a[1], b[0] - a[0]) - h0)) > 0.8 ? [x * Math.cos(h0) + y * Math.sin(h0)] : []; });
    const gap = gaps.length ? gaps.reduce((x, y) => (Math.abs(y) < Math.abs(x) ? y : x)) : null;
    if (gap === null) { if (e.cls !== 'service') add('light without a stop line', stop, 1, map.roads[e.road].name ?? ''); } else if (gap > 5 && gap < 16) add('cars wait far before the stop line', stop, gap, `${r1(gap)} m before it`); else if (gap < -1 && gap > -16) add('cars wait past the stop line', stop, -gap, `${r1(-gap)} m past it`);
  });
  { const blind = blindApproaches(map); for (const i of blind.edges) { const e = blind.graph.edges[i]; const l = new Line(e.points as P[]); add('approach that sees no light', l.point(Math.max(0, l.long - e.stopEnd)), 1, map.roads[e.road].name ?? ''); } }
  for (const d of map.dressing ?? []) if (d.k === 'signstop' && inPlay(d.p as P) && ![0, 1, 2, 3, 4, 5, 6, 7].some((k) => [2, 4, 6].some((o) => { const q: P = [d.p[0] + Math.cos((k * Math.PI) / 4) * o, d.p[1] + Math.sin((k * Math.PI) / 4) * o]; return onSide.has(q) && !onMain.has(q); })) && !barGrid.near(d.p as P, 14).some(([a, b]) => segDist(d.p as P, a, b) < 11)) add('stop sign without a line', d.p as P, 1, '');

  // --- Lanes: where cars drive against the paint
  const room = parkingRoom(map.roads, map.parked ?? []);
  graph.edges.forEach((e, i) => {
    const r = map.roads[e.road];
    if (r.part || r.z || e.cls === 'service' || e.w < 7 || !e.main) return;
    const l = new Line(e.points as P[]);
    if (l.long < 24) return;
    const given = room.get(e.road); const space: [number, number] | undefined = given ? (e.forward ? given : [given[1], given[0]]) : undefined;
    const way: [number, number] = space ?? [e.w / 2, e.w / 2];
    for (let k = 0; k < (openLanes(e, way).n || e.lanes); k++) {
      const o = lanePlace(e, k, way); let on = 0; let n = 0; let at: P | null = null;
      for (let s = e.trimStart + 8; s < l.long - e.trimEnd - 8; s += 3) { const p = l.point(s, -o); const h = l.heading(s); n++; if (runGrid.near(p, 1).some((q) => dist(q.p, p) < 1.7 && Math.abs(-(q.p[0] - p[0]) * Math.sin(h) + (q.p[1] - p[1]) * Math.cos(h)) < 0.75 && Math.abs(Math.cos(q.h - h)) > 0.95)) { on++; at ??= p; } }
      if (at && inPlay(at) && on * 3 > 15 && on > n * 0.3) add(given ? 'cars drive on a lane line (parked cars push them over)' : 'cars drive on a lane line', at, on * 3, `${on * 3} m, ${r.name ?? r.id}, lane ${k + 1} of ${e.lanes}`);
    }
    if (i === e.twin) return;
    if (!e.oneway && e.forward && e.w >= 7 && !given) { let bare = 0; let at: P | null = null; for (let s = 12; s < l.long - 12; s += 3) { const p = l.point(s); if (!runGrid.near(p, 3).some((q) => dist(q.p, p) < 2.2)) { bare += 3; at ??= p; } } if (at && bare > 25 && inPlay(at)) add('two-way street without a middle line', at, bare, `${bare} m, ${r.name ?? r.id}`); }
  });
  // Big stretches of asphalt with nothing on them.
  {
    const boxes = new Inside(union(S.boxes.map((b) => ccw(unpack(b) as P[]))));
    const b = boxOf(main.flat()); const bare = new Set<string>();
    const paint = (p: P) => runGrid.near(p, 9).some((q) => dist(q.p, p) < 9) || barGrid.near(p, 9).some(([x, y]) => segDist(p, x, y) < 9) || zebraGrid.near(p, 9).some((c) => dist(c.c, p) < 9 + c.half * 0.5) || boxes.has(p);
    for (let x = Math.floor(b[0] / 4); x * 4 < b[2]; x++) for (let y = Math.floor(b[1] / 4); y * 4 < b[3]; y++) { const p: P = [x * 4, y * 4]; if (inPlay(p) && onMain.has(p) && toCurb(p, 8) > 5 && !paint(p) && !atJoint(p, 2)) bare.add(`${x},${y}`); }
    while (bare.size) { const start = [...bare][0]; const q = [start]; bare.delete(start); const got: P[] = []; while (q.length) { const [x, y] = q.pop()!.split(',').map(Number); got.push([x * 4, y * 4]); for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = `${x + u},${y + v}`; if (bare.delete(k)) q.push(k); } } if (got.length > 7) add('big bare asphalt', [got.reduce((s, p) => s + p[0], 0) / got.length, got.reduce((s, p) => s + p[1], 0) / got.length], got.length * 16, `${got.length * 16} m2 with no paint near`); }
  }
  // Inside corners of bends: hardly rounded.
  for (const q of main) { const l = new Line([...q, q[0]] as P[]); const n = Math.floor(l.long * 2); if (n < 40) continue; const h = Array.from({ length: n }, (_, k) => { const [a, b] = [l.point((k / n) * l.long), l.point(((k + 1) / n) * l.long)]; return Math.atan2(b[1] - a[1], b[0] - a[0]); }); for (let k = 0; k < n; k++) { const t = deg(turnOf(h[k], h[(k + 5) % n])); if (t < -62) { const p = l.point((((k + 3) % n) / n) * l.long); const m = h[k] + turnOf(h[k], h[(k + 5) % n]) / 2 - Math.PI / 2; const [c, u] = [Math.cos(m), Math.sin(m)]; const nose = [-3, 3].some((v) => onAll.has([p[0] + c * 4 - u * v, p[1] + u * 4 + c * v])); if (!nose && !atJoint(p, 3) && !onSide.has([p[0] - c, p[1] - u])) add('sharp inside corner', p, -t, `${Math.round(-t)} degrees in 2.5 m`); k += 14; } } }
  // Thin strips between two bits of asphalt.
  {
    const holes = all.filter((q) => area([q]) < -6).map((q) => [...q].reverse());
    for (const q of group(minus(holes, grow(grow(holes, -0.55), 0.58)))) { const a = area(q); if (a > 2.5) add('island thinner than 1.1 m', q[0][0], a, `${r1(a)} m2 of it`); }
  }

  // --- Heights
  for (const r of map.roads) {
    if (r.cls === 'path' || r.scenery || !inPlay(r.points[0] as P)) continue;
    const l = new Line(r.points as P[]);
    if (l.long < 9 || l.p.length < 2) continue;
    const z = (s: number) => { if (!r.z) return 0; let k = 1; while (k < l.at.length - 1 && l.at[k] < s) k++; const t = (s - l.at[k - 1]) / (l.at[k] - l.at[k - 1] || 1); return r.z[k - 1] + (r.z[k] - r.z[k - 1]) * Math.max(0, Math.min(1, t)); };
    const top = (s: number) => { const p = l.point(s); return hillAt(p[0], p[1]) + z(s); };
    let steep = 0; let at: P = l.point(0); let kink = 0; let kat: P = at;
    for (let s = 0; s + 8 <= l.long; s += 4) { const g = Math.abs(top(s + 8) - top(s)) / 8; if (g > steep) { steep = g; at = l.point(s + 4); } if (s + 16 <= l.long) { const d = Math.abs(top(s + 16) - 2 * top(s + 8) + top(s)) / 8; if (d > kink) { kink = d; kat = l.point(s + 8); } } }
    if (steep > 0.13) add('steep road', at, steep * 100, `${Math.round(steep * 100)}%, ${r.name ?? r.cls}`);
    if (kink > 0.11) add('sudden change of slope', kat, kink * 100, `${Math.round(kink * 100)}%, ${r.name ?? r.cls}`);
    // The ramp itself, without the hill under it, and land coming through its first meters.
    if (r.z && !r.part) {
      let g = 0; let where = l.point(0); let through = 0; let hole = l.point(0);
      for (let s = 0; s + 6 <= l.long; s += 2) { const d = Math.abs(z(s + 6) - z(s)) / 6; if (d > g) { g = d; where = l.point(s + 3); } }
      for (let s = 1; s < l.long - 1; s += 1) { const h = z(s); if (h > 0.02 && h < 0.16) for (const o of [-r.w / 2 + 0.7, 0, r.w / 2 - 0.7]) if (!onAll.has(l.point(s, o))) { through++; hole = l.point(s, o); } }
      if (g > 0.1) add('steep ramp', where, g * 100, `${Math.round(g * 100)}%, ${r.name ?? r.cls}`);
      if (through > 1) add('curb across a ramp', hole, through, r.name ?? r.cls);
    }
    // A deck too low over a street under it.
    if (r.z && !r.part) { let low = 9; let where: P | null = null; for (let s = 2; s < l.long - 2; s += 2) { const h = z(s); if (h < 1.2 || h > 4.4) continue; for (const o of [-r.w / 2 + 0.5, 0, r.w / 2 - 0.5]) { const p = l.point(s, o); if (onAll.has(p) && h < low) { low = h; where = p; } } } if (where && low < 3.9) add('deck low over a street', where, 4.4 - low, `${r1(low)} m up`); }
  }

  // --- Drive it: cars all over, watched for a while
  {
    const nodes = graph.nodes.map((p, i) => ({ p: p as P, i })).filter(({ p, i }) => inPlay(p) && graph.out[i].some((k) => graph.edges[k].main && graph.edges[k].cls !== 'service'));
    const spots: P[] = [];
    for (const { p } of nodes) if (spots.every((q) => dist(p, q) > 260)) spots.push(p);
    const off = new Map<string, { p: P; n: number; worst: number }>();
    const still = new Map<string, { p: P; t: number }>();
    // The painted triangles' stripes and what stands there, by their middle, in squares with their neighbors.
    const stripes = new Map<string, P[]>();
    const onNose = [...(map.dressing ?? []).filter((d) => d.k === 'separator' || d.k === 'signnose').map((d) => d.p as P), ...(map.streets?.hatch ?? []).map((h): P => { const q = unpack(h.slice(0, 8)); return [(q[0][0] + q[2][0]) / 2, (q[0][1] + q[2][1]) / 2]; })];
    for (const m of onNose) { for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) { const k = `${Math.floor(m[0] / 8) + i},${Math.floor(m[1] / 8) + j}`; stripes.set(k, [...(stripes.get(k) ?? []), m]); } }
    const onGore = new Map<string, { p: P; ids: Set<string> }>();
    for (const spot of spots.slice(0, opts.spots ?? 999)) {
      const lights = new Signals(graph, map.dressing ?? [], groups);
      const sim = new TrafficSim(graph, { count: 40, seed: `${spot[0]}`, models: PARKED_MODELS.map((m) => ({ size: [m.size[0], m.size[1]], weight: m.weight })), paints: [1], room, signals: lights });
      const since = new Map<number, number>();
      const dt = 1 / 15;
      for (let t = 0; t < (opts.seconds ?? 200); t += dt) {
        lights.advance(dt); sim.step(dt, spot);
        for (const a of sim.agents) {
          const lamp = lights.edgeLamp(a.edge);
          if (a.v > 0.3 || (lamp && lamp !== 'green')) since.set(a.id, 0);
          else { const w = (since.get(a.id) ?? 0) + dt; since.set(a.id, w); if (w > 100) { const k = `${Math.round(a.x / 30)},${Math.round(a.y / 30)}`; const c = still.get(k); if (!c || c.t < w) still.set(k, { p: [a.x, a.y], t: w }); } }
          if (a.z > 0.3 || a.z < -0.3 || map.roads[graph.edges[a.edge].road].part) continue;
          for (const q of stripes.get(`${Math.floor(a.x / 8)},${Math.floor(a.y / 8)}`) ?? []) if (dist(q, [a.x, a.y]) < 0.7) { const k = `${Math.round(a.x / 25)},${Math.round(a.y / 25)}`; const e = onGore.get(k); if (e) e.ids.add(`${spot[0]}|${a.id}`); else onGore.set(k, { p: [a.x, a.y], ids: new Set([`${spot[0]}|${a.id}`]) }); break; }
          const [c, s] = [Math.cos(a.heading), Math.sin(a.heading)];
          for (const [u, v] of [[a.len / 2 - 0.5, a.width / 2 - 0.1], [a.len / 2 - 0.5, 0.1 - a.width / 2], [0.5 - a.len / 2, a.width / 2 - 0.1], [0.5 - a.len / 2, 0.1 - a.width / 2]]) {
            const p: P = [a.x + c * u - s * v, a.y + s * u + c * v];
            if (onAll.has(p) || atJoint(p, 3)) continue;
            const d = toCurb(p, 6); if (d < 0.15) continue;
            const k = `${Math.round(p[0] / 10)},${Math.round(p[1] / 10)}`; const o = off.get(k);
            if (!o) off.set(k, { p, n: 1, worst: d }); else { o.n++; if (d > o.worst) { o.worst = d; o.p = p; } }
          }
        }
      }
    }
    for (const o of onGore.values()) add('traffic drives over a painted triangle', o.p, o.ids.size, `${o.ids.size} cars`);
    for (const o of off.values()) add('traffic drives over the curb', o.p, o.worst, `${r1(o.worst)} m past it`);
    for (const c of still.values()) add('traffic stuck', c.p, c.t, `${Math.round(c.t)} s without moving`);
  }
  return found.filter((f) => inPlay(f.at)).sort((a, b) => a.check.localeCompare(b.check) || b.size - a.size);
}

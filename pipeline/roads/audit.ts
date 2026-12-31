/**
 * Looks the finished streets over for whatever is off: markings cut short, asphalt with spikes, merges that jump, lanes that
 * overlap. It knows nothing of any one city, only the map file, so every new map gets the same search.
 *
 *   npm run roads:audit [-- map.json out.json]
 */
import type { MapData, Point } from '../../src/map/types';
import { dist, headingOf, Line, turnOf, type P } from '../../src/geometry/line';
import { deckEdges, dedupeWithZ, halfOf, zebraStripes } from '../../src/geometry/road';
import { unpack } from '../../src/map/streets';
import { area, both, grow, Inside, minus, union, type Rings } from './surface';
import { group } from './lay';

export interface Finding { check: string; at: Point; /** How bad, in the check's own unit (bigger is worse). */ size: number; note: string }
/** How far a zebra stays from the curb (geometry/road.ts). */
const ZEBRA = { margin: 0.5 };
const EDGE = 0.32;
export const r1 = (n: number) => Math.round(n * 10) / 10;
const long = (l: P[]) => l.reduce((s, p, i) => (i ? s + dist(p, l[i - 1]) : 0), 0);
export const deg = (r: number) => (r * 180) / Math.PI;
type Box = [number, number, number, number];
export const boxOf = (r: P[]): Box => { const b: Box = [Infinity, Infinity, -Infinity, -Infinity]; for (const [x, y] of r) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); } return b; };
export const segDist = (p: P, a: P, b: P) => { const l = dist(a, b) ** 2 || 1; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l)); return dist(p, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); };

/** Things by squares, to ask what's near. */
export class Grid<T> {
  private readonly by = new Map<string, Set<T>>();
  private readonly cell: number;
  constructor(cell = 20) { this.cell = cell; }
  add(b: Box, t: T) { for (let i = Math.floor(b[0] / this.cell); i <= Math.floor(b[2] / this.cell); i++) for (let j = Math.floor(b[1] / this.cell); j <= Math.floor(b[3] / this.cell); j++) { const k = `${i},${j}`; const s = this.by.get(k); if (s) s.add(t); else this.by.set(k, new Set([t])); } }
  near(p: P, r: number): T[] { const out = new Set<T>(); for (let i = Math.floor((p[0] - r) / this.cell); i <= Math.floor((p[0] + r) / this.cell); i++) for (let j = Math.floor((p[1] - r) / this.cell); j <= Math.floor((p[1] + r) / this.cell); j++) for (const t of this.by.get(`${i},${j}`) ?? []) out.add(t); return [...out]; }
}

export function auditRoads(map: MapData): Finding[] {
  const S = map.streets;
  if (!S) return [];
  const found: Finding[] = [];
  const add = (check: string, at: P, size: number, note: string) => found.push({ check, at: [r1(at[0]), r1(at[1])], size: r1(size), note });
  const rings = (l: number[][][]) => l.flatMap((q) => q.map(unpack)) as Rings;
  // Stored in squares: put together again without the seams.
  const whole = (r: Rings): Rings => grow(grow(r, 0.03), -0.03).filter((q) => Math.abs(area([q])) > 0.4);
  const main = whole(union(rings(S.main)));
  const all = whole(union(main, rings(S.side)));
  const walk = grow(grow(union([...rings(S.walk), ...rings(S.slopes ?? [])]), 0.08), -0.08).filter((q) => Math.abs(area([q])) > 0.4);
  const inPlay = map.playable ? ((e) => (p: P) => e.has(p))(new Inside([map.playable])) : () => true;
  const onMain = new Inside(main);
  const onAll = new Inside(all);
  const onWalk = new Inside(walk);
  const lines = S.lines.map((l) => new Line(unpack(l.p) as P[]));
  const up = (i: number, s: number) => { const z = S.lines[i].z; if (!z) return false; for (let k = 0; k + 3 < z.length; k += 2) if (s >= z[k] - 2 && s <= z[k + 2] + 2 && Math.max(Math.abs(z[k + 1]), Math.abs(z[k + 3])) > 0.1) return true; return false; };
  /** The asphalt's edge near a spot. */
  const curbs = new Grid<[P, P]>(12);
  for (const q of all) q.forEach((a, i) => { const b = q[(i + 1) % q.length]; curbs.add(boxOf([a, b]), [a, b]); });
  const toCurb = (p: P, reach = 12) => curbs.near(p, reach).reduce((d, [a, b]) => Math.min(d, segDist(p, a, b)), Infinity);
  const elsewhere = map.roads.filter((r) => r.part || r.scenery).filter((r) => r.cls !== 'path');
  const other = new Grid<[P, P, number]>(30);
  for (const r of elsewhere) for (let i = 1; i < r.points.length; i++) other.add(boxOf([r.points[i - 1], r.points[i]]), [r.points[i - 1], r.points[i], r.w]);
  /** Where a road that's built elsewhere (or the edge of the map) takes over: a joint, not a street of ours. */
  const atJoint = (p: P, r = 14) => other.near(p, r + 12).some(([a, b, w]) => segDist(p, a, b) < w / 2 + r);

  // --- Crossings
  type Z = (typeof map.crossings)[0];
  const zebras = map.crossings.filter((c) => Math.abs(c.z) < 0.1 && inPlay(c.c));
  const across = (c: Z, o: number, along = 0): P => [c.c[0] - c.dir[1] * o + c.dir[0] * along, c.c[1] + c.dir[0] * o + c.dir[1] * along];
  const zebraGrid = new Grid<Z>(20);
  for (const c of zebras) zebraGrid.add(boxOf([across(c, c.half), across(c, -c.half)]), c);
  const inZebra = (p: P, room = 0) => zebraGrid.near(p, 14).some((c) => { const [dx, dy] = [p[0] - c.c[0], p[1] - c.c[1]]; return Math.abs(dx * c.dir[0] + dy * c.dir[1]) < c.w / 2 + room && Math.abs(-dx * c.dir[1] + dy * c.dir[0]) < c.half - ZEBRA.margin + room; });
  const pierNear = (p: P, r: number) => (map.pillars ?? []).some((q) => q.size > 0.9 && dist(q.p, p) < r);
  for (const c of zebras) {
    const H = c.half - ZEBRA.margin;
    // Whole stripes, about as wide as everywhere.
    const { stretch } = zebraStripes(c.half, ZEBRA.margin);
    if (Math.abs(stretch - 1) > 0.12) add('stripes of an odd width', c.c, 100 * Math.abs(stretch - 1), `${Math.round(stretch * 100)}% of the usual`);
    const blank = [-1, 1].map((side) => { let o = c.half - 2.5; while (o < c.half + 8 && onAll.has(across(c, side * o))) o += 0.1; return o - H; });
    if (Math.abs(blank[0] - blank[1]) > 0.45 && !pierNear(c.c, c.half + 3)) add('stripes not centered', c.c, Math.abs(blank[0] - blank[1]), `${r1(blank[0])} m and ${r1(blank[1])} m to the curbs`);
    if (Math.max(...blank) > 1.9 && !pierNear(c.c, c.half + 3)) add('stripes stop short of the curb', across(c, (blank[0] > blank[1] ? -1 : 1) * c.half), Math.max(...blank), `${r1(Math.max(...blank))} m of bare asphalt`);
    for (const side of [-1, 1]) if (!onAll.has(across(c, side * (H - 0.05)))) add('stripes over the curb', across(c, side * H), c.half, 'past the edge of the asphalt');
    // Square to the curb?
    const slant = [-1, 1].map((side) => { const l = [-c.w / 2, c.w / 2].map((a) => { let o = c.half - 2.5; while (o < c.half + 8 && onAll.has(across(c, side * o, a))) o += 0.1; return o; }); return Math.abs(l[0] - l[1]); });
    if (Math.max(...slant) > 1.4) add('crossing runs into a round corner', across(c, (slant[0] > slant[1] ? -1 : 1) * c.half), Math.max(...slant), `the curb is ${r1(Math.max(...slant))} m off from one side of it to the other`);
    let gapped = 0;
    for (let o = -H; o <= H; o += 0.25) if (!onAll.has(across(c, o))) gapped += 0.25;
    if (gapped > 0.4) add('crossing over an island', c.c, gapped, `${r1(gapped)} m of it isn't asphalt`);
    for (const d of zebraGrid.near(c.c, 30)) if (d !== c && (d.c[0] > c.c[0] || (d.c[0] === c.c[0] && d.c[1] > c.c[1]))) {
      const q = (e: Z): Rings => { const h = e.half - ZEBRA.margin; const r = [across(e, -h, -e.w / 2), across(e, -h, e.w / 2), across(e, h, e.w / 2), across(e, h, -e.w / 2)]; return [area([r]) > 0 ? r : r.reverse()]; };
      const a = area(both(q(c), q(d)));
      if (a > 0.3) add('crossings overlap', [(c.c[0] + d.c[0]) / 2, (c.c[1] + d.c[1]) / 2], a, `${r1(a)} m2`);
      else if (dist(c.c, d.c) < 16 && Math.abs(c.dir[0] * d.dir[0] + c.dir[1] * d.dir[1]) > 0.9 && Math.abs((d.c[0] - c.c[0]) * -c.dir[1] + (d.c[1] - c.c[1]) * c.dir[0]) < 4) add('two crossings right behind each other', c.c, 16 - dist(c.c, d.c), `${r1(dist(c.c, d.c))} m apart`);
    }
  }

  // --- Lines along the streets
  interface Seg { i: number; o: number; a: number; b: number; n: number; y: number; mid: P }
  const runs: Seg[] = S.runs.map(([i, o, a, b, n, y]) => ({ i, o, a, b, n, y, mid: lines[i].point((a + b) / 2, o) }));
  const lineGrid = new Grid<{ r: Seg; p: P; h: number }>(8);
  for (const r of runs) {
    const l = r.b - r.a;
    // One line can be a solid part and a dashed one: what's left of it alone counts.
    const joined = runs.some((q) => q !== r && q.i === r.i && Math.abs(q.o - r.o) < 0.3 && (Math.abs(q.a - r.b) < 0.3 || Math.abs(q.b - r.a) < 0.3));
    if (l < 6 && !joined) add('scrap of a lane line', r.mid, 6 - l, `only ${r1(l)} m long`);
    if (r.n > 0) { const dash = (l / r.n) * 0.35; if (dash < 2.2 || dash > 4.4) add('dashes of an odd length', r.mid, Math.abs(dash - 3.15), `${r1(dash)} m, the others are 3.2 m`); }
    for (let s = r.a; s <= r.b; s += 2) {
      if (up(r.i, s)) continue;
      const p = lines[r.i].point(s, r.o);
      lineGrid.add([p[0], p[1], p[0], p[1]], { r, p, h: lines[r.i].heading(s) });
    }
    let off = 0; let over = 0; let where: P | null = null; let on: P | null = null; let near = 0; let by: P | null = null;
    for (let s = r.a + 0.3; s < r.b - 0.2; s += 0.5) {
      if (up(r.i, s)) continue;
      const p = lines[r.i].point(s, r.o);
      if (!onAll.has(p) && !atJoint(p, 1)) { off += 0.5; where ??= p; }
      else if (toCurb(p, 3) < 0.9) { near += 0.5; by ??= p; }
      if (inZebra(p)) { over += 0.5; on ??= p; }
    }
    if (off > 0.6 && where) add('lane line off the asphalt', where, off, `${r1(off)} m of it`);
    if (near > 3 && by) add('lane line runs into the curb', by, near, `${r1(near)} m closer than 0.9 m`);
    if (over > 0.6 && on) add('lane line over a crossing', on, over, `${r1(over)} m`);
  }
  // Two streets' lines on the same asphalt.
  {
    const hits = new Map<string, { p: P; n: number; skew: number }>();
    for (const r of runs) for (let s = r.a + 1; s < r.b; s += 2) {
      if (up(r.i, s)) continue;
      const p = lines[r.i].point(s, r.o);
      const h = lines[r.i].heading(s);
      for (const e of lineGrid.near(p, 2.5)) if (e.r.i > r.i || (e.r.i === r.i && e.r !== r && Math.abs(e.r.o - r.o) > 0.3 && e.r.o > r.o)) {
        const d = dist(p, e.p);
        const side = Math.abs(-(e.p[0] - p[0]) * Math.sin(h) + (e.p[1] - p[1]) * Math.cos(h));
        if (d > 2.3 || side > 1.9) continue;
        const k = `${r.i}|${e.r.i}`;
        const t = Math.abs(turnOf(h, e.h));
        const c = hits.get(k) ?? { p, n: 0, skew: 0 };
        c.n++; c.skew = Math.max(c.skew, Math.min(t, Math.PI - t));
        hits.set(k, c);
      }
    }
    for (const [k, v] of hits) if (v.n > 1) add(k.split('|')[0] === k.split('|')[1] ? 'lane lines too close together' : 'two streets paint lines over each other', v.p, v.n * 2, `${v.n * 2} m, up to ${Math.round(deg(v.skew))} degrees apart`);
  }
  // A kink or a jump in a street's own line, where lanes start or end.
  lines.forEach((l, i) => {
    for (let k = 1; k + 1 < l.p.length; k++) {
      if (up(i, l.at[k])) continue;
      const t = Math.abs(deg(turnOf(Math.atan2(l.p[k][1] - l.p[k - 1][1], l.p[k][0] - l.p[k - 1][0]), Math.atan2(l.p[k + 1][1] - l.p[k][1], l.p[k + 1][0] - l.p[k][0]))));
      if (t > 9 && runs.some((r) => r.i === i && r.a < l.at[k] - 1 && r.b > l.at[k] + 1)) add('kink in a street', l.p[k], t, `${Math.round(t)} degrees at once`);
    }
    const mine = runs.filter((r) => r.i === i).sort((p, q) => p.a - q.a);
    for (const r of mine) for (const q of mine) if (q !== r && Math.abs(q.a - r.b) < 1.5 && Math.abs(q.o - r.o) > 0.35 && Math.abs(q.o - r.o) < 1.8 && !mine.some((m) => Math.abs(m.o - r.o) < 0.2 && Math.abs(m.a - r.b) < 1.5)) add('lane line jumps sideways', l.point(r.b, r.o), Math.abs(q.o - r.o), `${r1(Math.abs(q.o - r.o))} m`);
  });

  // --- Lines to wait at
  for (const [i, at, lo, hi] of S.bars) {
    const [a, b] = [lines[i].point(at, lo), lines[i].point(at, hi)];
    const mid: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (up(i, at)) continue;
    for (const p of [a, b]) if (!onAll.has(p)) add('stop line off the asphalt', p, 1, '');
    if (hi - lo < 2.4) add('stop line too short', mid, 2.4 - hi + lo, `${r1(hi - lo)} m`);
    let short = Infinity; for (const p of [a, b]) short = Math.min(short, toCurb(p, 8));
    if (short > 1.6) add('stop line stops short of the curb', mid, short, `${r1(short)} m`);
    if (inZebra(mid, 0.1)) add('stop line on a crossing', mid, 1, '');
    for (const [j, s, l, h] of S.bars) if (j > i) { const m = lines[j].point(s, (l + h) / 2); if (dist(m, mid) < 2.5) add('two stop lines on top of each other', mid, 2.5 - dist(m, mid), ''); }
  }

  // --- Arrows
  for (const [i, at, o] of S.arrows) {
    const [tail, tip] = [lines[i].point(at - 5, o), lines[i].point(at + 0.4, o)];
    if ([tail, tip].some((p) => !onAll.has(p))) add('arrow off the asphalt', tip, 1, '');
    if (inZebra(tip, 0.2) || inZebra(tail, 0.2)) add('arrow on a crossing', tip, 1, '');
    const on = lineGrid.near(tip, 1).find((e) => dist(e.p, tip) < 0.9 || dist(e.p, tail) < 0.9);
    if (on) add('arrow on a lane line', tip, 1, '');
  }

  // --- Edge lines
  const edges = S.edge.map((l) => unpack(l) as P[]);
  for (const l of edges) {
    const n = long(l);
    const mid = l[l.length >> 1];
    if (n < 4 && dist(l[0], l[l.length - 1]) > 0.1) add('scrap of an edge line', mid, 4 - n, `only ${r1(n)} m long`);
    for (const p of l) if (inZebra(p, -0.3)) { add('edge line over a crossing', p, 1, ''); break; }
  }
  // --- Nothing stands in a lane: from a painted lane line to the next curb, island, wall or block there's a whole lane.
  {
    const things = new Grid<{ a: P; b: P; what: string }>(10);
    const put = (a: P, b: P, what: string) => things.add(boxOf([a, b]), { a, b, what });
    for (const q of all) q.forEach((a, i) => put(a, q[(i + 1) % q.length], 'curb'));
    for (const n of S.noses ?? []) { const p = unpack(n.p) as P[]; for (let i = 8; i < p.length; i += 8) { put(p[i - 8], p[i], 'island'); put(p[i - 1], p[i + 7], 'island'); } }
    for (const r of map.roads) if (r.z && !r.part && r.cls !== 'path' && Math.max(...r.z) > 0.4) {
      const { pts, zs } = dedupeWithZ(r.points, r.z);
      if (pts.length < 2) continue;
      const { left, right } = deckEdges(pts, halfOf(r));
      if (left.length !== pts.length) continue;
      // Low enough to hit; higher up a car drives under it.
      for (const e of [left, right]) for (let i = 1; i < e.length; i++) { const z = (zs[i - 1] + zs[i]) / 2; if (z > 0.4 && z < 3.6) put(e[i - 1] as P, e[i] as P, 'wall'); }
    }
    for (const d of map.dressing ?? []) if (d.k === 'separator') { const [c, n] = [Math.cos(d.rot), Math.sin(d.rot)]; const at = (u: number, v: number): P => [d.p[0] + c * u - n * v, d.p[1] + n * u + c * v]; put(at(-0.7, -0.3), at(0.7, -0.3), 'block'); put(at(-0.7, 0.3), at(0.7, 0.3), 'block'); }
    const room = (p: P, w: P, most: number) => {
      let best = { d: most, what: '' };
      for (const { a, b, what } of things.near(p, most)) {
        const [ex, ey] = [b[0] - a[0], b[1] - a[1]];
        const den = w[0] * ey - w[1] * ex;
        if (Math.abs(den) < 1e-9) continue;
        const [u, v] = [((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / den, ((a[0] - p[0]) * w[1] - (a[1] - p[1]) * w[0]) / den];
        if (u >= 0 && v >= 0 && v <= 1 && u < best.d) best = { d: u, what };
      }
      return best;
    };
    const told: P[] = [];
    const tell = (p: P, d: number, whole: number, what: string) => { if (!inPlay(p) || atJoint(p) || told.some((q) => dist(p, q) < 25)) return; told.push(p); add('something inside a lane', p, whole - d, `${what}: ${r1(d)} m left of ${r1(whole)}`); };
    for (const [i, o, a, b, n, y] of S.runs) if (n && !y) for (let s = a + 1; s < b; s += 2) if (!up(i, s)) {
      const h = lines[i].heading(s);
      for (const k of [1, -1]) { const q = room(lines[i].point(s, o), [-Math.sin(h) * k, Math.cos(h) * k], 5); if (q.what && q.d < 3.5) tell(lines[i].point(s, o), q.d, 4.2, q.what); }
    }
    // One lane only: from side to side.
    for (const r of map.roads) if (r.oneway && r.cls === 'major' && (r.lanes ?? 1) === 1 && !r.part && !r.scenery && !r.bridge) {
      const l = new Line(r.points as P[]);
      for (let s = 16; s < l.long - 16; s += 2) {
        const p = l.point(s);
        if (r.z && Math.max(...r.z) > 0.1) break;
        const h = l.heading(s);
        const [x, z] = [1, -1].map((k) => room(p, [-Math.sin(h) * k, Math.cos(h) * k], 5));
        if (x.what && z.what && x.d + z.d < 4) tell(p, x.d + z.d, 4.5, x.d < z.d ? x.what : z.what);
      }
    }
  }
  // --- Lines that look drawn wrong: corners in a curve, holes, jumps to the side, two widths, over an island.
  {
    const bent = (name: string, l: P[], most: number) => { for (let i = 1; i < l.length - 1; i++) if (Math.min(dist(l[i], l[i - 1]), dist(l[i], l[i + 1])) > 2.2) { const t = Math.abs(turnOf(headingOf(l[i - 1], l[i]), headingOf(l[i], l[i + 1]))); if (t > most && t < 1.2 && inPlay(l[i])) add(name, l[i], (t * 180) / Math.PI, `${Math.round((t * 180) / Math.PI)} degrees at once`); } };
    for (const l of edges) bent('corner in an edge line', l, 0.1);
    for (const l of S.curb) bent('corner in the curb', unpack(l) as P[], 0.12);
    const isles = (S.noses ?? []).map((n) => { const p = unpack(n.p) as P[]; const k = p.length / 8; return [...Array.from({ length: k }, (_, i) => p[i * 8]), ...Array.from({ length: k }, (_, i) => p[(k - 1 - i) * 8 + 7])]; });
    const onIsle = new Inside(isles.map((q) => (area([q]) > 0 ? q : q.reverse())));
    const ends: { p: P; h: number; of: number; w: number }[] = [];
    const lines2 = [...edges.map((p) => ({ p, w: 0.15 })), ...(S.paint ?? []).filter((g) => !g.n).map((g) => ({ p: unpack(g.p) as P[], w: g.w })), ...S.runs.filter((r) => !r[4] && !r[5]).map(([i, o, a, b]) => ({ p: lines[i].stations(a, b, 2).map((e) => lines[i].point(e, o)), w: 0.15 }))];
    lines2.forEach(({ p, w }, of) => {
      const l = new Line(p);
      let on = 0;
      for (let e = 0; e < l.long; e += 0.5) if (onIsle.has(l.point(e))) on++;
      if (on > 1) add('line over an island', l.point(l.long / 2), on / 2, `${on / 2} m of it`);
      if (l.long < 0.5 || dist(p[0], p[p.length - 1]) < 0.05) return;
      ends.push({ p: p[0], h: headingOf(p[1], p[0]), of, w }, { p: p[p.length - 1], h: headingOf(p[p.length - 2], p[p.length - 1]), of, w });
    });
    const bars: P[][] = S.bars.map(([i, at, lo, hi]) => [lines[i].point(at, lo), lines[i].point(at, hi)]);
    for (const q of bars) for (const t of [0.05, 0.5, 0.95]) if (onIsle.has([q[0][0] + (q[1][0] - q[0][0]) * t, q[0][1] + (q[1][1] - q[0][1]) * t])) { add('stop line on an island', q[0], 1, ''); break; }
    const near = new Grid<(typeof ends)[0]>(8);
    for (const e of ends) near.add([e.p[0], e.p[1], e.p[0], e.p[1]], e);
    for (const e of ends) for (const f of near.near(e.p, 4)) {
      if (f.of <= e.of || Math.abs(Math.cos(e.h - f.h) + 1) > 0.06 || !inPlay(e.p)) continue;
      const [dx, dy] = [f.p[0] - e.p[0], f.p[1] - e.p[1]];
      const [on, off] = [dx * Math.cos(e.h) + dy * Math.sin(e.h), Math.abs(-dx * Math.sin(e.h) + dy * Math.cos(e.h))];
      // Beside a stop line it stops on purpose.
      if (on < -3 || on > 3.5 || off > 1.3 || bars.some((q) => segDist(e.p, q[0], q[1]) < 2 || segDist(f.p, q[0], q[1]) < 2)) continue;
      if (off > 0.12) add('line jumps to the side', e.p, off, `${r1(off * 100)} cm`);
      else if (on > 0.3) add('hole in a side line', e.p, on, `${r1(on)} m`);
      else if (Math.abs(e.w - f.w) > 0.02) add('line changes width', e.p, 1, '');
    }
  }
  // --- Two lines side by side where there should be one, and the painted triangles where ramps leave and join.
  {
    type Spot = { p: P; h: number; of: number; z: number };
    const grid = new Grid<Spot>(6);
    const all: Spot[][] = [];
    const put = (p: P[], z: (i: number) => number) => { const of = all.length; const l = p.slice(0, -1).map((q, i): Spot => ({ p: q, h: headingOf(q, p[i + 1]), of, z: z(i) })); all.push(l); for (const e of l) grid.add([e.p[0], e.p[1], e.p[0], e.p[1]], e); };
    const even = (l: Line, a: number, b: number, o = 0): P[] => { const n = Math.max(1, Math.round((b - a) / 1.5)); return Array.from({ length: n + 1 }, (_, i) => l.point(a + ((b - a) * i) / n, o)); };
    const zOf = (i: number, at: number) => { const z = S.lines[i].z; if (!z) return 0; let k = 0; while (k < z.length - 4 && z[k + 2] < at) k += 2; const t = Math.max(0, Math.min(1, (at - z[k]) / (z[k + 2] - z[k] || 1))); return z[k + 1] + (z[k + 3] - z[k + 1]) * t; };
    for (const [i, o, a, b] of S.runs) { const p = even(lines[i], a, b, o); put(p, (k) => zOf(i, a + ((b - a) * k) / (p.length - 1))); }
    for (const e of S.edge) { const l = new Line(unpack(e) as P[]); put(even(l, 0, l.long), () => 0); }
    const own = all.length;
    // The two sides of a triangle come together on purpose.
    for (const g of S.paint ?? []) { const l = new Line(unpack(g.p) as P[]); put(even(l, 0, l.long), () => 0); }
    for (const l of all) {
      let [run, at]: [number, P] = [0, l[0]?.p ?? [0, 0]];
      const end = () => { if (run >= 4 && inPlay(at)) add('two lines side by side', at, run * 1.5, `for ${Math.round(run * 1.5)} m`); run = 0; };
      for (const e of l) {
        const twin = grid.near(e.p, 0.9).some((q) => { if (q.of >= e.of || (q.of >= own && e.of >= own) || Math.abs(q.z - e.z) > 0.3) return false; const [dx, dy] = [q.p[0] - e.p[0], q.p[1] - e.p[1]]; const off = Math.abs(-dx * Math.sin(e.h) + dy * Math.cos(e.h)); return Math.abs(Math.sin(q.h - e.h)) < 0.12 && Math.hypot(dx, dy) < 1.2 && off < 0.8; });
        if (twin) { if (!run) at = e.p; run++; } else end();
      }
      end();
    }
    for (const h of S.hatch ?? []) { const q = unpack(h.slice(0, 8)) as P[]; const bad = q.filter((p) => !onAll.has(p)).length; if (bad > 1) add('gore stripe off the asphalt', q[0], bad, `${bad} corners`); if (q.some((p) => inZebra(p))) add('gore stripe on a crossing', q[0], 1, ''); }
  }

  // Drawn with a width, a tiny zigzag sticks out as a spike.
  for (const [name, list] of [['curb', S.curb.map((l) => unpack(l) as P[])], ['edge line', edges]] as const) for (const l of list) for (let i = 1; i < l.length - 1; i++) {
    const least = Math.min(dist(l[i - 1], l[i]), dist(l[i], l[i + 1]));
    const t = Math.abs(deg(turnOf(headingOf(l[i - 1], l[i]), headingOf(l[i], l[i + 1]))));
    if (least < 0.3 && t > 50) { add(`zigzag in the ${name}`, l[i], t, `${Math.round(t)} degrees within ${Math.round(least * 100)} cm`); i += 3; }
  }
  const tips = edges.flatMap((l) => (dist(l[0], l[l.length - 1]) < 0.1 ? [] : [l[0], l[l.length - 1]]));
  for (const p of tips) for (const [i, at, lo, hi] of S.bars) { const [a, b] = [lines[i].point(at, lo), lines[i].point(at, hi)]; if (segDist(p, a, b) < 0.6 && toCurb(p, 3) < EDGE + 0.3) { add('edge line makes a box with the stop line', p, 1, ''); break; } }

  // --- The asphalt's outline
  const smallest = 14;
  all.forEach((q) => {
    if (q.length < 3) return;
    const a = area([q]);
    if (a > 0 && a < 25) add('scrap of asphalt', q[0], 25 - a, `${r1(a)} m2`);
    if (a < 0 && -a < smallest) add('tiny island', q[0], smallest + a, `${r1(-a)} m2`);
  });
  /** Without the tiny steps that putting it together leaves, so a corner is one corner. */
  const plain = (q: P[]): P[] => { const out: P[] = []; for (const p of q) if (!out.length || dist(p, out[out.length - 1]) > 0.2) out.push(p); while (out.length > 3 && dist(out[0], out[out.length - 1]) <= 0.2) out.pop(); return out; };
  for (const q of all.map(plain)) q.forEach((b, i) => {
    const [a, c] = [q[(i + q.length - 1) % q.length], q[(i + 1) % q.length]];
    const [l0, l1] = [dist(a, b), dist(b, c)];
    if (atJoint(b, 2)) return;
    const t = deg(turnOf(Math.atan2(b[1] - a[1], b[0] - a[0]), Math.atan2(c[1] - b[1], c[0] - b[0])));
    // Asphalt on the left: turning right is a corner the sidewalk sticks out with, turning left one it's pushed into.
    if (Math.abs(t) > 115 && Math.min(l0, l1) > 0.5) add(t < 0 ? 'curb ends in a spike' : 'asphalt ends in a spike', b, Math.abs(t), `${Math.round(180 - Math.abs(t))} degrees sharp`);
    else if (t < -38 && Math.min(l0, l1) > 0.8) add('corner not rounded', b, -t, `${Math.round(-t)} degrees at once`);
    else if (Math.abs(t) > 32 && Math.min(l0, l1) < 3.5 && Math.min(l0, l1) > 0.35) {
      const d = q[(i + 2) % q.length];
      const u = deg(turnOf(Math.atan2(c[1] - b[1], c[0] - b[0]), Math.atan2(d[1] - c[1], d[0] - c[0])));
      if (Math.abs(u) > 32 && Math.sign(u) !== Math.sign(t) && l1 < 3.5 && l1 > 0.35) add('step in the curb', b, l1, `${r1(l1)} m to the side`);
    }
  });
  // Too narrow for a car: what's lost when the asphalt shrinks and grows back.
  {
    const lost = group(minus(main, grow(grow(main, -1.4), 1.45))).filter((q) => area(q) > 1.5);
    for (const q of lost) { const p = q[0][0]; if (!atJoint(p, 3)) add('asphalt too narrow to drive', p, area(q), `${r1(area(q))} m2 narrower than 2.8 m`); }
  }

  // --- Sidewalks
  {
    for (const q of group(walk)) { const a = area(q); if (a < 6) add('scrap of sidewalk', q[0][0], 6 - a, `${r1(a)} m2`); }
    // (A driveway only gets a curb's width on purpose.)
    const thin = group(minus(minus(walk, grow(rings(S.side), 5)), grow(grow(walk, -0.45), 0.47))).filter((q) => area(q) > 2 && toCurb(q[0][0], 3) < 1.5 && !atJoint(q[0][0], 6));
    // Hairs of sidewalk left where two pieces of land meet, nowhere near a street.
    for (const q of group(minus(minus(walk, grow(all, 4)), grow(grow(walk, -0.4), 0.42)))) { const [x0, y0, x1, y1] = boxOf(q[0]); const l = Math.hypot(x1 - x0, y1 - y0); if (l > 6) add('hair of sidewalk across the land', [(x0 + x1) / 2, (y0 + y1) / 2], l, `${r1(l)} m long, ${Math.round((100 * area(q)) / l) / 100} m wide`); }
    for (const q of thin) add('sidewalk thinner than a person', q[0][0], area(q), `${r1(area(q))} m2 under 0.9 m wide`);
  }

  // --- Islands in the middle
  for (const q of all) if (area([q]) < -smallest && area([q]) > -4000) {
    q.forEach((b, i) => { const [a, c, d] = [q[(i + q.length - 1) % q.length], q[(i + 1) % q.length], q[(i + 2) % q.length]]; const l = dist(b, c); if (l < 1.6 || l > 5) return; const [t, u] = [deg(turnOf(Math.atan2(b[1] - a[1], b[0] - a[0]), Math.atan2(c[1] - b[1], c[0] - b[0]))), deg(turnOf(Math.atan2(c[1] - b[1], c[0] - b[0]), Math.atan2(d[1] - c[1], d[0] - c[0])))]; if (t < -65 && u < -65) add('island with a flat end', [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2], l, `${r1(l)} m wide, cut off square`); });
  }
  for (const b of map.barriers ?? []) if (b.kind === 'island' && !b.scenery) for (const p of [b.points[0], b.points[b.points.length - 1]]) add('pier island with a flat end', p, 1.9, 'a slab, no curb of its own');
  for (const p of map.pillars ?? []) if (p.size > 0.9 && onMain.has(p.p) && !(map.barriers ?? []).some((b) => b.kind === 'island' && b.points.some((q, i) => i > 0 && segDist(p.p, b.points[i - 1], q) < 1))) add('pier on the bare road', p.p, p.size, toCurb(p.p, 20) < 4 ? 'right by a curb' : 'in the open');

  // --- Junctions: the curb swings out and back again where no street leaves (or bites into a roundabout's island)
  for (const q of main) {
    if (q.length < 8) continue;
    const l = new Line([...q, q[0]] as P[]);
    const n = Math.floor(l.long);
    if (n < 40) continue;
    const at = Array.from({ length: n }, (_, k) => l.point((k / n) * l.long));
    const t = at.map((p, k) => { const [a, b] = [at[(k + n - 1) % n], at[(k + 1) % n]]; return deg(turnOf(Math.atan2(p[1] - a[1], p[0] - a[0]), Math.atan2(b[1] - p[1], b[0] - p[0]))); });
    const sum = (a: number, b: number) => { let s = 0; for (let k = a; k <= b; k++) s += t[(k + n) % n]; return s; };
    for (let k = 0; k < n; k++) {
      let best = 0; let mid = 0;
      for (let w = 9; w <= 30; w++) {
        if (sum(k, k + 3) > -20 || sum(k + w - 3, k + w) > -20 || sum(k + 4, k + w - 4) < 40 || Math.abs(sum(k, k + w)) > 50) continue;
        const [a, b] = [at[k], at[(k + w) % n]];
        let out = 0; for (let m = k + 1; m < k + w; m++) { const p = at[m % n]; const c = ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / (dist(a, b) || 1); if (-c > out) { out = -c; mid = m % n; } }
        if (out > best) best = out;
      }
      if (best > 0.7 && !atJoint(at[mid], 4)) { add('junction bulges where no street leaves', at[mid], best, `${r1(best)} m out`); k += 20; }
    }
  }
  // Little leftover islands in the middle of a junction, that nobody crosses by.
  for (const q of all) { const a = -area([q]); if (a < smallest || a > 90) continue; const m: P = [q.reduce((s, p) => s + p[0], 0) / q.length, q.reduce((s, p) => s + p[1], 0) / q.length]; if (!(S.ramps ?? []).some(([x, y]) => dist([x, y], m) < 14)) add('leftover island', m, 90 - a, `${r1(a)} m2`); }
  // --- Where roads built elsewhere take over
  {
    const ends = map.roads.filter((r) => r.cls !== 'path' && !r.part && !r.scenery).flatMap((r) => ([0, 1] as const).map((e) => ({ r, p: e ? r.points[r.points.length - 1] : r.points[0], q: e ? r.points[r.points.length - 2] : r.points[1], z: r.z?.[e ? r.z.length - 1 : 0] ?? 0 })));
    const theirs = elsewhere.flatMap((r) => ([0, 1] as const).map((e) => ({ r, p: e ? r.points[r.points.length - 1] : r.points[0], q: e ? r.points[r.points.length - 2] : r.points[1], z: r.z?.[e ? r.z.length - 1 : 0] ?? 0 })));
    for (const m of ends) for (const t of theirs) if (dist(m.p, t.p) < 0.6) {
      const turn = Math.abs(deg(turnOf(Math.atan2(m.q[1] - m.p[1], m.q[0] - m.p[0]) + Math.PI, Math.atan2(t.q[1] - t.p[1], t.q[0] - t.p[0]))));
      if (turn > 50) continue;
      if (Math.abs(m.r.w - t.r.w) > 1.2) add('width jumps where another road takes over', m.p, Math.abs(m.r.w - t.r.w), `${r1(m.r.w)} m to ${r1(t.r.w)} m`);
      if ((m.r.lanes ?? 0) !== (t.r.lanes ?? 0)) add('lanes change where another road takes over', m.p, Math.abs((m.r.lanes ?? 0) - (t.r.lanes ?? 0)), `${m.r.lanes} to ${t.r.lanes}`);
      if (Math.abs(m.z - t.z) > 0.12) add('height jumps where another road takes over', m.p, Math.abs(m.z - t.z), `${r1(m.z)} m to ${r1(t.z)} m`);
      if (turn > 10) add('bend at once where another road takes over', m.p, turn, `${Math.round(turn)} degrees`);
    }
  }

  // --- Streets among themselves
  {
    // A street that just ends.
    const uses = new Map<string, number>();
    const key = (p: P) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
    const drive = map.roads.filter((r) => r.cls !== 'path');
    for (const r of drive) for (const p of [r.points[0], r.points[r.points.length - 1]]) uses.set(key(p), (uses.get(key(p)) ?? 0) + 1);
    for (const r of drive) if (!r.scenery && !r.part) for (const p of [r.points[0], r.points[r.points.length - 1]]) if (uses.get(key(p)) === 1 && !atJoint(p, 3)) add(r.cls === 'service' ? 'driveway that just ends' : 'street that just ends', p, r.w, r.name ?? r.id);
    // Lanes: a jump in how many there are, in one street, without a crossing between.
    for (const r of drive) if (!r.scenery && !r.part && !r.z) for (const q of drive) if (q !== r && !q.scenery && !q.part && !q.z && dist(r.points[r.points.length - 1], q.points[0]) < 0.3 && uses.get(key(q.points[0])) === 2 && r.oneway === q.oneway) { const d = Math.abs(r.w - q.w); if (d > 5) add('street changes width a lot at once', q.points[0], d, `${r1(r.w)} m to ${r1(q.w)} m`); }
  }

  // --- Yellow boxes
  for (const b of S.boxes) {
    const q = unpack(b) as P[];
    const r: Rings = [area([q]) > 0 ? q : [...q].reverse()];
    const a = area(r);
    const p = r[0]?.[0];
    if (!p) continue;
    if (a < 60) add('yellow box too small', p, 60 - a, `${r1(a)} m2`);
    const z = zebras.reduce((s, c) => { const h = c.half - ZEBRA.margin; const q = [across(c, -h, -c.w / 2), across(c, -h, c.w / 2), across(c, h, c.w / 2), across(c, h, -c.w / 2)]; return dist(c.c, p) > 80 ? s : s + area(both(r, [area([q]) > 0 ? q : q.reverse()])); }, 0);
    if (z > 1) add('yellow box over a crossing', p, z, `${r1(z)} m2`);
  }

  // --- Ramps
  for (const [x, y, rot, half] of S.ramps ?? []) {
    const back: P = [x + Math.cos(rot) * 1.9, y + Math.sin(rot) * 1.9];
    if (!onWalk.has(back) && onAll.has(back)) add('ramp on a strip too thin for it', [x, y], half, '');
    for (const [u, v, other, h] of S.ramps ?? []) if ((u > x || (u === x && v > y)) && dist([x, y], [u, v]) < half + h && dist([x, y], [u, v]) > 0.1 && !(Math.cos(rot - other) < -0.9 && Math.abs((v - y) * Math.cos(rot) - (u - x) * Math.sin(rot)) < 0.15)) add('ramps run into each other', [(x + u) / 2, (y + v) / 2], half + h - dist([x, y], [u, v]), `${r1(dist([x, y], [u, v]))} m apart`);
  }
  return found.filter((f) => inPlay(f.at)).sort((a, b) => a.check.localeCompare(b.check) || b.size - a.size);
}

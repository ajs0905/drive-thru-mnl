/** The generated streets (`MapData.streets`, made by pipeline/roads) as flat shapes: asphalt, curbs, sidewalks, the blocks' ground, and everything painted. Pure. */
import { unpack } from '../map/streets';
import type { Point, Shape, Streets } from '../map/types';
import type { ChunkedBuilder } from './chunks';
import { addFlatPolygon } from './extrude';
import { dist, Line, simplify } from './line';
import { MeshBuilder, to3, type RGB, type Vec3, type Vec4 } from './meshBuilder';
import { ARROW } from './paint';
import { Ramps } from './ramps';
import { dedupeWithZ, MARK, markCode, offsetPolyline } from './road';

/** Heights (m): the wheels' ground is at 0.2. The curb stands 14 cm over the asphalt. */
export const STREET_Y = { road: 0.2, box: 0.212, line: 0.221, flat: 0.226, ground: 0.322, walk: 0.325, way: 0.336, curb: 0.33 } as const;
/** The curb's width on top, a lane line's and an edge line's, a stop line's and a yellow box's (m). */
const W = { curb: 0.28, slant: 0.09, lane: 0.15, stop: 0.5, box: 0.3 };
/** A turn arrow's size against its shape (geometry/paint.ts). */
const ARROW_SIZE = { across: 1.15, along: 1.5 };

/** The parks' curb: its width and the height of its top (m), 13 cm over the grass. */
const LAWN = { wide: 0.3, top: 0.45 };

export interface StreetColors { major: RGB; service: RGB; walk: RGB; curb: RGB; ground: RGB; white: RGB; path: RGB }

const UP: Vec3 = [0, 1, 0];

/** A painted strip along a way: `dashes` spread evenly over it, each in the middle of its share, or 0 for one without gaps. `soft`: the asphalt it carries along both sides for a soft edge (m); 0 where lines meet, so nothing dark lies over another's white. */
function strip(mb: MeshBuilder, points: Point[], heights: number[], width: number, y: number, color: RGB, dashes: number, yellow = false, soft = 0.08) {
  const half = width / 2 + soft;
  // On the inside of a tight bend points fall together.
  const { pts: mid, zs: z } = dedupeWithZ(points, heights);
  const { left, right } = offsetPolyline(mid, half);
  if (left.length !== mid.length) return;
  const mark = markCode(MARK.line, { lanes: dashes ? 2 : 1, rank: yellow ? 1 : 0 });
  const acc = [0];
  for (let i = 1; i < mid.length; i++) acc.push(acc[i - 1] + Math.hypot(mid[i][0] - mid[i - 1][0], mid[i][1] - mid[i - 1][1]));
  const long = acc[acc.length - 1] || 1;
  // The shader's dashes repeat every 9 and are on for the first 35%.
  const u = (i: number) => (dashes ? (acc[i] / long) * dashes * 9 - 9 * 0.325 : acc[i]);
  for (let i = 1; i < mid.length; i++) {
    const at = (p: Point, k: number, v: number): [Vec3, Vec4] => [to3(p[0], p[1], y + z[k]), [u(k), v, soft ? width / 2 : width, mark]];
    const [r0, l0, r1, l1] = [at(right[i - 1], i - 1, -half), at(left[i - 1], i - 1, half), at(right[i], i, -half), at(left[i], i, half)];
    mb.triangle(r0[0], r1[0], l1[0], UP, color, [r0[1], r1[1], l1[1]]);
    mb.triangle(r0[0], l1[0], l0[0], UP, color, [r0[1], l1[1], l0[1]]);
  }
}

/** With fewer points, at most `tol` m off. A closed line keeps its ends on each other. */
function thinned(p: Point[], tol: number): Point[] {
  if (p.length < 4 || dist(p[0], p[p.length - 1]) > 0.02) return simplify(p, tol);
  let far = 0;
  p.forEach((q, i) => { if (dist(q, p[0]) > dist(p[far], p[0])) far = i; });
  return [...simplify(p.slice(0, far + 1), tol).slice(0, -1), ...simplify(p.slice(far), tol)];
}

/** Lines longer than this (m) are cut, so each piece belongs to one square of the city. */
const PIECE = 150;

/** The streets as seen from afar: flat shapes and the long lines, laid loosely over the hills. Lines lie higher, so they stay on top. */
export function addFarStreets(roads: ChunkedBuilder, ground: ChunkedBuilder, s: Streets, c: StreetColors) {
  const put = (cells: ChunkedBuilder, list: Shape[], y: number, color: RGB, aux?: (p: Point) => Vec4) => { for (const shape of list) { const rings = shape.map((r) => thinned(unpack(r), 0.5)).filter((r) => r.length > 2); if (rings.length) addFlatPolygon(cells.at(rings[0][0]), rings, y, color, false, aux); } };
  put(roads, s.main, STREET_Y.road, c.major, () => [0, 0, 0, markCode(MARK.street)]);
  put(roads, s.side, STREET_Y.road, c.service);
  put(ground, s.walk, STREET_Y.walk, c.walk);
  put(ground, s.slopes ?? [], STREET_Y.walk, c.walk);
  put(ground, s.ground, STREET_Y.ground, c.ground);
  put(ground, s.ways ?? [], STREET_Y.way + FAR_LIFT * 1.6, c.path);
  addLines(roads, s, c, FAR_LIFT);
  addGores(roads, s, c, FAR_LIFT, false);
  addBoxes(roads, s, c, FAR_LIFT);
}

/** A yellow box: a frame with an X in it. */
function addBoxes(roads: ChunkedBuilder, s: Streets, c: StreetColors, lift: number) {
  for (const b of s.boxes) {
    const q = unpack(b);
    const mb = roads.at(q[0]);
    // The frame's sides run past its corners by half their width, so those are closed.
    const side = (a: Point, e: Point, more: number, up: number) => { const l = dist(a, e) || 1; const [x, y] = [((e[0] - a[0]) / l) * more, ((e[1] - a[1]) / l) * more]; strip(mb, [[a[0] - x, a[1] - y], [e[0] + x, e[1] + y]], [up, up], W.box, STREET_Y.box + lift, c.major, 0, true); };
    q.forEach((p, i) => side(p, q[(i + 1) % 4], W.box / 2, 0));
    side(q[0], q[2], 0, 0.004);
    side(q[1], q[3], 0, 0.004);
  }
}
/** How much higher the lines lie in the version seen from afar (m). */
export const FAR_LIFT = 0.24;

/** The lane lines. On a ramp a touch higher: its asphalt bends up between a line's own points. */
function addLines(roads: ChunkedBuilder, s: Streets, c: StreetColors, lift: number) {
  const lines = s.lines.map((l) => new Line(unpack(l.p)));
  for (const [i, o, a, b, n, yellow] of s.runs) {
    // Cut between two dashes.
    const cuts = Math.max(1, Math.min(n || Infinity, Math.round((b - a) / PIECE)));
    // Up on a flyover each dash on its own: the asphalt there is another one (scene/roadMaterial.ts), so no strip of this one may show between them.
    if (n && s.lines[i].z && Math.max(heightAt(s, i, a), heightAt(s, i, (a + b) / 2), heightAt(s, i, b)) > 0.3) {
      const per = (b - a) / n;
      for (let k = 0; k < n; k++) {
        const st = [0.325, 0.5, 0.675].map((t) => a + per * (k + t));
        const mid = st.map((e) => lines[i].point(e, o));
        strip(roads.at(mid[1]), mid, st.map((e) => { const z = heightAt(s, i, e); return z + Math.max(0, Math.min(0.025, z)); }), W.lane, STREET_Y.line + lift, c.major, 0, yellow === 1);
      }
      continue;
    }
    for (let k = 0; k < cuts; k++) {
      const [n0, n1] = n ? [Math.round((n * k) / cuts), Math.round((n * (k + 1)) / cuts)] : [k, k + 1];
      const all = n || cuts;
      const [from, to] = [a + ((b - a) * n0) / all, a + ((b - a) * n1) / all];
      const st = lines[i].stations(from, to, s.lines[i].z ? 5 : 200);
      const mid = st.map((e) => lines[i].point(e, o));
      strip(roads.at(mid[mid.length >> 1]), mid, st.map((e) => { const z = heightAt(s, i, e); return z + Math.max(0, Math.min(0.025, z)); }), W.lane, STREET_Y.line + lift, c.major, n ? n1 - n0 : 0, yellow === 1);
    }
  }
}

/** The asphalt sloping up to the ramps' low edges (`Streets.aprons`), every triangle facing up. */
export function aprons(s: Streets, y: number, tri: (a: Vec3, b: Vec3, c: Vec3) => void, drawn = false) {
  for (const e of s.aprons ?? []) {
    const [a, b] = [unpack(e.a), unpack(e.b)];
    const up = (p: Vec3, q: Vec3, r: Vec3) => ((q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]) > 0 ? tri(p, q, r) : tri(p, r, q));
    for (let i = 1 + (drawn ? e.under ?? 0 : 0); i < a.length; i++) {
      const [p, q, r, t] = [to3(a[i - 1][0], a[i - 1][1], y), to3(a[i][0], a[i][1], y), to3(b[i][0], b[i][1], y + e.z[i]), to3(b[i - 1][0], b[i - 1][1], y + e.z[i - 1])];
      up(p, q, r);
      up(p, r, t);
    }
  }
}

/** How far a nose island's curb goes down into the asphalt (m). */
export const NOSE_FOOT = 0.15;
/** Points across a nose island: foot, lip and back of the curb, two in the middle, and the curb again. */
export const ACROSS = 8;
/** The curb islands round the ends of the ramps' walls (`Streets.noses`), like the sidewalks: the curb's face, its top, the paving. `solid`: the face as long as the curb is wide, so a wheel rolls up. `reach`: how many rows on each piece goes, 2 for pieces that lie over each other's ends. Every triangle faces up. */
export function islands(s: Streets, solid: boolean, tri: (a: Vec3, b: Vec3, c: Vec3, part: 'face' | 'curb' | 'walk') => void, reach = 1) {
  for (const e of s.noses ?? []) {
    const p = unpack(e.p);
    const foot = (i: number) => (solid && (i % ACROSS === 0 || i % ACROSS === ACROSS - 1) ? NOSE_FOOT - 0.01 : 0);
    const at = p.map((q, i) => to3(q[0], q[1], STREET_Y.road + e.z[i] + foot(i)));
    const area = (a: Vec3, b: Vec3, c: Vec3) => (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const up = (a: Vec3, b: Vec3, c: Vec3, part: 'face' | 'curb' | 'walk') => { const n = area(a, b, c); if (Math.abs(n) > 1e-6) { if (n > 0) tri(a, b, c, part); else tri(a, c, b, part); } };
    const cols = solid ? [0, 2, 3, 4, 5, 7] : [0, 1, 2, 3, 4, 5, 6, 7];
    for (let i = ACROSS * reach; i < p.length; i += ACROSS) for (let k = 1; k < cols.length; k++) {
      const [f, g] = [cols[k - 1], cols[k]];
      const part = f === 0 || g === 7 ? 'face' : g === 2 || f === 5 ? 'curb' : 'walk';
      const [a, b, c, d] = [at[i - ACROSS * reach + f], at[i + f], at[i + g], at[i - ACROSS * reach + g]];
      up(a, b, c, part);
      up(a, c, d, part);
    }
  }
}

/** Where ramps leave and join: the triangles' lines and the short dashes past them, and up close the stripes inside. */
function addGores(roads: ChunkedBuilder, s: Streets, c: StreetColors, lift: number, stripes: boolean) {
  for (const l of s.paint ?? []) {
    const p = unpack(l.p);
    const z = l.z ? l.z.map((v) => v + Math.min(0.025, v)) : p.map(() => 0);
    strip(roads.at(p[p.length >> 1]), p, z, l.w, STREET_Y.line + lift, c.major, l.n, false, l.n ? 0.08 : 0);
  }
  if (!stripes) return;
  aprons(s, STREET_Y.road + 0.004, (p, q, r) => roads.at([p[0], -p[2]]).triangle(p, q, r, UP, c.major), true);
  const mark = markCode(MARK.line, { lanes: 1, rank: 0 });
  for (const h of s.hatch ?? []) {
    const [a, b, d, e] = unpack(h.slice(0, 8));
    const up4 = [8, 9, 10, 11].map((i) => (h[i] ? h[i] + Math.min(0.025, h[i]) : 0));
    const long = dist(a, b) || 1;
    const [x, y] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
    // As thick as it is square to its long sides; white to the edge, like the lines it ends in.
    const thick = Math.abs((e[0] - a[0]) * -y + (e[1] - a[1]) * x);
    if (thick < 0.05) continue;
    const [m, n]: Point[] = [[e[0] - a[0], e[1] - a[1]], [d[0] - b[0], d[1] - b[1]]];
    const at = (q: Point, k: Point, t: number, u: number, z: number): [Vec3, Vec4] => [to3(q[0] + k[0] * t, q[1] + k[1] * t, STREET_Y.line + lift + z), [u, (t - 0.5) * thick, thick, mark]];
    const [p0, p1, p2, p3] = [at(a, m, 0, 0, up4[0]), at(b, n, 0, long, up4[1]), at(b, n, 1, long, up4[2]), at(a, m, 1, 0, up4[3])];
    const up = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]) > 0;
    const tri = (i: [Vec3, Vec4], j: [Vec3, Vec4], k: [Vec3, Vec4]) => roads.at(a).triangle(i[0], up ? j[0] : k[0], up ? k[0] : j[0], UP, c.major, [i[1], up ? j[1] : k[1], up ? k[1] : j[1]]);
    tri(p0, p1, p2);
    tri(p0, p2, p3);
  }
}

/** A street's height over the street level, where it leaves the ground. */
function heightAt(s: Streets, i: number, at: number): number {
  const z = s.lines[i].z;
  if (!z) return 0;
  let k = 0;
  while (k < z.length - 2 && z[k + 2] < at) k += 2;
  if (k >= z.length - 2) return z[z.length - 1];
  const t = Math.max(0, Math.min(1, (at - z[k]) / (z[k + 2] - z[k] || 1)));
  return z[k + 1] + (z[k + 3] - z[k + 1]) * t;
}

/** `tops`: round corners with all their steps (fewer on Low). */
export function addStreets(roads: ChunkedBuilder, ground: ChunkedBuilder, base: ChunkedBuilder, s: Streets, c: StreetColors, tops = true) {
  const put = (cells: ChunkedBuilder, list: Shape[], y: number, color: RGB, aux?: (p: Point) => Vec4) => {
    for (const shape of list) { const rings = shape.map(unpack); addFlatPolygon(cells.at(rings[0][0]), rings, y, color, false, aux); }
  };
  put(roads, s.main, STREET_Y.road, c.major, () => [0, 0, 0, markCode(MARK.street)]);
  put(roads, s.side, STREET_Y.road, c.service);
  put(ground, s.walk, STREET_Y.walk, c.walk);
  put(base, s.ground, STREET_Y.ground, c.ground);
  put(ground, s.ways ?? [], STREET_Y.way, c.path);
  // The ramps: from the sidewalk down to just over the asphalt.
  const ramps = new Ramps(s.ramps ?? []);
  const low = STREET_Y.road + 0.015;
  const drop = (p: Point, y: number) => y + (low - y) * ramps.down(p);
  for (const shape of s.slopes ?? []) {
    const rings = shape.map(unpack);
    const flat = new MeshBuilder();
    addFlatPolygon(flat, rings, 0, c.walk);
    const { position } = flat.build();
    const at = (i: number): Vec3 => [position[i], drop([position[i], -position[i + 2]], STREET_Y.walk), position[i + 2]];
    for (let i = 0; i < position.length; i += 9) {
      const [a, b, d] = [at(i), at(i + 3), at(i + 6)];
      const n: Vec3 = [(b[1] - a[1]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[1] - a[1]), (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]), (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0])];
      const l = Math.hypot(...n) || 1;
      ground.at(rings[0][0]).triangle(a, b, d, [n[0] / l, n[1] / l, n[2] / l], c.walk);
    }
  }

  // The curb: its face towards the asphalt (on the left of the line), and its top.
  const face: RGB = [c.curb[0] * 0.7, c.curb[1] * 0.7, c.curb[2] * 0.7];
  for (const list of s.curb) {
    // On Low the round corners have fewer steps.
    const all = unpack(list);
    const p = ramps.split(tops ? all : thinned(all, 0.1));
    const closed = Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 0.02;
    const { right } = offsetPolyline(p, W.curb);
    const { right: lip } = offsetPolyline(p, W.slant);
    if (right.length !== p.length || lip.length !== p.length) continue;
    if (closed) {
      // Both ends as one corner.
      const { right: r } = offsetPolyline([p[p.length - 2], p[0], p[1]], W.curb);
      if (r.length === 3) right[0] = right[right.length - 1] = r[1];
      const { right: q } = offsetPolyline([p[p.length - 2], p[0], p[1]], W.slant);
      if (q.length === 3) lip[0] = lip[lip.length - 1] = q[1];
    }
    for (let i = 1; i < p.length; i++) {
      const [a, b, a1, b1] = [p[i - 1], p[i], right[i - 1], right[i]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      // The face leans back, so a wheel climbs it.
      const n: Vec3 = [(-(b[1] - a[1]) / l) * 0.8, 0.6, (-(b[0] - a[0]) / l) * 0.8];
      const mb = ground.at(a);
      const [ya, yb] = [drop(a, STREET_Y.curb), drop(b, STREET_Y.curb)];
      const [f0, f1, t0, t1] = [to3(a[0], a[1], STREET_Y.road - 0.02), to3(b[0], b[1], STREET_Y.road - 0.02), to3(lip[i - 1][0], lip[i - 1][1], ya), to3(lip[i][0], lip[i][1], yb)];
      mb.triangle(f0, t1, f1, n, face);
      mb.triangle(f0, t0, t1, n, face);
      const [o0, o1] = [to3(a1[0], a1[1], drop(a1, STREET_Y.curb)), to3(b1[0], b1[1], drop(b1, STREET_Y.curb))];
      mb.triangle(o0, o1, t1, UP, c.curb);
      mb.triangle(o0, t1, t0, UP, c.curb);
    }
  }

  // The parks' low curb: a rounded-off strip on their edge, seen from both sides.
  for (const list of s.lawnCurb ?? []) {
    const p = thinned(unpack(list), tops ? 0.04 : 0.15);
    const { left, right } = offsetPolyline(p, LAWN.wide / 2);
    if (left.length !== p.length) continue;
    if (dist(p[0], p[p.length - 1]) < 0.02) {
      const c = offsetPolyline([p[p.length - 2], p[0], p[1]], LAWN.wide / 2);
      if (c.left.length === 3) { left[0] = left[left.length - 1] = c.left[1]; right[0] = right[right.length - 1] = c.right[1]; }
    }
    for (let i = 1; i < p.length; i++) {
      const [a, b] = [p[i - 1], p[i]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const n: Vec3 = [-(b[1] - a[1]) / l, 0, -(b[0] - a[0]) / l];
      const mb = ground.at(a);
      const [l0, l1, r0, r1] = [left[i - 1], left[i], right[i - 1], right[i]].map((q) => to3(q[0], q[1], LAWN.top));
      const down = (v: Vec3): Vec3 => [v[0], STREET_Y.ground - 0.1, v[2]];
      mb.triangle(r0, r1, l1, UP, c.curb);
      mb.triangle(r0, l1, l0, UP, c.curb);
      mb.triangle(down(l0), l1, down(l1), n, face);
      mb.triangle(down(l0), l0, l1, n, face);
      const m: Vec3 = [-n[0], 0, -n[2]];
      mb.triangle(down(r0), down(r1), r1, m, face);
      mb.triangle(down(r0), r1, r0, m, face);
    }
  }

  const lines = s.lines.map((l) => new Line(unpack(l.p)));
  const height = (i: number, at: number) => heightAt(s, i, at);
  addLines(roads, s, c, 0);
  // The islands at the ramps, like the sidewalks.
  const facing = (a: Vec3, b: Vec3, d: Vec3): Vec3 => { const [u, v] = [[0, 1, 2].map((e) => b[e] - a[e]), [0, 1, 2].map((e) => d[e] - a[e])]; const [x, z] = [u[1] * v[2] - u[2] * v[1], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(x, z) || 1; return [(x / l) * 0.8, 0.6, (z / l) * 0.8]; };
  // Twice, the lower ones over each other's ends: where the hills bend two pieces differently no dark crack shows.
  const sunk = (p: Vec3): Vec3 => [p[0], p[1] - 0.025, p[2]];
  islands(s, false, (p, q, r, part) => ground.at([p[0], -p[2]]).triangle(sunk(p), sunk(q), sunk(r), part === 'face' ? facing(p, q, r) : UP, part === 'face' ? face : c.walk), 2);
  islands(s, false, (p, q, r, part) => ground.at([p[0], -p[2]]).triangle(p, q, r, part === 'face' ? facing(p, q, r) : UP, part === 'walk' ? c.walk : part === 'curb' ? c.curb : face));
  addGores(roads, s, c, 0, true);
  for (const l of s.edge) {
    const p = tops ? unpack(l) : thinned(unpack(l), 0.1);
    let from = 0;
    let long = 0;
    for (let i = 1; i < p.length; i++) {
      long += dist(p[i - 1], p[i]);
      if (long < PIECE && i < p.length - 1) continue;
      const piece = p.slice(from, i + 1);
      strip(roads.at(piece[0]), piece, piece.map(() => 0), W.lane, STREET_Y.line, c.major, 0);
      [from, long] = [i, 0];
    }
  }
  for (const [i, at, lo, hi] of s.bars) {
    const p = [lines[i].point(at, lo), lines[i].point(at, hi)];
    strip(roads.at(p[0]), p, [height(i, at), height(i, at)], W.stop, STREET_Y.flat, c.major, 0);
  }
  for (const [i, at, o, ways] of s.arrows) for (const [way, tris] of Object.entries(ARROW)) if (ways & Number(way)) for (const t of tris) {
    const p = t.map(([x, y]) => lines[i].point(at - 5 + y * ARROW_SIZE.along, o - x * ARROW_SIZE.across));
    addFlatPolygon(roads.at(p[0]), [p], STREET_Y.flat, c.white);
  }
  addBoxes(roads, s, c, 0);
}

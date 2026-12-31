/**
 * Road surfaces from centerlines: offset the polyline left and right by half the
 * road width, joining segments with miters (clamped so sharp turns don't spike).
 */
import type { Pillar, Point, Road } from '../map/types';
import { Line } from './line';
import { MeshBuilder, to3, type RGB, type Vec3, type Vec4 } from './meshBuilder';

export const MIN_SEGMENT = 0.05; // meters; shorter steps are treated as duplicate points

/** Drops points closer than MIN_SEGMENT to the previous kept point. */
export function dedupe(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= MIN_SEGMENT) out.push(p);
  }
  return out;
}

/** Half a road's width: the same all along, or by the spot on it. */
export type Half = number | ((p: Point) => number);

/** Half a road's width where it isn't the same all along (`Road.ws`), `more` m added. */
export function halfOf(r: Pick<Road, 'points' | 'w' | 'ws'>, more = 0): Half {
  if (!r.ws) return r.w / 2 + more;
  const { ws } = r;
  const line = new Line(r.points);
  return (p) => {
    const { s } = line.find(p);
    let i = 1;
    while (i < line.at.length - 1 && line.at[i] < s) i++;
    const t = Math.max(0, Math.min(1, (s - line.at[i - 1]) / (line.at[i] - line.at[i - 1] || 1)));
    return (ws[i - 1] + (ws[i] - ws[i - 1]) * t) / 2 + more;
  };
}

/**
 * Returns the left and right edges of a ribbon around the polyline.
 * Left is to the left of the travel direction in map space (x east, y north).
 * The miter is clamped at `miterLimit` x halfWidth, which bevels very sharp turns.
 */
export function offsetPolyline(
  input: Point[],
  half: Half,
  miterLimit = 2,
): { left: Point[]; right: Point[] } {
  const pts = dedupe(input);
  if (pts.length < 2 || (typeof half === 'number' && !(half > 0))) return { left: [], right: [] };

  // Left normal of each segment.
  const normals: Point[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dx, dy);
    normals.push([-dy / len, dx / len]);
  }

  const left: Point[] = [];
  const right: Point[] = [];
  for (let i = 0; i < pts.length; i++) {
    const halfWidth = typeof half === 'number' ? half : half(pts[i]);
    let ox: number;
    let oy: number;
    if (i === 0 || i === pts.length - 1) {
      const n = normals[i === 0 ? 0 : i - 1];
      ox = n[0] * halfWidth;
      oy = n[1] * halfWidth;
    } else {
      const n0 = normals[i - 1];
      const n1 = normals[i];
      let mx = n0[0] + n1[0];
      let my = n0[1] + n1[1];
      const mlen = Math.hypot(mx, my);
      if (mlen < 1e-9) {
        // The road turns back on itself; fall back to the incoming normal.
        mx = n0[0];
        my = n0[1];
      } else {
        mx /= mlen;
        my /= mlen;
      }
      const cos = mx * n0[0] + my * n0[1]; // cos of half the turn angle
      const length = Math.min(halfWidth / Math.max(cos, 1e-9), halfWidth * miterLimit);
      ox = mx * length;
      oy = my * length;
    }
    const [x, y] = pts[i];
    left.push([x + ox, y + oy]);
    right.push([x - ox, y - oy]);
  }
  return { left, right };
}

const UP: [number, number, number] = [0, 1, 0];
const DOWN: [number, number, number] = [0, -1, 0];

/**
 * Drops near-duplicate points like `dedupe`, keeping the matching heights.
 * Returns parallel arrays so ribbons and structures line up.
 */
export function dedupeWithZ(points: Point[], z?: number[]): { pts: Point[]; zs: number[] } {
  const pts: Point[] = [];
  const zs: number[] = [];
  points.forEach((p, i) => {
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= MIN_SEGMENT) {
      pts.push(p);
      zs.push(z?.[i] ?? 0);
    }
  });
  return { pts, zs };
}

/**
 * Road marking styles, packed into one float per vertex for the road shader
 * (src/scene/roadMaterial.ts): mode + 8·oneway + 16·rank + 64·lanes + 512·flags (`MARKS` added up).
 * `line` is one line along a strip of its own: v is across from its middle, half is half its width,
 * and `lanes` its dashes (1 none, 2 the lanes' own beat, 3 short ones). `box` is a yellow box's hatching, u and v in meters.
 */
export const MARK = { plain: 0, lanes: 1, zebra: 2, sidewalk: 3, line: 4, /** A street's asphalt: like C5's beside it (scene/worksNear.ts). */ street: 5 } as const;
/** No edge lines (a junction's curbs have them); lane lines without gaps on the right of the way the road runs, and on its left (up to a stop line). */
export const MARKS = { noEdges: 1, solidRight: 2, solidLeft: 4 } as const;
export type MarkMode = (typeof MARK)[keyof typeof MARK];

export function markCode(mode: MarkMode, o: { lanes?: number; oneway?: boolean; rank?: number; flags?: number } = {}): number {
  const lanes = Math.max(1, Math.min(7, Math.round(o.lanes ?? 1)));
  const rank = Math.max(0, Math.min(3, o.rank ?? 0));
  return mode + 8 * (o.oneway ? 1 : 0) + 16 * rank + 64 * lanes + 512 * (o.flags ?? 0);
}

export function decodeMark(code: number): { mode: number; oneway: boolean; rank: number; lanes: number; flags: number } {
  return { mode: code % 8, oneway: Math.floor(code / 8) % 2 === 1, rank: Math.floor(code / 16) % 4, lanes: Math.floor(code / 64) % 8, flags: Math.floor(code / 512) };
}

/**
 * Cuts `start` meters off the beginning and `end` meters off the end of a polyline,
 * interpolating heights. Returns null when nothing is left. `u0` is where the kept
 * piece starts, measured along the original line (keeps dashes in step).
 */
export function trimPolyline(
  points: Point[],
  z: number[],
  start: number,
  end: number,
): { pts: Point[]; zs: number[]; u0: number } | null {
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const total = cum[cum.length - 1];
  const a = Math.max(0, start);
  const b = total - Math.max(0, end);
  if (b - a < MIN_SEGMENT) return null;

  const at = (d: number): { p: Point; z: number } => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const seg = cum[i] - cum[i - 1] || 1;
    const t = Math.max(0, Math.min(1, (d - cum[i - 1]) / seg));
    const [p0, p1] = [points[i - 1], points[i]];
    return { p: [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t], z: z[i - 1] + (z[i] - z[i - 1]) * t };
  };
  const s = at(a);
  const e = at(b);
  const pts: Point[] = [s.p];
  const zs = [s.z];
  for (let i = 0; i < points.length; i++) {
    if (cum[i] > a && cum[i] < b) {
      pts.push(points[i]);
      zs.push(z[i]);
    }
  }
  pts.push(e.p);
  zs.push(e.z);
  return { pts, zs, u0: a };
}

/**
 * The stretches of a road cut back for junctions (`trim`), as separate polylines.
 * Drawn as plain asphalt under the junction polygons so nothing shows through when
 * a polygon doesn't follow the road exactly (curves, merges).
 */
export function cutBackPieces(points: Point[], z: number[] | undefined, trim: [number, number] | undefined): { pts: Point[]; zs: number[] }[] {
  if (!trim) return [];
  const { pts, zs } = dedupeWithZ(points, z);
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const out: { pts: Point[]; zs: number[] }[] = [];
  const [start, end] = [Math.min(trim[0], total), Math.min(trim[1], total)];
  if (start > 0) {
    const piece = trimPolyline(pts, zs, 0, total - start);
    if (piece) out.push(piece);
  }
  if (end > 0 && start < total) {
    const piece = trimPolyline(pts, zs, Math.max(0, total - end), 0);
    if (piece) out.push(piece);
  }
  return out;
}

export interface RibbonOptions {
  /** Height of each point above the ground (flyovers and ramps). */
  z?: number[];
  /** Meters to leave out at the start and end (junction polygons cover them). */
  trim?: [number, number];
  /** Marking style from markCode(); needs a MeshBuilder with aux. */
  mark?: number;
  /** Where the dashes are in their beat at the first point (m), and whether they count up or down from there (`Road.beat`). */
  beat?: [at: number, way: 1 | -1];
  /** The width at the far end, where it isn't the same: it changes evenly along the way. */
  widthTo?: number;
  /** How much of C5's worn asphalt lies over it (0 to 1), at each point: plain asphalt only (scene/roadMaterial.ts). */
  worn?: (p: Point, z: number) => number;
}

/**
 * Adds a road ribbon. `y` is a small per-class offset to stop flicker.
 * Each vertex carries [u along, v across (left +), half width, mark] for the road shader.
 * Returns triangles added.
 */
export function addRoadRibbon(mb: MeshBuilder, points: Point[], width: number, y: number, color: RGB, o: RibbonOptions = {}, wide?: Half): number {
  let { pts, zs } = dedupeWithZ(points, o.z);
  let u0 = 0;
  if (o.trim && (o.trim[0] > 0 || o.trim[1] > 0)) {
    const t = trimPolyline(pts, zs, o.trim[0], o.trim[1]);
    if (!t) return 0;
    ({ pts, zs, u0 } = t);
    ({ pts, zs } = dedupeWithZ(pts, zs));
  }
  const half = width / 2;
  const { left, right } = offsetPolyline(pts, wide ?? half);
  const mark = o.mark ?? (o.worn ? markCode(MARK.street) : 0);
  const [at, way] = o.beat ?? [0, 1];
  // Narrower or wider towards the far end.
  const halves = pts.map(() => half);
  if (o.widthTo !== undefined && o.widthTo !== width && left.length === pts.length) {
    const acc = [0];
    for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    pts.forEach((p, i) => {
      halves[i] = half + ((o.widthTo! / 2 - half) * acc[i]) / acc[acc.length - 1];
      const k = halves[i] / half;
      for (const side of [left, right]) side[i] = [p[0] + (side[i][0] - p[0]) * k, p[1] + (side[i][1] - p[1]) * k];
    });
  }
  let tris = 0;
  let u = at + way * u0;
  for (let i = 0; i < left.length - 1; i++) {
    const y0 = zs[i] + y;
    const y1 = zs[i + 1] + y;
    const u1 = u + way * Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    const [h0, h1] = [halves[i], halves[i + 1]];
    const l0 = to3(left[i][0], left[i][1], y0);
    const r0 = to3(right[i][0], right[i][1], y0);
    const l1 = to3(left[i + 1][0], left[i + 1][1], y1);
    const r1 = to3(right[i + 1][0], right[i + 1][1], y1);
    const [g0, g1] = o.worn ? [o.worn(pts[i], zs[i]), o.worn(pts[i + 1], zs[i + 1])] : [h0, h1];
    const al0: Vec4 = [u, h0, g0, mark];
    const ar0: Vec4 = [u, -h0, g0, mark];
    const al1: Vec4 = [u1, h1, g1, mark];
    const ar1: Vec4 = [u1, -h1, g1, mark];
    // Counter-clockwise seen from above (three.js +y). Slopes on ramps are gentle,
    // so an up normal is close enough for lighting.
    mb.triangle(r0, r1, l1, UP, color, [ar0, ar1, al1]);
    mb.triangle(r0, l1, l0, UP, color, [ar0, al1, al0]);
    tris += 2;
    u = u1;
  }
  return tris;
}

/** Whole stripes only, the same gap at both curbs: how many, and how much each is stretched so they come out even. */
export function zebraStripes(half: number, margin = 0.5): { n: number; stretch: number } {
  const long = 2 * (half - margin);
  const n = Math.max(1, Math.round((long + ZEBRA.per - ZEBRA.on) / ZEBRA.per));
  return { n, stretch: long / (n * ZEBRA.per - (ZEBRA.per - ZEBRA.on)) };
}
/** A stripe every `per` meters, `on` meters wide (as scene/roadMaterial.ts paints them). */
const ZEBRA = { per: 1.2, on: 0.6 };

/**
 * A zebra crossing: a flat band `w` wide along the road at `c`, spanning the road
 * across (stopping `margin` short of each edge). Aux u runs across the road, so the
 * shader's stripes alternate across it and each bar lies along the road.
 */
export function addZebra(mb: MeshBuilder, c: Point, dir: Point, half: number, w: number, y: number, color: RGB, margin = 0.5): number {
  const H = half - margin;
  if (!(H > 0.5) || !(w > 0)) return 0;
  const n: Point = [-dir[1], dir[0]];
  const at = (along: number, across: number) => to3(c[0] + dir[0] * along + n[0] * across, c[1] + dir[1] * along + n[1] * across, y);
  const mark = MARK.zebra;
  const h = w / 2 + 0.25; // the shader trims 0.25 off each end of the bars
  const { stretch } = zebraStripes(half, margin);
  const ax = (along: number, across: number): Vec4 => [(across + H) / stretch, along, h, mark];
  const [p0, p1, p2, p3] = [at(-w / 2, -H), at(w / 2, -H), at(w / 2, H), at(-w / 2, H)];
  const [a0, a1, a2, a3] = [ax(-w / 2, -H), ax(w / 2, -H), ax(w / 2, H), ax(-w / 2, H)];
  mb.triangle(p0, p1, p2, UP, color, [a0, a1, a2]);
  mb.triangle(p0, p2, p3, UP, color, [a0, a2, a3]);
  return 2;
}

/**
 * Sidewalk band along one side of a road, from the road edge (the curb) outwards.
 * Its aux v runs from 0 at the curb to `width` at the outer edge.
 */
export function addSidewalk(mb: MeshBuilder, points: Point[], roadWidth: number, width: number, side: 'left' | 'right', y: number, color: RGB): number {
  const pts = dedupe(points);
  const inner = offsetPolyline(pts, roadWidth / 2);
  const outer = offsetPolyline(pts, roadWidth / 2 + width);
  if (inner.left.length < 2) return 0;
  const mark = MARK.sidewalk;
  const [inEdge, outEdge] = side === 'left' ? [inner.left, outer.left] : [inner.right, outer.right];
  let u = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const u1 = u + Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    const i0 = to3(inEdge[i][0], inEdge[i][1], y);
    const i1 = to3(inEdge[i + 1][0], inEdge[i + 1][1], y);
    const o0 = to3(outEdge[i][0], outEdge[i][1], y);
    const o1 = to3(outEdge[i + 1][0], outEdge[i + 1][1], y);
    const ai0: Vec4 = [u, 0, width, mark];
    const ai1: Vec4 = [u1, 0, width, mark];
    const ao0: Vec4 = [u, width, width, mark];
    const ao1: Vec4 = [u1, width, width, mark];
    if (side === 'left') {
      mb.triangle(i0, i1, o1, UP, color, [ai0, ai1, ao1]);
      mb.triangle(i0, o1, o0, UP, color, [ai0, ao1, ao0]);
    } else {
      mb.triangle(o0, o1, i1, UP, color, [ao0, ao1, ai1]);
      mb.triangle(o0, i1, i0, UP, color, [ao0, ai1, ai0]);
    }
    u = u1;
  }
  return (pts.length - 1) * 2;
}

/**
 * One painted line along a way, `off` m to the left of it: a strip a little wider than the line, on the road's
 * own color, so the shader can keep its edges smooth. `dash`: 1 none, 2 lane dashes, 3 short ones.
 */
export function addLine(mb: MeshBuilder, points: Point[], off: number, width: number, y: number, color: RGB, dash: 1 | 2 | 3 = 1): number {
  const pts = dedupe(points);
  const half = width / 2 + 0.1;
  const [a, b] = [offsetPolyline(pts, Math.abs(off - half) || 1e-3), offsetPolyline(pts, Math.abs(off + half) || 1e-3)];
  if (a.left.length !== pts.length || b.left.length !== pts.length) return 0;
  const right = off - half >= 0 ? a.left : a.right;
  const left = off + half >= 0 ? b.left : b.right;
  const mark = markCode(MARK.line, { lanes: dash });
  let u = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const u1 = u + Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    const [r0, l0, r1, l1] = [right[i], left[i], right[i + 1], left[i + 1]].map(([x, z]) => to3(x, z, y));
    const at = (w: number, v: number): Vec4 => [w, v, width / 2, mark];
    mb.triangle(r0, r1, l1, UP, color, [at(u, -half), at(u1, -half), at(u1, half)]);
    mb.triangle(r0, l1, l0, UP, color, [at(u, -half), at(u1, half), at(u, half)]);
    u = u1;
  }
  return (pts.length - 1) * 2;
}

/**
 * Flat disc at height y. Fills the wedge-shaped gaps where road pieces meet at an angle.
 * `aux` gives the shader data for a point, so markings run on across the disc.
 */
export function addDisc(mb: MeshBuilder, [cx, cy]: Point, radius: number, y: number, color: RGB, sides = 8, aux?: (p: Point) => Vec4): number {
  if (!(radius > 0)) return 0;
  const c = to3(cx, cy, y);
  const zero: Vec4 = [0, 0, 0, 0];
  const ac = aux ? aux([cx, cy]) : zero;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const q0: Point = [cx + Math.cos(a0) * radius, cy + Math.sin(a0) * radius];
    const q1: Point = [cx + Math.cos(a1) * radius, cy + Math.sin(a1) * radius];
    // Counter-clockwise in map space (y north) faces up after the y -> -z flip.
    const p0 = to3(q0[0], q0[1], y);
    const p1 = to3(q1[0], q1[1], y);
    mb.triangle(c, p0, p1, UP, color, [ac, aux ? aux(q0) : zero, aux ? aux(q1) : zero]);
  }
  return sides;
}

/** Shape of a raised deck (what the renderer and the car's collisions both need). */
export interface DeckShape {
  /** Thickness of the deck below the road surface. */
  depth: number;
  /** Height of the side barriers above the road surface. 0 = none. */
  barrier: number;
  /** Distance between pillars along the road. */
  pillarEvery: number;
  /** Pillar width. */
  pillarSize: number;
}

/** Flyovers and ramps for cars, and footbridges (lighter, more pillars). */
export const DECKS: { drive: DeckShape; walk: DeckShape } = {
  drive: { depth: 1.2, barrier: 1, pillarEvery: 30, pillarSize: 1.8 },
  walk: { depth: 0.5, barrier: 1.1, pillarEvery: 14, pillarSize: 0.6 },
};

export interface DeckStyle extends DeckShape {
  color: RGB;
  underside: RGB;
}

/** The four corners of a pillar's footprint (map space), counter-clockwise. */
export function pillarCorners({ p, size, rot }: Pick<Pillar, 'p' | 'size' | 'rot'>): Point[] {
  const [c, sn] = [Math.cos(rot) * (size / 2), Math.sin(rot) * (size / 2)];
  return [
    [p[0] - c + sn, p[1] - sn - c],
    [p[0] + c + sn, p[1] + sn - c],
    [p[0] + c - sn, p[1] + sn + c],
    [p[0] - c - sn, p[1] - sn + c],
  ];
}

/** How deep (m) the cap beam on an outrigger pillar is. */
export const CAP_DEPTH = 0.9;

/** The curb around a deck pillar's base: height (m), and how much its corners are cut off (m). */
export const PILLAR_CURB = { height: 0.3, chamfer: 0.35 };

/** The outline of a pillar's base curb (counter-clockwise, corners cut so a car glances off them), or null without one. */
export function pillarCurbCorners(pillar: Pick<Pillar, 'p' | 'size' | 'rot' | 'curb'>): Point[] | null {
  if (!pillar.curb) return null;
  const h = pillar.size / 2 + pillar.curb;
  const k = Math.min(PILLAR_CURB.chamfer, h * 0.5);
  const [c, s] = [Math.cos(pillar.rot), Math.sin(pillar.rot)];
  const local: Point[] = [[h - k, -h], [h, -h + k], [h, h - k], [h - k, h], [-h + k, h], [-h, h - k], [-h, -h + k], [-h + k, -h]];
  return local.map(([x, y]) => [pillar.p[0] + x * c - y * s, pillar.p[1] + x * s + y * c]);
}

/**
 * A pillar or post (from pipeline/structures.ts): a square column from the ground to
 * its top, plus, for one standing beside a deck, a cap beam reaching under the deck.
 */
export function addPillar(mb: MeshBuilder, pillar: Pillar, color: RGB, underside: RGB): number {
  const start = mb.triangleCount;
  const box = (ring: Point[], top: number, bottom: number) => {
    for (let k = 0; k < 4; k++) {
      const [a, b] = [ring[k], ring[(k + 1) % 4]];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      // Outward for a counter-clockwise ring: to the right of a -> b, in three.js (x, 0, -y).
      wall(mb, a, b, top, top, bottom, bottom, [(b[1] - a[1]) / len, 0, (b[0] - a[0]) / len], color);
    }
    if (bottom > 0) {
      const [a, b, c, d] = ring.map(([x, y]) => to3(x, y, bottom));
      facing(mb, a, b, c, DOWN, underside);
      facing(mb, a, c, d, DOWN, underside);
    }
  };
  box(pillarCorners(pillar), pillar.top, 0);
  const curb = pillarCurbCorners(pillar);
  if (curb) {
    // A shade lighter than the pillar, its sides and top.
    const light: RGB = [color[0] * 0.75 + 0.25 * 0.85, color[1] * 0.75 + 0.25 * 0.84, color[2] * 0.75 + 0.25 * 0.8];
    for (let k = 0; k < curb.length; k++) {
      const [a, b] = [curb[k], curb[(k + 1) % curb.length]];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      wall(mb, a, b, PILLAR_CURB.height, PILLAR_CURB.height, 0, 0, [(b[1] - a[1]) / len, 0, (b[0] - a[0]) / len], light);
    }
    const top = curb.map(([x, y]) => to3(x, y, PILLAR_CURB.height));
    for (let k = 1; k + 1 < top.length; k++) facing(mb, top[0], top[k], top[k + 1], UP, light);
  }
  if (pillar.cap) {
    // From the far side of the pillar to just past the point under the deck, pillar wide.
    const [dx, dy] = [pillar.cap[0] - pillar.p[0], pillar.cap[1] - pillar.p[1]];
    const len = Math.hypot(dx, dy) || 1;
    const [ux, uy] = [dx / len, dy / len];
    const [nx, ny] = [-uy * (pillar.size / 2), ux * (pillar.size / 2)];
    const [a, b]: Point[] = [
      [pillar.p[0] - ux * (pillar.size / 2), pillar.p[1] - uy * (pillar.size / 2)],
      [pillar.cap[0] + ux * (pillar.size / 2), pillar.cap[1] + uy * (pillar.size / 2)],
    ];
    const beam: Point[] = [[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]];
    box(beam, pillar.top, pillar.top - CAP_DEPTH);
  }
  return mb.triangleCount - start;
}

/** A triangle wound to face `n`. */
function facing(mb: MeshBuilder, a: Vec3, b: Vec3, c: Vec3, n: [number, number, number], color: RGB) {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const cross = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  if (cross[0] * n[0] + cross[1] * n[1] + cross[2] * n[2] >= 0) mb.triangle(a, b, c, n, color);
  else mb.triangle(a, c, b, n, color);
}

/** Quad from a to b (top edge) down to bottom heights, facing `n`. Wound to match n. */
function wall(mb: MeshBuilder, a: Point, b: Point, topA: number, topB: number, botA: number, botB: number, n: [number, number, number], color: RGB) {
  const a1 = to3(a[0], a[1], topA);
  const b1 = to3(b[0], b[1], topB);
  const a0 = to3(a[0], a[1], botA);
  const b0 = to3(b[0], b[1], botB);
  // Pick the winding that faces n (checked by tests).
  const ux = b0[0] - a0[0], uy = b0[1] - a0[1], uz = b0[2] - a0[2];
  const vx = b1[0] - a0[0], vy = b1[1] - a0[1], vz = b1[2] - a0[2];
  const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
  if (cx * n[0] + cy * n[1] + cz * n[2] >= 0) {
    mb.triangle(a0, b0, b1, n, color);
    mb.triangle(a0, b1, a1, n, color);
  } else {
    mb.triangle(a0, b1, b0, n, color);
    mb.triangle(a0, a1, b1, n, color);
  }
}

/**
 * From this height (m) up a ramp has side walls (down to the ground while it's low, like
 * a retaining wall): below it the road is just on the ground. Lower than this, there'd be
 * a gap under the road's edge a car could wedge itself into.
 */
export const DECK_SIDES_FROM = 0.3;
/**
 * Barriers on decks and ramps: they start where a ramp is `DECK_RAIL_FROM` up, with an end
 * block of `DECK_RAIL_END` of their height, and are whole by `DECK_RAIL_FULL`. For a car the
 * end is a wedge, pointed at the traffic, so it glances off.
 */
export const DECK_RAIL_FROM = 0.4;
export const DECK_RAIL_FULL = 0.52;
export const DECK_RAIL_END = 0.6;

/** The curb along the foot of a barrier, on the road's side: its width, height, how far its face leans back, and the length it grows in over where the barrier starts (m). */
export const DECK_CURB = { wide: 0.24, high: 0.13, slant: 0.07, grow: 2.4 };
/** How much of that curb there is at each point of a way (0 to 1), given with `withRailEnds`. */
export function curbGrowth(pts: Point[], zs: number[]): number[] {
  const at = [0];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const starts = at.filter((_, i) => Math.abs(zs[i] - DECK_RAIL_FROM) < 1e-3);
  return at.map((s, i) => (zs[i] < DECK_RAIL_FROM - 1e-3 ? 0 : Math.min(1, ...starts.map((e) => Math.abs(e - s) / DECK_CURB.grow))));
}

/** Barrier height on a deck at height z (m), for a full barrier `barrier` tall. */
export function railHeight(z: number, barrier: number): number {
  return barrier * Math.max(0, Math.min(1, (z - DECK_RAIL_FROM) / (DECK_RAIL_FULL - DECK_RAIL_FROM)));
}

/** The way with a point more where a barrier starts, and where it's whole. */
export function withRailEnds(pts: Point[], zs: number[]): { pts: Point[]; zs: number[] } {
  const out = { pts: [pts[0]], zs: [zs[0]] };
  for (let i = 1; i < pts.length; i++) {
    const [a, b, za, zb] = [pts[i - 1], pts[i], zs[i - 1], zs[i]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const cuts = [DECK_RAIL_FROM, DECK_RAIL_FULL].filter((h) => (h - za) * (h - zb) < 0).map((h) => ({ h, t: (h - za) / (zb - za) })).sort((x, y) => x.t - y.t);
    for (const { h, t } of cuts) {
      // Close to a point there is, that one does: a centimeter up or down.
      if (t * l < 0.25 && Math.abs(out.zs[out.zs.length - 1] - h) < 0.03) out.zs[out.zs.length - 1] = h;
      else if ((1 - t) * l >= 0.25) { out.pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); out.zs.push(h); }
      else if (Math.abs(zb - h) < 0.03) zs = zs.with(i, h);
      else { out.pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); out.zs.push(h); }
    }
    out.pts.push(b);
    out.zs.push(zs[i]);
  }
  return out;
}

/** The points just past each end of a deck piece, on the piece it continues into. */
export interface DeckJoin {
  before?: Point;
  after?: Point;
}

/**
 * Where a raised piece of road continues into exactly one other raised piece (OSM splits
 * flyovers into several ways), the point just past the joint on that other piece, per road
 * id. Mitring both ends to it makes their edges and barriers meet with no gap or step.
 */
export function deckJoins(roads: Road[]): Map<string, DeckJoin> {
  const ends = new Map<string, { road: Road; atStart: boolean; beyond: Point }[]>();
  for (const r of roads) {
    if (!r.z) continue;
    const { pts, zs } = dedupeWithZ(r.points, r.z);
    if (pts.length < 2) continue;
    const net = r.cls === 'path' ? 'w' : 'd';
    for (const atStart of [true, false]) {
      const i = atStart ? 0 : pts.length - 1;
      if (zs[i] < DECK_SIDES_FROM) continue;
      const key = `${net}${pts[i][0]},${pts[i][1]}`;
      const list = ends.get(key) ?? [];
      list.push({ road: r, atStart, beyond: pts[atStart ? 1 : pts.length - 2] });
      ends.set(key, list);
    }
  }
  const out = new Map<string, DeckJoin>();
  for (const list of ends.values()) {
    if (list.length !== 2) continue;
    const [a, b] = list;
    if (a.road === b.road) continue;
    for (const [self, other] of [[a, b], [b, a]]) {
      const join = out.get(self.road.id) ?? {};
      if (self.atStart) join.before = other.beyond;
      else join.after = other.beyond;
      out.set(self.road.id, join);
    }
  }
  return out;
}

/** Left and right edges of a deck piece, mitred at its ends to match the pieces it joins. */
export function deckEdges(pts: Point[], halfWidth: Half, join?: DeckJoin): { left: Point[]; right: Point[] } {
  const ext = [...(join?.before ? [join.before] : []), ...pts, ...(join?.after ? [join.after] : [])];
  const { left, right } = offsetPolyline(ext, halfWidth);
  if (left.length !== ext.length) return offsetPolyline(pts, halfWidth); // something deduped: no mitre
  const from = join?.before ? 1 : 0;
  return { left: left.slice(from, from + pts.length), right: right.slice(from, from + pts.length) };
}

/**
 * Concrete structure for a raised road: deck edges, underside and side barriers (pillars
 * are placed by the pipeline and drawn with `addPillar`). Only drawn where the road is
 * off the ground. Returns triangles added.
 */
export function addDeckStructure(mb: MeshBuilder, points: Point[], width: number, z: number[], style: DeckStyle, join?: DeckJoin): number {
  const { pts, zs } = dedupeWithZ(points, z);
  const { left, right } = deckEdges(pts, width / 2, join);
  const start = mb.triangleCount;

  for (let i = 0; i < left.length - 1; i++) {
    const za = zs[i];
    const zb = zs[i + 1];
    if (Math.max(za, zb) < DECK_SIDES_FROM) continue;
    const ba = Math.max(0, za - style.depth);
    const bb = Math.max(0, zb - style.depth);
    const dx = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dx, dy) || 1;
    const nl: [number, number, number] = [-dy / len, 0, -dx / len]; // left in map -> three (x, 0, -y)
    const nr: [number, number, number] = [dy / len, 0, dx / len];

    // Deck edges and underside.
    wall(mb, left[i], left[i + 1], za, zb, ba, bb, nl, style.color);
    wall(mb, right[i], right[i + 1], za, zb, ba, bb, nr, style.color);
    if (ba > 0 || bb > 0) {
      const l0 = to3(left[i][0], left[i][1], ba);
      const r0 = to3(right[i][0], right[i][1], ba);
      const l1 = to3(left[i + 1][0], left[i + 1][1], bb);
      const r1 = to3(right[i + 1][0], right[i + 1][1], bb);
      mb.triangle(r0, l1, r1, DOWN, style.underside);
      mb.triangle(r0, l0, l1, DOWN, style.underside);
    }

    // Barriers, both faces, growing in from where the ramp is a meter up.
    const [ha, hb] = [railHeight(za, style.barrier), railHeight(zb, style.barrier)];
    if (ha > 0 || hb > 0) {
      const inl: [number, number, number] = [-nl[0], 0, -nl[2]];
      const inr: [number, number, number] = [-nr[0], 0, -nr[2]];
      wall(mb, left[i], left[i + 1], za + ha, zb + hb, za, zb, nl, style.color);
      wall(mb, left[i], left[i + 1], za + ha, zb + hb, za, zb, inl, style.color);
      wall(mb, right[i], right[i + 1], za + ha, zb + hb, za, zb, nr, style.color);
      wall(mb, right[i], right[i + 1], za + ha, zb + hb, za, zb, inr, style.color);
    }
  }

  return mb.triangleCount - start;
}

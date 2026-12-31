/** The land inside the playable area lies level with the sidewalk, and nothing lies over anything else; the curb is lowered where people and cars come up. */
import type { Area, Crossing, Point } from '../../src/map/types';
import { dist, type P } from '../../src/geometry/line';
import { RAMP } from '../../src/geometry/ramps';
import { group, pieces } from './lay';
import { area, both, grow, minus, union, type Rings } from './surface';

/** What lies on top reaches this far (m) over what's beside it, so no gap shows. */
const LAP = 0.14;
const RANK: Record<Area['kind'], number> = { parking: 0, plaza: 1, park: 2, water: 3, landuse: 4 };
const cm = (n: number) => Math.round(n * 100) / 100;
const points = (l: P[]) => l.map(([x, y]): Point => [cm(x), cm(y)]);
const foot = (rings: P[][]): Rings => union(rings.map((r, i) => (area([r]) > 0 === (i === 0) ? r : [...r].reverse())));

type Box = [number, number, number, number];
const box4 = (r: Rings): Box => { const b: Box = [Infinity, Infinity, -Infinity, -Infinity]; for (const q of r) for (const [x, y] of q) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); } return b; };
/** Shapes in squares, to cut against only what's near. */
class Near {
  private readonly all: { r: Rings; b: Box }[] = [];
  constructor(r: Rings = [], size = 80) { for (const q of pieces(r, size)) this.add(q); }
  add(r: Rings) { if (r.length) this.all.push({ r, b: box4(r) }); }
  at(r: Rings, room = 1): Rings { const b = box4(r); return this.all.filter((e) => e.b[0] < b[2] + room && e.b[2] > b[0] - room && e.b[1] < b[3] + room && e.b[3] > b[1] - room).flatMap((e) => e.r); }
}

/** `streets`: asphalt, sidewalks and whatever else is no land. `top`: the ways through the parks. Gives the areas cut to fit, and the bare ground left between them. */
export function levelLand(areas: Area[], region: Rings, streets: Rings, top: Rings): { areas: Area[]; ground: Rings } {
  const free = minus(region, grow(streets, -LAP));
  const open = new Near(free, 160);
  const out: Area[] = [];
  const over = new Near();
  for (const q of group(top)) over.add(q);
  const inners: Rings = [...top];
  const size = new Map(areas.map((a) => [a, a.rings[0]?.length ? area(foot(a.rings)) : 0]));
  for (const a of [...areas].sort((x, y) => RANK[x.kind] - RANK[y.kind] || size.get(x)! - size.get(y)! || x.id.localeCompare(y.id))) {
    if (!a.rings[0]?.length) continue;
    const all = foot(a.rings);
    const inner = both(all, union(open.at(all)));
    if (area(inner) < 1) { if (area(both(all, region)) < 1) out.push(a); continue; }
    const rest = group(minus(all, region)).filter((q) => area(q) > 2);
    rest.forEach((q, i) => out.push({ ...a, id: `${a.id}~out${i || ''}`, rings: q.map(points) }));
    group(minus(inner, grow(union(over.at(inner)), -LAP))).filter((q) => area(q) > 1).forEach((q, i) => out.push({ ...a, id: i ? `${a.id}~l${i}` : a.id, level: true, rings: q.map(points) }));
    over.add(inner);
    inners.push(...inner);
  }
  return { areas: out, ground: minus(free, grow(union(inners), -LAP)) };
}

/** The land that lies level with the sidewalks, less a shape. */
export function cutLand(areas: Area[], shape: Rings): Area[] {
  return areas.flatMap((a) => {
    if (!a.level) return [a];
    const own = foot(a.rings);
    if (area(both(own, shape)) < 0.01) return [a];
    return group(minus(own, shape)).filter((q) => area(q) > 1).map((q, i) => ({ ...a, id: i ? `${a.id}~j${i}` : a.id, rings: q.map(points) }));
  });
}

/** Bare ground so narrow (m) that it's only a line along the sidewalk becomes sidewalk. */
const SLIVER = 1.4;
export function splitSlivers(ground: Rings, walk: Rings): { ground: Rings; walk: Rings } {
  const wide = grow(grow(ground, -SLIVER / 2), SLIVER / 2 + 0.02);
  const beside = new Near(walk);
  // Only what runs along the sidewalk, not a seam in the land that ends at one, nor the tip of a corner.
  const thin = group(minus(ground, wide)).filter((q) => area(q) > 0.05).flatMap((q) => {
    const side = grow(union(beside.at(q, 2)), 0.15);
    const along = both(q, grow(side, SLIVER));
    return group(along).filter((e) => { if (area(e) < 2.5) return false; const touch = area(both(grow(e, 0.02), side)); return touch > 0.02 && touch > 0.08 * area(e); }).flat();
  });
  const all = group(thin.length ? union(walk, grow(thin, 0.02)) : walk);
  const bare = thin.length ? minus(ground, grow(thin, -0.02)) : ground;
  // Bits of sidewalk that belong to none are ground.
  const lone = all.filter((q) => area(q) < 6).flat();
  return { ground: lone.length ? union(bare, grow(lone, 0.02)) : bare, walk: all.filter((q) => area(q) >= 6).flat() };
}

/** A ramp at both ends of every crossing on the ground and in front of every opening, square to the curb. */
export function placeRamps(asphalt: Rings, crossings: Crossing[], doors: P[]): number[][] {
  const cell = 10;
  const grid = new Map<string, [P, P][]>();
  for (const q of asphalt) q.forEach((a, i) => {
    const b = q[(i + 1) % q.length];
    const n = Math.max(1, Math.ceil(dist(a, b) / 5));
    const keys = new Set(Array.from({ length: n + 1 }, (_, k) => `${Math.floor((a[0] + ((b[0] - a[0]) * k) / n) / cell)},${Math.floor((a[1] + ((b[1] - a[1]) * k) / n) / cell)}`));
    for (const k of keys) { const l = grid.get(k); if (l) l.push([a, b]); else grid.set(k, [[a, b]]); }
  });
  const nearest = (p: P, reach: number): { p: P; rot: number } | null => {
    let best: { p: P; rot: number; d: number } | null = null;
    const r = Math.ceil(reach / cell);
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (const [a, b] of grid.get(`${Math.floor(p[0] / cell) + i},${Math.floor(p[1] / cell) + j}`) ?? []) {
      const l = dist(a, b) || 1;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l ** 2));
      const q: P = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const d = dist(p, q);
      // Asphalt on the left: the sidewalk is on the right.
      if (d <= reach && (!best || d < best.d)) best = { p: q, d, rot: Math.atan2(-(b[0] - a[0]), b[1] - a[1]) };
    }
    return best;
  };
  const out: number[][] = [];
  const add = (at: { p: P; rot: number } | null, half: number) => { if (at && !out.some((r) => dist([r[0], r[1]], at.p) < 1.5 && Math.cos(r[2] - at.rot) > 0.7)) out.push([cm(at.p[0]), cm(at.p[1]), Math.round(at.rot * 1000) / 1000, half]); };
  for (const c of crossings) if (Math.abs(c.z) < 0.1) for (const side of [1, -1]) add(nearest([c.c[0] - c.dir[1] * c.half * side, c.c[1] + c.dir[0] * c.half * side], 2.5), cm(c.w / 2));
  for (const d of doors) add(nearest(d, 14), 2.2);
  return joinRamps(out);
}

/** Ramps that would run into each other as one: side by side the two become a wide one, across a narrow island they lie straight behind each other. */
export function joinRamps(list: number[][]): number[][] {
  const ramps = list.map((r) => [...r]);
  for (let i = 0; i < ramps.length; i++) for (let j = i + 1; j < ramps.length; j++) {
    const [a, b] = [ramps[i], ramps[j]];
    if (Math.abs(a[0] - b[0]) > 12 || Math.abs(a[1] - b[1]) > 12) continue;
    const facing = Math.cos(a[2] - b[2]);
    const [c, s] = [Math.cos(a[2]), Math.sin(a[2])];
    // From the first one: into its sidewalk, and along its curb.
    const [deep, side] = [(b[0] - a[0]) * c + (b[1] - a[1]) * s, (b[1] - a[1]) * c - (b[0] - a[0]) * s];
    const [lo, hi] = [Math.min(-a[3], side - b[3]), Math.max(a[3], side + b[3])];
    if (hi - lo > (a[3] + b[3]) * 2 + (facing > 0 ? 2 * RAMP.side : -0.2)) continue;
    const half = (hi - lo) / 2;
    if (facing > 0.95 && Math.abs(deep) < 0.7) { ramps[i] = [cm(a[0] - s * ((lo + hi) / 2) + (c * deep) / 2), cm(a[1] + c * ((lo + hi) / 2) + (s * deep) / 2), a[2], cm(half)]; ramps.splice(j, 1); j = i; }
    else if (facing < -0.95 && deep > 0.5 && deep < 2 * RAMP.deep + 0.6 && Math.abs(side) > 0.02) {
      const m = (lo + hi) / 2;
      ramps[i] = [cm(a[0] - s * m), cm(a[1] + c * m), a[2], cm(half)];
      ramps[j] = [cm(b[0] - s * (m - side)), cm(b[1] + c * (m - side)), b[2], cm(half)];
    }
  }
  return ramps;
}

/** The sidewalk without the ramps, and the ramps cut where their height changes. */
export function cutRamps(walk: Rings, ramps: number[][]): { walk: Rings; slopes: Rings[] } {
  const box = ([x, y, rot, half]: number[], d0: number, d1: number, w0: number, w1: number): Rings => { void half; const at = (d: number, w: number): P => [x + Math.cos(rot) * d - Math.sin(rot) * w, y + Math.sin(rot) * d + Math.cos(rot) * w]; return [[at(d0, w0), at(d1, w0), at(d1, w1), at(d0, w1)]]; };
  const slopes: Rings[] = [];
  let left = walk;
  const zones: Rings = [];
  const near = new Near(walk);
  for (const r of ramps) {
    const [h, s] = [r[3], r[3] + RAMP.side];
    const zone = box(r, -1, RAMP.deep, -s, s);
    const here = union(near.at(zone));
    const taken = zones.filter((q) => dist(q[0], zone[0][0]) < 20);
    for (const [w0, w1] of [[-s, -h], [-h, h], [h, s]]) for (const [d0, d1] of [[-1, 0], [0, RAMP.deep / 2], [RAMP.deep / 2, RAMP.deep]]) {
      const bit = minus(both(here, box(r, d0, d1, w0, w1)), taken);
      slopes.push(...group(bit).filter((q) => area(q) > 0.002));
    }
    zones.push(zone[0]);
  }
  left = minus(left, union(zones));
  return { walk: left, slopes };
}

/**
 * The islands in the roads are planted: medians, the triangles between two roads and the strips beside
 * C5 are grass from one end to the other, with the same narrow curb left all the way round, as they
 * are on the real C5 and round Market! Market!. Only where people cross is there paving across.
 *
 * An island is a piece of land with streets all round and nothing built on it.
 */
import { convexHull } from '../../src/geometry/polygon';
import { area, both, cutLines, group2, grow, minus, union, type Rings } from './surface';
import type { P } from '../../src/geometry/line';

export const GREEN = {
  /** The border (m): from the asphalt to the grass, the curb's face and top. */
  border: 0.36,
  /** Islands up to this wide (m) are planted; those beside C5 may be wider. */
  wide: 13.5, wideC5: 27,
  /** So much of its outline lies along a road: a sidewalk in front of houses isn't an island. */
  along: 0.72,
  /** Nothing smaller (m2), and no strip narrower than twice this (m). */
  least: 1.5, thin: 0.22,
  /** The paving across at a crossing: how far in from the curb, and how much wider than the crossing's ramp on each side. */
  across: 14, beside: 0.95,
  /** Only so far in where the grass is wider than that and no path goes on. */
  landing: 2.8,
  /** Kept paved round a waiting shed or a stall (m). */
  shed: 3.4,
};

export interface Greens { /** What's planted. */ grass: Rings; /** The whole islands. */ islands: Rings; /** Walls that stood round one of them. */ walls: string[]; /** Bits of footpath out there that lead nowhere. */ stray: Rings; /** Where people walk across them. */ across: Rings }

export function greens(o: { land: Rings; paths: Rings; asphalt: Rings; built: Rings; walls: { id: string; points: P[] }[]; /** Grass on the map. */ mapped: Rings; lawns: Rings; region: Rings; ramps: number[][]; sheds: P[]; c5: Rings; cut: Rings }): Greens {
  const disc = (p: P, r: number): P[] => Array.from({ length: 16 }, (_, i): P => [p[0] + r * Math.cos((i / 16) * 2 * Math.PI), p[1] + r * Math.sin((i / 16) * 2 * Math.PI)]);
  const near = (q: Rings, list: P[], r: number) => { const g = grow(q, r); return list.some((p) => { let on = false; for (const ring of g) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [a, b] = [ring[i], ring[j]]; if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) on = !on; } return on; }); };
  // Whole pieces of land: paving, bare ground and footpaths together.
  const long = (l: P[]) => l.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0);
  const roads = union(grow(o.asphalt, 0.6), grow(o.cut, 0.6));
  const gone: string[] = [];
  const pieces = group2(grow(union(union(o.land, o.paths), o.mapped), 0.04)).filter((q) => {
    if (area(q) < GREEN.least || both(q, o.region).length === 0) return false;
    const rim = q.map((r) => [...r, r[0]]);
    if (cutLines(rim, roads, true).reduce((s, l) => s + long(l), 0) < GREEN.along * rim.reduce((s, l) => s + long(l), 0)) return false;
    const byC5 = both(q, o.c5).length > 0;
    // Grass on the map as well, with streets all round: a roundabout's middle, the ground inside a loop of ramps.
    const meadow = area(both(q, o.mapped)) > area(q) * 0.5;
    if (!meadow && grow(q, -(byC5 ? GREEN.wideC5 : GREEN.wide) / 2).length) return false;
    if (Math.abs(area(both(q, o.built))) > 2 || Math.abs(area(both(q, o.lawns))) > 4) return false;
    // A walled lot isn't an island.
    const round = o.walls.filter((w) => near(q, w.points, 0.5));
    if (round.length && !meadow) return false;
    gone.push(...round.map((w) => w.id));
    return true;
  });
  const islands = pieces.flat();
  // Where people cross: paving from the ramp in.
  const strip = ([x, y, rot, half]: number[], to = GREEN.across): P[] => { const [c, s] = [Math.cos(rot), Math.sin(rot)]; const w = half + GREEN.beside; return ([[-0.6, -w], [to, -w], [to, w], [-0.6, w]] as P[]).map(([d, e]): P => [x + c * d - s * e, y + s * d + c * e]); };
  // Two ramps across from each other make one piece of it, with straight sides.
  const facing = o.ramps.flatMap((a, i) => o.ramps.slice(i + 1).flatMap((b) => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    if (Math.hypot(dx, dy) > GREEN.across || Math.cos(a[2] - b[2]) > -0.8 || Math.abs(dy * Math.cos(a[2]) - dx * Math.sin(a[2])) > 2 || dx * Math.cos(a[2]) + dy * Math.sin(a[2]) < 0) return [];
    const near4 = (r: number[], to: number): P[] => { const [c, s] = [Math.cos(r[2]), Math.sin(r[2])]; const w = r[3] + GREEN.beside; return ([[-0.6, -w], [to, -w], [to, w], [-0.6, w]] as P[]).map(([d, e]): P => [r[0] + c * d - s * e, r[1] + s * d + c * e]); };
    const ring = convexHull([...near4(a, 0.1), ...near4(b, 0.1)]) as P[];
    return [{ pair: [a, b], ring: area([ring]) < 0 ? [...ring].reverse() : ring }];
  }));
  const paired = new Set(facing.flatMap((f) => f.pair));
  const across: Rings = union([...facing.map((f) => f.ring), ...o.ramps.filter((r) => !paired.has(r)).map((r) => { const beyond = minus([strip(r)], [strip(r, GREEN.landing)]); return area(both(beyond, islands)) > area(beyond) * 0.93 ? strip(r, GREEN.landing) : strip(r); })]);
  const stray = group2(o.paths).filter((q) => area(q) < 60 && area(both(q, islands)) > area(q) * 0.9 && !both(q, across).length).flat();
  // A footpath over the same crossing goes with it: no steps in the edge.
  const aside = (q: Rings) => grow(grow(minus(q, grow(across, 1)), -0.25), 0.25);
  const keep = union(union(across, aside(grow(stray.length ? minus(o.paths, grow(stray, 0.05)) : o.paths, 0.3))), union(o.sheds.map((p) => disc(p, GREEN.shed))));
  // Straight on over the edge of C5's cut, where its own grass goes on: no round corners there.
  const on = union(islands, both(grow(islands, 2.5), o.cut));
  const room = minus(minus(on, grow(o.asphalt, GREEN.border, 0.006)), keep);
  const grass = both(grow(grow(room, -GREEN.thin, 0.006), GREEN.thin, 0.006), islands);
  return { grass: group2(grass).filter((q) => area(q) > GREEN.least).flat(), islands, walls: gone, stray, across: both(across, islands) };
}

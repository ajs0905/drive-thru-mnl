import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { distanceToSegment, pointInRing } from '../src/geometry/polygon';
import { unpack } from '../src/map/streets';
import type { MapData, Point } from '../src/map/types';

const map = JSON.parse(readFileSync('public/data/bgc.json', 'utf8')) as MapData;
const shapes = (list: number[][][]) => list.map((q) => { const rings = q.map((r) => unpack(r) as Point[]); const [xs, ys] = [rings[0].map((p) => p[0]), rings[0].map((p) => p[1])]; return { rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }; });
const within = (list: ReturnType<typeof shapes>) => (p: Point) => list.some(({ rings, box }) => p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3] && pointInRing(p, rings[0]) && !rings.slice(1).some((h) => pointInRing(p, h)));

describe('grass on the medians and islands', () => {
  const green = shapes(map.streets!.green!);
  const on = within(green);

  it('is there, from end to end of the long ones', () => {
    expect(green.length).toBeGreaterThan(100);
    // Beside the Market! Market! lot, along the service road, 26th Street's median, the roundabout, inside the ramps at Kalayaan.
    for (const p of [[802, -300], [806, -275], [403.5, -995], [545, -468], [596, -212], [1075, 20]] as Point[]) expect(on(p), p.join()).toBe(true);
  });

  it('never reaches over the asphalt', () => {
    const asphalt = within([...shapes(map.streets!.main), ...shapes(map.streets!.side)]);
    for (const { rings } of green) for (const r of rings) for (const p of r) expect(asphalt(p), p.join()).toBe(false);
  });

  it('leaves the paving free where people cross', () => {
    for (const [x, y, rot] of map.streets!.ramps!) expect(on([x + Math.cos(rot) * 1.2, y + Math.sin(rot) * 1.2]), `${x}, ${y}`).toBe(false);
  });

  it('has no bins, pots or hydrants on it', () => {
    expect((map.dressing ?? []).filter((d) => ['bin', 'planter', 'hydrant'].includes(d.k) && on(d.p))).toHaveLength(0);
  });

  it('has a line all the way round, end to end, on every one C5 runs along', () => {
    const rings = map.streets!.rings!.map((r) => unpack(r.p) as Point[]);
    expect(rings.length).toBeGreaterThan(15);
    const ends = rings.flatMap((r) => (Math.hypot(r[0][0] - r[r.length - 1][0], r[0][1] - r[r.length - 1][1]) < 0.05 ? [] : [r[0], r[r.length - 1]]));
    const cut = map.terrain!.outline!;
    const nearCut = (p: Point) => pointInRing(p, cut) || cut.some((q, i) => distanceToSegment(p, q, cut[(i + 1) % cut.length]) < 3);
    const low = (p: Point) => map.roads.some((r) => r.part && r.z?.some((z, i) => z > 0.1 && Math.hypot(r.points[i][0] - p[0], r.points[i][1] - p[1]) < 60));
    // An open end meets the next one's, or lies at C5's cut, where a flyover starts, at a crossing or at the edge of the map.
    const loose = ends.filter((p) => !ends.some((q) => q !== p && Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.6) && !nearCut(p) && !low(p) && !map.crossings.some((c) => Math.hypot(c.c[0] - p[0], c.c[1] - p[1]) < c.half + 5) && p[1] > -1005);
    // (In front of the wedge at 26th Street the painted triangle is the line.)
    expect(loose.filter((p) => Math.hypot(p[0] - 659, p[1] + 560) > 3)).toEqual([]);
  });
});

/** The painted triangles where ramps leave and join, on the real map. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { auditRoads } from '../pipeline/roads/audit';
import { dist, headingOf, Line, turnOf, type P } from '../src/geometry/line';
import { unpack } from '../src/map/streets';
import type { MapData } from '../src/map/types';

const map = JSON.parse(readFileSync('public/data/bgc.json', 'utf8')) as MapData;
const paint = map.streets!.paint!.map((l) => ({ ...l, p: unpack(l.p) as P[] }));
const hatch = map.streets!.hatch!.map((h) => unpack(h.slice(0, 8)) as P[]);
const solid = paint.filter((l) => !l.n);

/** Each triangle's two border lines; `single`: a ramp's edge line that goes on to an island. */
const pairs: [P[], P[]][] = [];
const single: P[][] = [];
/** The line that goes on from a triangle's point before it breaks into dashes. */
const on: P[][] = [];
for (let i = 0; i < solid.length; i++) {
  const [l, m] = [solid[i].p, solid[i + 1]?.p];
  if (m && dist(l.at(-1)!, m.at(-1)!) < 0.35) { pairs.push([l, m]); i++; } else if (pairs.length && dist(l[0], pairs.at(-1)![0].at(-1)!) < 1.2) on.push(l); else single.push(l);
}
const nearest = (l: P[], q: P) => { const e = new Line(l); return dist(e.point(e.find(q).s), q); };

describe('gores', () => {
  it('two border lines each, that meet in a point; only few ramps have just a line to an island', () => {
    expect(pairs.length).toBeGreaterThan(10);
    expect(single.length).toBeLessThan(4);
    const edges = map.streets!.edge.map((l) => unpack(l) as P[]);
    for (const l of single) expect(Math.min(...edges.map((e) => nearest(e, l.at(-1)!)))).toBeLessThan(1.5);
  });

  it('closes in all the way to the point, filled with stripes from the island on', () => {
    let striped = 0;
    for (const [l, m] of pairs) {
      const tip = l.at(-1)!;
      // Two arms each, cut once more where the asphalt starts to rise.
      const own = hatch.filter((h) => dist(h[0], tip) < 24 && Math.min(nearest(l, h[0]), nearest(m, h[0])) < 2.2);
      if (own.length) striped++;
      // About eight V's, none so many that they run into each other.
      expect(own.length).toBeLessThan(12 * 6 + 1);
      const line = new Line(m);
      const gap = (back: number) => nearest(l, line.point(line.long - back));
      expect(gap(10)).toBeGreaterThan(gap(6));
      expect(gap(6)).toBeGreaterThan(gap(3));
    }
    expect(striped).toBe(pairs.length);
  });

  it('stripes all as thick as each other', () => {
    for (const [a, b, c] of hatch) { const h = headingOf(a, b); const thick = Math.abs((c[0] - b[0]) * Math.sin(h) - (c[1] - b[1]) * Math.cos(h)); if (dist(a, b) > 0.4) { expect(thick).toBeGreaterThan(0.24); expect(thick).toBeLessThan(0.36); } }
  });

  it('past the point there are only dashes', () => {
    expect(on.length).toBe(0);
    const dashed = paint.filter((l) => l.n);
    const close = pairs.filter(([l]) => dashed.some((d) => Math.min(dist(d.p[0], l.at(-1)!), dist(d.p.at(-1)!, l.at(-1)!)) < 3));
    expect(close.length).toBeGreaterThan(8);
  });

  it('no other line runs right beside a border or the dashes', () => {
    const s = map.streets!;
    const lines = s.lines.map((l) => new Line(unpack(l.p) as P[]));
    const spots = new Map<string, P[]>();
    const add = (p: P) => { const k = `${Math.floor(p[0])},${Math.floor(p[1])}`; (spots.get(k) ?? spots.set(k, []).get(k)!).push(p); };
    for (const [i, o, a, b] of s.runs) for (let e = a; e <= b; e += 0.5) add(lines[i].point(e, o));
    for (const l of s.edge) { const e = new Line(unpack(l) as P[]); for (let k = 0; k <= e.long; k += 0.5) add(e.point(k)); }
    for (const { p } of paint) {
      const e = new Line(p);
      let close = 0;
      for (let k = 0; k <= e.long; k += 0.5) {
        const q = e.point(k);
        const by = [-1, 0, 1].some((x) => [-1, 0, 1].some((y) => (spots.get(`${Math.floor(q[0]) + x},${Math.floor(q[1]) + y}`) ?? []).some((w) => dist(w, q) < 0.7)));
        if (by) close += 0.5;
      }
      // Only where it begins on the line it goes on from, at either end.
      expect(close, `beside another line near ${p[0]}`).toBeLessThan(3.6);
    }
  });

  it('the asphalt beside a ramp comes up to its edge without a step', () => {
    expect(map.streets!.aprons!.length).toBeGreaterThan(5);
    for (const e of map.streets!.aprons!) {
      expect(e.z).toHaveLength(unpack(e.a).length);
      expect(e.z[0]).toBeLessThan(0.02);
      expect(e.z.at(-1)!).toBeLessThan(0.03);
      expect(Math.max(...e.z)).toBeLessThan(0.5);
    }
  });

  it('follow the road without corners', () => {
    for (const { p } of paint) for (let i = 2; i < p.length; i++) if (dist(p[i - 2], p[i - 1]) > 0.5 && dist(p[i - 1], p[i]) > 0.5) expect(Math.abs(turnOf(headingOf(p[i - 2], p[i - 1]), headingOf(p[i - 1], p[i])))).toBeLessThan(0.2);
  });

  it('stripes at about 45 degrees to the lines beside them, pointing at the tip', () => {
    for (const [a, b] of hatch) {
      const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const line = solid.map((l) => ({ l, i: l.p.reduce((n, q, k) => (dist(q, m) < dist(l.p[n], m) ? k : n), 0) })).sort((x, y) => dist(x.l.p[x.i], m) - dist(y.l.p[y.i], m))[0];
      const k = Math.min(line.i, line.l.p.length - 2);
      // Lines run from the nose to the tip, a stripe from its point back to the line.
      const t = Math.abs(turnOf(headingOf(line.l.p[k], line.l.p[k + 1]), headingOf(b, a)));
      expect(t).toBeGreaterThan(0.45);
      expect(t).toBeLessThan(1.15);
    }
  });

  it('past the point one line in dashes shorter and closer than the lanes have', () => {
    const dashed = paint.filter((l) => l.n);
    expect(dashed.length).toBeGreaterThan(8);
    for (const l of dashed) { const long = l.p.reduce((s, q, i) => (i ? s + dist(q, l.p[i - 1]) : 0), 0); expect(long / l.n).toBeGreaterThan(2.5); expect(long / l.n).toBeLessThan(5); }
  });

  it('nothing doubled, nothing on a curb or a crossing', () => {
    const bad = auditRoads(map).filter((f) => f.check === 'two lines side by side' || f.check.startsWith('gore stripe'));
    expect(bad).toEqual([]);
  }, 120_000);

  it('no curb, island, wall or block stands in a lane, anywhere', () => {
    expect(auditRoads(map).filter((f) => f.check === 'something inside a lane').map((f) => `${f.at}: ${f.note}`)).toEqual([]);
  }, 180_000);
});

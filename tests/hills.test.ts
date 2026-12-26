import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { HillGrid, MapData } from '../src/map/types';
import { decksOf } from '../src/geometry/parkingDecks';
import { hill, hillAt, hillPull, levelFloor, setHills } from '../src/geometry/hills';
import { MeshBuilder, to3 } from '../src/geometry/meshBuilder';

const map = JSON.parse(readFileSync('public/data/bgc.json', 'utf8')) as MapData;
/** A plain slope: up by `east` and `north` for every meter. */
const slope = (east: number, north: number): HillGrid => {
  const [s, n] = [20, 41];
  const at = (i: number, j: number) => Math.round((i * s * east + j * s * north) * 100);
  return { x0: -400, y0: -400, s, nx: n, ny: n, h: Array.from({ length: n * n }, (_, k) => { const [i, j] = [k % n, Math.floor(k / n)]; return i > 1 ? at(i, j) - 2 * at(i - 1, j) + at(i - 2, j) : i ? at(1, j) - at(0, j) : at(0, j); }) };
};
afterEach(() => setHills());

describe('the hills', () => {
  it('are flat without any, and level again far outside the city', () => {
    expect(hillAt(10, 20)).toBe(0);
    setHills(slope(0.05, 0));
    expect(hillAt(5000, 0)).toBe(0);
  });

  it('gives the height and the slope of a plain slope, and `k` of it when asked', () => {
    setHills(slope(0.05, -0.02));
    expect(hillAt(100, 60) - hillAt(0, 0)).toBeCloseTo(100 * 0.05 - 60 * 0.02, 1);
    const at = hill(37, -51);
    expect(at.east).toBeCloseTo(0.05, 3);
    expect(at.north).toBeCloseTo(-0.02, 3);
    expect(at.h).toBeCloseTo(hillAt(37, -51), 5);
    const h = hillAt(37, -51);
    setHills(slope(0.05, -0.02), 0.5);
    expect(hillAt(37, -51)).toBeCloseTo(h / 2, 2);
  });

  it('pulls a car down the slope, and lightens it over a crest', () => {
    setHills(slope(0.1, 0));
    expect(hillPull(0, 0, 0, 0).east).toBeCloseTo(-0.981, 2);
    expect(hillPull(0, 0, 20, 0).away).toBeCloseTo(0, 1);
    // On the real ground somewhere a car at 100 km/h goes over a crest and through a dip.
    setHills(map.hills);
    const felt = map.roads.filter((r) => r.cls === 'major' && !r.scenery).map((r) => hillPull(r.points[0][0], r.points[0][1], 28, 0).away);
    expect(Math.max(...felt)).toBeGreaterThan(0.3);
    expect(Math.min(...felt)).toBeLessThan(-0.3);
    expect(Math.max(...felt.map(Math.abs))).toBeLessThan(4);
  });

  it('keeps the streets drivable: a tenth of them steeper than 5%, none past 22%, and the car parks level', () => {
    setHills(map.hills);
    let [all, steep, most] = [0, 0, 0];
    for (const r of map.roads) {
      if (r.cls === 'path' || r.scenery) continue;
      for (let i = 1; i < r.points.length; i++) {
        const [a, b] = [r.points[i - 1], r.points[i]];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < 4) continue;
        const g = Math.abs(hillAt(b[0], b[1]) - hillAt(a[0], a[1])) / l;
        all += l;
        if (g > 0.05) steep += l;
        most = Math.max(most, g);
      }
    }
    expect(steep / all).toBeGreaterThan(0.1);
    expect(most).toBeLessThan(0.22);
    for (const d of decksOf(map)) {
      const h = d.ring.map((p) => hillAt(p[0], p[1]));
      expect(Math.max(...h) - Math.min(...h)).toBeLessThan(0.2);
    }
  });

  it('is level from curb to curb: 95 of 100 spots on the streets lean under 2.5%', () => {
    setHills(map.hills);
    const lean: number[] = [];
    for (const r of map.roads) {
      if (r.cls === 'path' || r.cls === 'service' || r.scenery) continue;
      for (let i = 1; i < r.points.length; i++) {
        const [a, b] = [r.points[i - 1], r.points[i]];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let d = 2.5; d < l; d += 5) {
          const [x, y] = [a[0] + ((b[0] - a[0]) * d) / l, a[1] + ((b[1] - a[1]) * d) / l];
          const [ox, oy] = [(-(b[1] - a[1]) / l) * r.w * 0.4, ((b[0] - a[0]) / l) * r.w * 0.4];
          lean.push(Math.abs(hillAt(x + ox, y + oy) - hillAt(x - ox, y - oy)) / (r.w * 0.8));
        }
      }
    }
    lean.sort((p, q) => p - q);
    expect(lean.length).toBeGreaterThan(5000);
    expect(lean[Math.floor(lean.length * 0.5)]).toBeLessThan(0.005);
    expect(lean[Math.floor(lean.length * 0.95)]).toBeLessThan(0.025);
  });

  it('stands a building level, nearer its high side, with a foot down to the low one', () => {
    setHills(slope(0.1, 0));
    const f = levelFloor([[0, 0], [20, 0], [20, 10], [0, 10]]);
    expect(f.y).toBeCloseTo(hillAt(0, 0) + 1.4, 1);
    expect(f.drop).toBeCloseTo(1.4, 1);
  });

  it('lays a long triangle over the ground, never straying more than it may', () => {
    setHills(map.hills);
    const mb = new MeshBuilder({ hills: 0.02 });
    mb.triangle(to3(-600, -700, 0), to3(-400, -700, 0), to3(-400, -400, 0), [0, 1, 0], [1, 1, 1]);
    const { position: p, normal: n } = mb.build();
    expect(mb.triangleCount).toBeGreaterThan(20);
    let [off, area] = [0, 0];
    for (let i = 0; i < p.length; i += 9) {
      const mid = (k: number) => (p[i + k] + p[i + 3 + k]) / 2;
      off = Math.max(off, Math.abs(mid(1) - hillAt(mid(0), -mid(2))));
      area += Math.abs((p[i + 3] - p[i]) * (p[i + 8] - p[i + 2]) - (p[i + 6] - p[i]) * (p[i + 5] - p[i + 2])) / 2;
      expect(Math.hypot(n[i], n[i + 1], n[i + 2])).toBeCloseTo(1, 4);
    }
    expect(off).toBeLessThan(0.03);
    expect(area).toBeCloseTo((200 * 300) / 2, -1);
  });
});

import { describe, expect, it } from 'vitest';
import bgcRaw from '../../public/data/bgc.json?raw';
import type { MapData } from '../map/types';
import { unpack } from '../map/streets';
import { decksOf } from './parkingDecks';
import { pointInRing } from './polygon';
import { addLand, LAND } from './land';
import { Line } from './line';

type V = [number, number, number];
const map = JSON.parse(bgcRaw) as MapData;

describe('the raised land', () => {
  const tris: [V, V, V][] = [];
  addLand((a, b, c) => tris.push([a, b, c]), map);
  it('is made of triangles that face up, from the street to the sidewalk', () => {
    expect(tris.length).toBeGreaterThan(50000);
    let [lo, hi, down] = [Infinity, -Infinity, 0];
    for (const [a, b, c] of tris) {
      for (const v of [a, b, c]) { lo = Math.min(lo, v[1]); hi = Math.max(hi, v[1]); }
      if ((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]) < 0) down++;
    }
    expect(down).toBe(0);
    expect(lo).toBeCloseTo(0.19);
    expect(hi - 0.2).toBeCloseTo(LAND.rise);
  });
  it('leaves the middle of the streets and the floors of the parking buildings alone', () => {
    const high = tris.filter((t) => t.every((v) => v[1] > 0.3)).map((t) => t.map((v): [number, number] => [v[0], -v[2]]));
    const over = (p: [number, number]) => high.some((t) => pointInRing(p, t));
    const middles = map.streets!.lines.filter((l) => !l.z).slice(0, 80).map((l) => { const line = new Line(unpack(l.p)); return line.point(line.long / 2); });
    expect(middles.filter((p) => over(p)).length).toBe(0);
    for (const d of decksOf(map)) for (const o of d.doors) expect(over([o.p[0] + o.n[0] * 3, o.p[1] + o.n[1] * 3]), d.site.name).toBe(false);
  });
});

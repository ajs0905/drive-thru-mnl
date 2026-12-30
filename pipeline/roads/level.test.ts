import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Ramps } from '../../src/geometry/ramps';
import { offsetPolyline } from '../../src/geometry/road';
import { unpack } from '../../src/map/streets';
import type { Area, MapData, Point } from '../../src/map/types';
import { levelLand } from './level';
import { area, both, grow } from './surface';

const box = (x: number, y: number, w: number): Point[] => [[x, y], [x + w, y], [x + w, y + w], [x, y + w]];

describe('level land', () => {
  it('cuts what lies under something else, up to a hair, and leaves no gap', () => {
    const areas: Area[] = [{ id: 'big', kind: 'landuse', rings: [box(0, 0, 100)] }, { id: 'park', kind: 'park', rings: [box(40, 40, 20)] }];
    const { areas: out, ground } = levelLand(areas, [box(0, 0, 120)], [box(100, 0, 20)], []);
    const by = (id: string) => out.find((a) => a.id === id)!;
    expect(out.every((a) => a.level)).toBe(true);
    expect(area(both(grow([by('park').rings[0]], -0.1), by('big').rings.map((r, i) => (i ? [...r] : r))))).toBeLessThan(5); // the overlap round its edge
    expect(area(ground) + area(by('park').rings) + area(by('big').rings) + 400).toBeGreaterThan(120 * 120 - 5);
  });
});

describe('the curbs of the real map', () => {
  it('leaves every curb of the real map whole', () => {
    // A line shorter than a hand is nothing to see.
    const { streets } = JSON.parse(readFileSync('public/data/bgc.json', 'utf8')) as MapData;
    const all = new Ramps(streets!.ramps!);
    const lost = streets!.curb.filter((l) => { const p = all.split(unpack(l)); return p.length > 1 && Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]) > 0.1 && ( offsetPolyline(p, 0.28).right.length !== p.length || offsetPolyline(p, 0.09).right.length !== p.length); });
    expect(lost).toEqual([]);
  });
});

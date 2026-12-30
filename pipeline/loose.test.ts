import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { polygonArea } from '../src/geometry/polygon';
import { pointInRing } from '../src/geometry/polygon';
import type { Building, MapData, Point, Road } from '../src/map/types';
import { listLoose, sweepLoose, tidyBuildings } from './loose';

const box = (x: number, y: number, w: number, h = w): Point[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const road = (id: string, points: Point[], more: Partial<Road> = {}): Road => ({ id, highway: 'residential', cls: 'minor', w: 8, points, ...more });
const house = (id: string, ring: Point[], more: Partial<Building> = {}): Building => ({ id, type: 'yes', h: 4, hSrc: 'estimate', rings: [ring], ...more });
const map = (more: Partial<MapData>) => ({ roads: [road('a', [[0, 0], [100, 0]])], buildings: [], areas: [], ...more }) as unknown as MapData;

describe('nothing solid without a reason', () => {
  it('takes out tiny buildings and roofs on posts, but not one over a road or a station', () => {
    const roof = { minH: 3.6, h: 4.2 };
    const { buildings } = tidyBuildings([house('hut', box(0, 20, 3)), house('home', box(0, 40, 9)), house('roof', box(50, 40, 20), roof), house('over', box(40, -10, 20), roof), house('fuel', box(80, 40, 20), roof)], map({}).roads, new Set(['fuel']), new Set());
    expect(buildings.map((b) => b.id)).toEqual(['home', 'over', 'fuel']);
  });

  it('keeps a gate only over a road, wide enough to drive through', () => {
    const { map: out } = sweepLoose(map({ fixtures: [{ kind: 'gate', p: [50, 0.5], rot: 1.57, span: 4 }, { kind: 'gate', p: [50, 30], rot: 0, span: 4 }] }), []);
    expect(out.fixtures).toHaveLength(1);
    expect(out.fixtures![0].span).toBeGreaterThan(9);
  });

  it('keeps bollards only on a path next to a street, and not at a park opening', () => {
    const roads = [...map({}).roads, road('p', [[20, 5], [20, 60]], { cls: 'path', w: 2 }), road('q', [[70, 5], [70, 60]], { cls: 'path', w: 2 })];
    const at = (p: Point) => ({ kind: 'bollard' as const, p, rot: 0 });
    const { map: out } = sweepLoose(map({ roads, fixtures: [at([20, 7]), at([20, 40]), at([45, 7]), at([70, 7])] }), [[70, 6]]);
    expect(out.fixtures!.map((f) => f.p)).toEqual([[20, 7]]);
  });
});

describe('the real map', () => {
  const real = JSON.parse(readFileSync('public/data/bgc.json', 'utf8')) as MapData;
  const inside = (p: Point) => pointInRing(p, real.playable!);
  it('has nothing loose', () => {
    // Stations and the parking decks are known to the build only; so are the openings.
    const roofs = new Set(real.buildings.filter((b) => b.minH).map((b) => b.id));
    expect(listLoose(real, [], roofs, new Set())).toEqual([]);
  });
  it('has only whole parks, and no water, inside the playable area', () => {
    const own = real.areas.filter((a) => !a.id.includes('~out') && a.rings[0].every(inside));
    expect(own.filter((a) => a.kind === 'water')).toEqual([]);
    // The paths cut a park into pieces: they count together.
    const parks = new Map<string, number>();
    for (const a of own) if (a.kind === 'park') { const id = a.id.replace(/~l\d+$/, ''); parks.set(id, (parks.get(id) ?? 0) + polygonArea(a.rings)); }
    expect(parks.size).toBeGreaterThan(20);
    for (const size of parks.values()) expect(size).toBeGreaterThan(400);
  });
  it('has ways for a car through some of them', () => {
    expect(real.roads.filter((r) => r.id.startsWith('park/')).length).toBeGreaterThan(10);
  });
});

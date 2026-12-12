/**
 * Kamote Mode's chase roadblocks on the real map: where they go, and how they're laid out.
 */
import { describe, expect, it } from 'vitest';
import bgcRaw from '../../public/data/bgc.json?raw';
import type { MapData, Point } from '../map/types';
import { anchorPose, buildRoadGraph } from '../routing/graph';
import { acrossRoads, carCover, FILL, ROADBLOCK_SHAPES, roadblockLayout, roadblockSite, ROADBLOCKS, type RoadblockSite } from './roadblocks';

const map = JSON.parse(bgcRaw) as MapData;
const graph = buildRoadGraph(map);
const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** A repeatable random. */
function seeded(seed = 7): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

describe('chase roadblocks', () => {
  // Players on long main roads on the ground, mid-way.
  const players = graph.edges
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.main && e.length > 150 && Math.max(...e.z) < 0.5)
    .slice(0, 40)
    .map(({ e, i }) => {
      const pose = anchorPose(graph, { edge: i, s: e.length / 2 });
      return { p: pose.p, heading: pose.heading, z: 0 };
    });

  it('go down the road ahead of the player, on a wide enough street, facing back toward them', () => {
    let found = 0;
    for (const player of players) {
      for (const m of ROADBLOCKS.ahead) {
        const site = roadblockSite(graph, player, m);
        if (!site) continue;
        found++;
        expect(site.w).toBeGreaterThanOrEqual(ROADBLOCKS.minRoad);
        expect(site.z).toBeLessThan(0.5);
        // Ahead, and facing back: toward where the player comes from.
        const along = (site.p[0] - player.p[0]) * Math.cos(player.heading) + (site.p[1] - player.p[1]) * Math.sin(player.heading);
        expect(along).toBeGreaterThan(0);
        expect(dist(site.p, player.p)).toBeGreaterThan(m * 0.4);
        break;
      }
    }
    expect(found).toBeGreaterThan(players.length / 3);
  });

  it('park cars across the road side by side in a wall, cones in front toward the player', () => {
    const site = { p: [100, 50] as Point, heading: 0, z: 0, w: 10 };
    const { cars, pieces } = roadblockLayout(site, seeded(), 3, 'tuner', 'wall');
    expect(cars.length).toBe(2);
    for (const c of cars) {
      // Across the road: square to it, give or take.
      expect(Math.abs(Math.cos(c.spot.heading))).toBeLessThan(0.2);
      expect(Math.abs(c.spot.p[0] - 100)).toBeLessThan(1);
    }
    expect(dist(cars[0].spot.p, cars[1].spot.p)).toBeGreaterThan(ROADBLOCKS.apart - 1);
    const cones = pieces.filter((p) => p.kind === 'cone');
    expect(cones.length).toBeGreaterThan(2);
    // In front: toward the player (the way it faces), and within the road.
    for (const c of cones) {
      expect(c.p[0] - 100).toBeGreaterThan(ROADBLOCKS.cones.row - 0.5);
      expect(Math.abs(c.p[1] - 50)).toBeLessThanOrEqual(site.w / 2);
    }
    // A wide road: three cars.
    const wide = roadblockLayout({ ...site, w: 22 }, seeded(), 3, 'tuner', 'wall');
    expect(wide.cars.length).toBe(3);
  });

  /** The widest open stretch across a roadblock (site at the origin facing +x, so across is +y). */
  function widestGap(site: RoadblockSite, level: number, chaser: 'tuner' | 'interceptor', shape: (typeof ROADBLOCK_SHAPES)[number], seed: number): number {
    const { cars, pieces } = roadblockLayout(site, seeded(seed), level, chaser, shape);
    const spans = [
      ...cars.map((c) => {
        const half = carCover(c.kind, c.spot.heading - site.heading);
        return [c.spot.p[1] - half, c.spot.p[1] + half];
      }),
      ...pieces.filter((p) => p.kind !== 'cone').map((p) => [p.p[1] - (p.kind === 'drum' ? FILL.drum : FILL.barricade) / 2, p.p[1] + (p.kind === 'drum' ? FILL.drum : FILL.barricade) / 2]),
    ];
    spans.sort((a, b) => a[0] - b[0]);
    const [lo, hi] = site.span ?? [-site.w / 2, site.w / 2];
    let x = lo + FILL.edge;
    let widest = 0;
    for (const [a, b] of spans) {
      widest = Math.max(widest, a - x);
      x = Math.max(x, b);
    }
    return Math.max(widest, hi - FILL.edge - x);
  }

  it('close the whole road: what the cars leave open gets barricades and drums, with no gap a car fits through', () => {
    for (const shape of ROADBLOCK_SHAPES)
      for (const w of [9, 12, 16, 22])
        for (const [level, chaser] of [[3, 'tuner'], [4, 'interceptor']] as const) expect(widestGap({ p: [0, 0], heading: 0, z: 0, w }, level, chaser, shape, w)).toBeLessThan(1.2);
  });

  it('on a divided road, close the median and the other carriageway beside it too', () => {
    // The carriageway 10 m wide, a 3 m median, the other one 9 m wide on its left.
    for (const shape of ROADBLOCK_SHAPES) {
      const site: RoadblockSite = { p: [0, 0], heading: 0, z: 0, w: 10, span: [-5, 17] };
      expect(widestGap(site, 4, 'interceptor', shape, 3)).toBeLessThan(1.2);
      const { pieces } = roadblockLayout(site, seeded(3), 4, 'interceptor', shape);
      expect(pieces.some((p) => p.kind !== 'cone' && p.p[1] > 9)).toBe(true);
    }
    // On the real map: most roadblock spots on a divided road reach across both carriageways.
    let divided = 0;
    let sites = 0;
    for (const player of players)
      for (const m of ROADBLOCKS.ahead) {
        const site = roadblockSite(graph, player, m);
        if (!site) continue;
        sites++;
        const [lo, hi] = site.span!;
        expect(lo).toBeLessThanOrEqual(-site.w / 2);
        expect(hi).toBeGreaterThanOrEqual(site.w / 2);
        expect(hi - lo).toBeLessThanOrEqual(60);
        if (hi - lo > site.w + 6) divided++;
        expect(acrossRoads(graph, site)).toEqual(site.span);
        break;
      }
    expect(divided).toBeGreaterThan(sites / 4);
  });

  it('come in several layouts, every car within the road, none on top of another', () => {
    const site = { p: [0, 0] as Point, heading: 0, z: 0, w: 16 };
    for (const shape of ROADBLOCK_SHAPES) {
      for (let seed = 1; seed < 6; seed++) {
        const { cars } = roadblockLayout(site, seeded(seed), 4, 'interceptor', shape);
        expect(cars.length).toBeGreaterThanOrEqual(2);
        for (const c of cars) expect(Math.abs(c.spot.p[1])).toBeLessThan(site.w / 2);
        for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) expect(dist(cars[i].spot.p, cars[j].spot.p)).toBeGreaterThan(3);
      }
    }
    // Angled: all facing the same way.
    const angled = roadblockLayout(site, seeded(), 3, 'tuner', 'angled').cars.map((c) => c.spot.heading);
    for (const h of angled) expect(Math.cos(h - angled[0])).toBeGreaterThan(0.9);
  });

  it("are made of the level's cop car or SUVs: light at level 3, light or heavy at 4", () => {
    const site = { p: [0, 0] as Point, heading: 0, z: 0, w: 16 };
    const kinds = (level: number, chaser: 'tuner' | 'interceptor') => new Set(Array.from({ length: 40 }, (_, i) => roadblockLayout(site, seeded(i + 1), level, chaser).cars.map((c) => c.kind)).flat());
    expect([...kinds(3, 'tuner')].sort()).toEqual(['light-suv', 'tuner']);
    expect([...kinds(4, 'interceptor')].sort()).toEqual(['interceptor', 'light-suv', 'suv']);
  });
});

/**
 * Kamote Mode's chase roadblocks on the real map: where they go, and how they're laid out.
 */
import { describe, expect, it } from 'vitest';
import bgcRaw from '../../public/data/bgc.json?raw';
import type { MapData, Point } from '../map/types';
import { anchorPose, buildRoadGraph } from '../routing/graph';
import { acrossRoads, blockFrame, carCover, drivePassing, FILL, openGaps, PASSING, passRoadblock, ROADBLOCK_SHAPES, roadblockAhead, roadblockLayout, roadblockSite, ROADBLOCKS, sampleAcross, type RoadblockSite, shapesAt, WEAK, type RoadblockShape } from './roadblocks';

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

/** The formations closed from the start (the closing one has its gap open). */
const CLOSED = shapesAt(4).filter((s) => s !== 'closing');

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
        expect(dist(site.p, player.p)).toBeGreaterThan(m * 0.35);
        break;
      }
    }
    expect(found).toBeGreaterThan(players.length / 3);
  });

  it('park cars across the road side by side in a wall, one light one among the SUVs, the cones slanting to it', () => {
    const site = { p: [100, 50] as Point, heading: 0, z: 0, w: 16 };
    for (let seed = 1; seed < 8; seed++) {
      const { cars: all, pieces, weak } = roadblockLayout(site, seeded(seed), 4, 'highway-sedan', 'wall');
      expect(all.length).toBeGreaterThanOrEqual(ROADBLOCKS.cars.least[3]);
      // The front row (what doesn't fit in it stands in a second one).
      const cars = all.filter((c) => Math.abs(c.spot.p[0] - 100) < 2);
      expect(cars.length).toBe(3);
      for (const c of cars) {
        // Across the road: square to it, give or take.
        expect(Math.abs(Math.cos(c.spot.heading))).toBeLessThan(0.2);
        expect(Math.abs(c.spot.p[0] - 100)).toBeLessThan(1);
      }
      const light = cars.filter((c) => c.kind === 'highway-sedan');
      expect(light.length).toBe(1);
      expect(light[0].spot.p[1] - 50).toBeGreaterThan(weak[0]);
      expect(light[0].spot.p[1] - 50).toBeLessThan(weak[1]);
      const cones = pieces.filter((p) => p.kind === 'cone').sort((a, b) => b.p[0] - a.p[0]);
      expect(cones.length).toBeGreaterThan(4);
      // In front, toward the player, within the road; the last one by the weak side.
      for (const c of cones) {
        expect(c.p[0] - 100).toBeGreaterThan(ROADBLOCKS.cones.to - 0.5);
        expect(Math.abs(c.p[1] - 50)).toBeLessThanOrEqual(site.w / 2);
      }
      const last = cones[cones.length - 1].p[1] - 50;
      expect(Math.min(Math.abs(last - weak[0]), Math.abs(last - weak[1]))).toBeLessThan(2.6);
    }
  });

  it('with signs, leave a weak side at least a car wide with nothing but light barricades in it', () => {
    for (const shape of [...ROADBLOCK_SHAPES.signs, 'double', 'trap'] as const) {
      for (const w of [8, 9, 12, 16, 22]) {
        for (let seed = 1; seed < 6; seed++) {
          const site = { p: [0, 0] as Point, heading: 0, z: 0, w };
          const { cars, weak } = roadblockLayout(site, seeded(seed), 4, 'highway-sedan', shape);
          expect(weak[1] - weak[0], `${shape} on ${w} m`).toBeGreaterThan(WEAK - 0.35);
          // No car of the first row in it.
          for (const c of cars) {
            if (c.does || c.spot.p[0] < -8) continue;
            const half = carCover(c.kind, c.spot.heading);
            expect(Math.min(weak[1], c.spot.p[1] + half) - Math.max(weak[0], c.spot.p[1] - half), `${shape} on ${w} m`).toBeLessThan(0.75);
          }
        }
      }
    }
  });

  it('have two weak sides on opposite ends when there are two rows', () => {
    const site = { p: [0, 0] as Point, heading: 0, z: 0, w: 16 };
    for (const shape of ['zigzag', 'double'] as const) {
      const { cars } = roadblockLayout(site, seeded(2), 4, 'highway-sedan', shape);
      const mean = (row: typeof cars) => row.reduce((n, c) => n + c.spot.p[1], 0) / row.length;
      const front = cars.filter((c) => c.spot.p[0] > -6);
      const back = cars.filter((c) => c.spot.p[0] <= -6);
      expect(front.length).toBeGreaterThan(0);
      expect(Math.sign(mean(front))).toBe(-Math.sign(mean(back)));
    }
  });

  it('may have a car behind the weak side that comes at the player, or one that rolls into an open gap', () => {
    const site = { p: [0, 0] as Point, heading: 0, z: 0, w: 12 };
    const trap = roadblockLayout(site, seeded(), 4, 'highway-sedan', 'trap');
    const behind = trap.cars.find((c) => c.does?.job === 'trap')!;
    expect(behind.kind).not.toBe('highway-sedan');
    expect(behind.spot.p[0]).toBeLessThan(-8);
    expect(Math.cos(behind.spot.heading)).toBeGreaterThan(0.9);
    const closing = roadblockLayout(site, seeded(), 4, 'highway-sedan', 'closing');
    const roller = closing.cars.find((c) => c.does?.job === 'shut')!;
    expect(roller.kind).toBe('highway-sedan');
    const to = (roller.does as { to: Point }).to;
    expect(to[1]).toBeGreaterThan(closing.weak[0]);
    expect(to[1]).toBeLessThan(closing.weak[1]);
    // The gap is open until then.
    expect(closing.pieces.some((p) => p.kind !== 'cone' && p.p[1] > closing.weak[0] + 0.5 && p.p[1] < closing.weak[1] - 0.5)).toBe(false);
  });

  /** The widest open stretch across a roadblock (site at the origin facing +x, so across is +y). */
  function widestGap(site: RoadblockSite, level: number, chaser: 'highway-sedan' | 'patrol-sedan', shape: RoadblockShape, seed: number): number {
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
    for (const shape of CLOSED)
      for (const w of [9, 12, 16, 22])
        for (const [level, chaser] of [[3, 'highway-sedan'], [4, 'highway-sedan']] as const) expect(widestGap({ p: [0, 0], heading: 0, z: 0, w }, level, chaser, shape, w)).toBeLessThan(1.2);
  });

  it('on a divided road, close the median and the other carriageway beside it too', () => {
    // The carriageway 10 m wide, a 3 m median, the other one 9 m wide on its left.
    for (const shape of CLOSED) {
      const site: RoadblockSite = { p: [0, 0], heading: 0, z: 0, w: 10, span: [-5, 17] };
      expect(widestGap(site, 4, 'highway-sedan', shape, 3)).toBeLessThan(1.2);
      const { pieces } = roadblockLayout(site, seeded(3), 4, 'highway-sedan', shape);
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
        expect(acrossRoads(graph, site)).toEqual({ span: site.span, beside: site.beside });
        break;
      }
    expect(divided).toBeGreaterThan(sites / 4);
  });

  it('are walls of cars, not of barricades: more of them at higher levels, also across the carriageway beside', () => {
    const sites: RoadblockSite[] = [8, 9, 12, 16, 22].map((w) => ({ p: [0, 0], heading: 0, z: 0, w }));
    sites.push({ p: [0, 0], heading: 0, z: 0, w: 10, span: [-5, 17], beside: [[8, 17]] });
    for (const level of [3, 4, 5]) {
      let [cars, bars] = [0, 0];
      for (const site of sites)
        for (const shape of shapesAt(level))
          for (let seed = 1; seed < 4; seed++) {
            const l = roadblockLayout(site, seeded(seed), level, level === 5 ? 'heavy-suv' : 'highway-sedan', shape);
            expect(l.cars.length, `${shape} on ${site.w} m at ${level}`).toBeGreaterThanOrEqual(2);
            expect(l.cars.length).toBeLessThanOrEqual(ROADBLOCKS.cars.most[level - 1]);
            cars += l.cars.length;
            bars += l.pieces.filter((p) => p.kind === 'barricade').length;
            // The other carriageway is closed by a car too.
            if (site.beside) expect(l.cars.some((c) => c.spot.p[1] > 8), shape).toBe(true);
          }
      // By how much of the road each closes (m).
      expect(cars * 4.2, `at ${level}`).toBeGreaterThan(bars * FILL.barricade * 1.4);
    }
  });

  it('leave a space for a parked car in the way, and close it with barricades', () => {
    const site: RoadblockSite = { p: [0, 0], heading: 0, z: 0, w: 10, span: [-5, 17], beside: [[8, 17]] };
    const l = roadblockLayout(site, seeded(3), 4, 'highway-sedan', 'pair', (p) => p[1] < 8);
    expect(l.cars.every((c) => c.spot.p[1] < 8)).toBe(true);
    expect(l.pieces.some((p) => p.kind === 'barricade' && p.p[1] > 9)).toBe(true);
  });

  it('come in several formations, every car within the road, none on top of another', () => {
    const site = { p: [0, 0] as Point, heading: 0, z: 0, w: 16 };
    for (const shape of shapesAt(4)) {
      for (let seed = 1; seed < 6; seed++) {
        const { cars } = roadblockLayout(site, seeded(seed), 4, 'highway-sedan', shape);
        expect(cars.length).toBeGreaterThanOrEqual(2);
        expect(cars.length).toBeLessThanOrEqual(ROADBLOCKS.cars.most[3]);
        for (const c of cars) expect(Math.abs(c.spot.p[1])).toBeLessThan(site.w / 2);
        for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) expect(dist(cars[i].spot.p, cars[j].spot.p)).toBeGreaterThan(3);
      }
    }
  });

  it("are made of the level's cop car or SUVs: light at level 3, light or heavy at 4", () => {
    const site = { p: [0, 0] as Point, heading: 0, z: 0, w: 16 };
    const kinds = (level: number, chaser: 'highway-sedan' | 'patrol-sedan') => new Set(Array.from({ length: 40 }, (_, i) => roadblockLayout(site, seeded(i + 1), level, chaser).cars.map((c) => c.kind)).flat());
    expect([...kinds(3, 'highway-sedan')].sort()).toEqual(['highway-sedan', 'light-suv']);
    expect([...kinds(4, 'highway-sedan')].sort()).toEqual(['heavy-suv', 'highway-sedan', 'light-suv']);
  });
});

describe('cops getting past a roadblock', () => {
  // A roadblock across a 12 m road at the origin, facing west (toward where the player comes from, driving east): its line runs north to south.
  // On its frame, `along` is toward the west and `across` (left, facing west) toward the south.
  const block = { p: [0, 0] as [number, number], heading: Math.PI, w: 12 };
  const WIDTH = 2;
  const xs = sampleAcross(block.w);
  /** Samples taken where `[from, to]` (m left of the middle) are blocked. */
  const taken = (...runs: [number, number][]) => xs.map((x) => runs.some(([a, b]) => x >= a && x <= b));

  it('is the one a cop coming at it, after something past it, has to get through', () => {
    const cop = { p: [-30, 1] as [number, number], heading: 0, speed: 15 };
    expect(roadblockAhead([block], cop, [40, 0])).toBe(block);
    // What it's after this side of the line, it needn't pass.
    expect(roadblockAhead([block], cop, [-10, 0])).toBeNull();
    // Too far, past it already, off its road, or heading away.
    expect(roadblockAhead([block], { ...cop, p: [-(PASSING.look + 5), 0] }, [40, 0])).toBeNull();
    expect(roadblockAhead([block], { ...cop, p: [5, 0] }, [40, 0])).toBeNull();
    expect(roadblockAhead([block], { ...cop, p: [-20, 30] }, [40, 0])).toBeNull();
    expect(roadblockAhead([block], { ...cop, heading: Math.PI }, [40, 0])).toBeNull();
    expect(blockFrame(block, [-10, -2]).along).toBeCloseTo(10, 9);
    expect(blockFrame(block, [-10, -2]).across).toBeCloseTo(2, 9);
  });

  it('finds the open runs across a car could fit through, and none across a closed road', () => {
    expect(openGaps(xs, taken([-99, 99]), WIDTH + PASSING.room)).toEqual([]);
    // Cars and barricades from one edge to 1 m past the middle: open from there to the other edge.
    const gaps = openGaps(xs, taken([-99, 1]), WIDTH + PASSING.room);
    expect(gaps.length).toBe(1);
    expect(gaps[0].from).toBeGreaterThan(1);
    expect(gaps[0].to).toBeGreaterThan(block.w / 2);
    // A 1.5 m slot between two pieces is no gap for a car.
    expect(openGaps(xs, taken([-99, -0.75], [0.75, 99]), WIDTH + PASSING.room)).toEqual([]);
  });

  it('goes through the gap nearest its way, lined up, slower the tighter it is', () => {
    // 3 m south of the middle: across +3 on the block's frame.
    const cop = { p: [-30, -3] as [number, number], heading: 0, speed: 20 };
    const wide = passRoadblock(block, cop, [{ from: -6, to: -1 }, { from: 3, to: 6 }], WIDTH);
    expect('aim' in wide).toBe(true);
    if (!('aim' in wide)) return;
    expect(blockFrame(block, wide.aim).across).toBeCloseTo(4.5, 6);
    // Lined up before the line while still well off.
    expect(blockFrame(block, wide.aim).along).toBeGreaterThan(0);
    const tight = passRoadblock(block, cop, [{ from: 3, to: 3 + WIDTH + PASSING.room }], WIDTH);
    expect('aim' in tight && tight.speed).toBeCloseTo(PASSING.tight, 6);
    expect('aim' in wide && wide.speed).toBeLessThanOrEqual(PASSING.speed);
  });

  it("stops short of a roadblock it can't get through instead of ploughing in", () => {
    const cop = { p: [-25, 0] as [number, number], heading: 0, speed: 20 };
    const closed = passRoadblock(block, cop, [], WIDTH);
    expect(closed).toEqual({ stop: 25 - PASSING.short });
    const out = { throttle: 1, brake: 0, steer: 0.2, handbrake: false };
    drivePassing(closed, cop, out);
    expect(out.throttle).toBe(0);
    expect(out.brake).toBeGreaterThan(0);
    // Right at the stopping point: brakes to a stop.
    const there = { ...cop, p: [-PASSING.short, 0] as [number, number], speed: 3 };
    const at = { throttle: 1, brake: 0, steer: 0, handbrake: false };
    drivePassing(passRoadblock(block, there, [], WIDTH), there, at);
    expect(at).toMatchObject({ throttle: 0, brake: 1 });
  });

  it('steers for the gap and keeps to its pace through it', () => {
    const cop = { p: [-20, 0] as [number, number], heading: 0, speed: 25 };
    // The gap south of the middle: the cop's right (positive steer is left).
    const out = { throttle: 1, brake: 0, steer: 0, handbrake: false };
    drivePassing(passRoadblock(block, cop, [{ from: 3, to: 6 }], WIDTH), cop, out);
    expect(out.steer).toBeLessThan(0);
    expect(out.throttle).toBe(0);
    expect(out.brake).toBeGreaterThan(0);
  });
});

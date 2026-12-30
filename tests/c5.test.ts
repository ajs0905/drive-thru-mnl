/**
 * C5 by SM Aura, down in its cut, in the real physics on the real map: its ground has no holes
 * and no steps, cars drive through it without a bump, and the gap in the rail is a jump they
 * land on their wheels.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { NO_KEYS } from '../src/car/controls';
import { PLAYER_CARS } from '../src/car/playerCars';
import { resetSpotFinder } from '../src/car/resetSpot';
import { roadLevel } from '../src/car/roadLevel';
import { spotFromLink } from '../src/car/spots';
import { drawnRoads, laneChains, onLane } from '../src/geometry/c5Lanes';
import { c5Works, GAP } from '../src/geometry/c5Works';
import { across, c5Stations, lowStations, partLine, spanOf } from '../src/geometry/c5Frame';
import { Line } from '../src/geometry/merges';
import { pointInRing } from '../src/geometry/polygon';
import type { C5Part, MapData, Point, Road } from '../src/map/types';
import { drive, newPilot } from '../src/sim/autopilot';
import { buildRoadGraph, snap } from '../src/routing/graph';
import { createSim, startAt, stepSim } from '../src/sim/headless';

const map = JSON.parse(readFileSync('public/data/bgc.json', 'utf8')) as MapData;
// As they're built: C5's ends bend to the streets they run on as (geometry/c5Lanes.ts).
const parts = drawnRoads(map).roads.filter((r) => r.part);
/** As wide as each is drawn: a road that starts out of a narrower one gets wider bit by bit. */
const lanes = laneChains(parts, drawnRoads(map).roads);
const widthAt = (r: Road, u: number) => { const c = lanes.find((l) => l.roads.includes(r))!; return 2 * onLane(c, c.from[c.roads.indexOf(r)] + u).half; };
const heightOn = (r: Road, l: Line, u: number) => { let i = 1; while (i < l.at.length - 1 && l.at[i] < u) i++; const t = (u - l.at[i - 1]) / (l.at[i] - l.at[i - 1] || 1); return (r.z?.[i - 1] ?? 0) * (1 - t) + (r.z?.[i] ?? 0) * t; };

beforeAll(async () => { await RAPIER.init(); });

describe('C5 in its cut', () => {
  it('lies 7.5 m under 26th Street, with roads side by side level with each other', () => {
    const lowest = Math.min(...parts.flatMap((r) => r.z ?? [0]));
    expect(lowest).toBe(-7.5);
    for (const q of c5Stations(map)) {
      const [nb, sb] = [spanOf(q, 'nb'), spanOf(q, 'sb')];
      if (nb && sb) expect(Math.abs(nb.z - sb.z)).toBeLessThan(0.15);
    }
  });

  it('has ground under every meter of road, at the height the map gives it', () => {
    const sim = createSim(RAPIER, map, startAt([0, 0], 0));
    sim.world.step();
    let [checked, off] = [0, 0];
    for (const r of parts) {
      const l = new Line(r.points);
      for (let u = 0.5; u < l.long; u += 3) for (const o of [-0.3, 0.013, 0.3]) {
        const p = l.point(u, o * widthAt(r, u));
        if (!pointInRing(p, map.playable!)) continue;
        const want = 0.2 + heightOn(r, l, u);
        const hit = sim.world.castRay(new RAPIER.Ray({ x: p[0], y: want + 1.2, z: -p[1] }, { x: 0, y: -1, z: 0 }), 6, true);
        checked++;
        // Nothing missing anywhere; a curb, the middle barrier or the heap of soil may stand on it here and there.
        expect(hit, `${r.id} at ${p}`).not.toBeNull();
        const error = want + 1.2 - hit!.timeOfImpact - want;
        expect(error, `${r.id} at ${p}`).toBeGreaterThan(-0.15);
        if (error > 0.1) off++;
      }
    }
    sim.world.free();
    expect(checked).toBeGreaterThan(5000);
    expect(off / checked).toBeLessThan(0.02);
  });

  const through = (part: C5Part, car: keyof typeof PLAYER_CARS = 'hot-hatch') => {
    const line = partLine(parts, part).filter((p) => pointInRing(p, map.playable!));
    const l = new Line(line);
    const [a, b] = [l.point(20, 1), l.point(24, 1)];
    const points = line.map((_, i) => l.point(l.at[i], 1));
    const route = new Line(points);
    const start = parts.filter((r) => r.part === part).map((r) => ({ r, f: new Line(r.points).find(a) })).sort((x, y) => Math.abs(x.f.o) - Math.abs(y.f.o))[0];
    const sim = createSim(RAPIER, map, startAt(a, Math.atan2(b[1] - a[1], b[0] - a[0]), PLAYER_CARS[car], false, heightOn(start.r, new Line(start.r.points), start.f.u)), PLAYER_CARS[car]);
    const pilot = newPilot({ points, acc: route.at, length: route.long } as Parameters<typeof newPilot>[0]);
    let [jolt, last, lowest] = [0, 0, 0];
    for (let n = 0; n < 60 * 120 && !pilot.done && route.find([sim.x, sim.y]).u < route.long - 25; n++) {
      stepSim(RAPIER, sim, drive(pilot, [sim.x, sim.y], sim.heading, sim.speed, { ...NO_KEYS }));
      const { y } = sim.body.linvel();
      if (n > 60) jolt = Math.max(jolt, Math.abs(y - last));
      last = y;
      lowest = Math.min(lowest, sim.height);
    }
    const out = { left: route.long - route.find([sim.x, sim.y]).u, jolt, lowest, crashes: sim.state.impacts };
    sim.world.free();
    return out;
  };

  it.each([['nb'], ['sb'], ['lane'], ['service']] as [C5Part][])('drives from end to end without a bump: %s', (part) => {
    const run = through(part);
    expect(run.left).toBeLessThan(26);
    expect(run.crashes).toBe(0);
    expect(run.jolt).toBeLessThan(0.5);
    if (part !== 'service') expect(run.lowest).toBeLessThan(-7);
  });

  it('lets a car jump down where the road is dug up, and land on its wheels', () => {
    const stations = c5Stations(map);
    const at = (x: number, in_: number): Point => { const s = GAP.at + x; const i = Math.floor(s / 4); const [a, b] = [stations[i], stations[i + 1]]; const t = (s / 4) % 1; const [p, q] = [a, b].map((e) => across(e, spanOf(e, 'service')!.a + in_)); return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; };
    const [p, q] = [at(-14, 6), at(11, -2)];
    const h = Math.atan2(q[1] - p[1], q[0] - p[0]);
    const sim = createSim(RAPIER, map, startAt(p, h));
    sim.body.setLinvel({ x: Math.cos(h) * 20, y: 0, z: -Math.sin(h) * 20 }, true);
    let [high, upright] = [0, 1];
    for (let n = 0; n < 60 * 5; n++) {
      stepSim(RAPIER, sim, { ...NO_KEYS, up: n < 60 });
      const r = sim.body.rotation();
      high = Math.max(high, sim.height);
      upright = Math.min(upright, 1 - 2 * (r.x * r.x + r.z * r.z));
    }
    expect(high).toBeGreaterThan(1.2);
    expect(sim.height).toBeLessThan(-6.5);
    expect(upright).toBeGreaterThan(0.5);
    sim.world.free();
  });

  it('is on the cops\' map right up to the edge, and off the traffic\'s', () => {
    const graph = buildRoadGraph(map);
    const low = graph.edges.filter((e) => e.works && Math.min(...e.z) < -7);
    expect(low.some((e) => map.roads[e.road].part === 'nb')).toBe(true);
    const long = parts.filter((r) => r.part === 'nb').reduce((n, r) => n + new Line(r.points.filter((p) => pointInRing(p, map.playable!))).long, 0);
    expect(graph.edges.filter((e) => e.forward && map.roads[e.road].part === 'nb').reduce((n, e) => n + e.length, 0)).toBeGreaterThan(long * 0.95);
    // Down there the road a cop sees you on is that one, not the street above.
    const q = c5Stations(map)[100];
    const at = snap(graph, across(q, 0), { z: -7.5, reach: 30, works: true })!;
    expect(map.roads[graph.edges[at.edge].road].part).toBe('nb');
  });

  it('puts a reset car on the level it was on', () => {
    const find = resetSpotFinder(map);
    const q = lowStations(c5Stations(map)).find((x) => x.s === 480)!;
    const down = find(across(q, 0), 0.7, roadLevel(-7.3, 0.2));
    expect(down?.z).toBeLessThan(-7);
    const x = spanOf(q, 'service')!;
    expect(find(across(q, (x.a + x.b) / 2), 0.7, 0)?.z).toBeCloseTo(0);
    expect(roadLevel(0.25, 0.6)).toBe(0);
  });

  it('starts from a link on the service road, before the road works', () => {
    const s = spotFromLink(map, 'c5')!;
    const works = map.roadworks!.find((w) => w.kind === 'plastic')!;
    const ahead = (works.p[0] - s.p[0]) * Math.cos(s.heading) + (works.p[1] - s.p[1]) * Math.sin(s.heading);
    expect(ahead).toBeGreaterThan(60);
    expect(ahead).toBeLessThan(180);
    expect(spotFromLink(map, null)).toBeNull();
    expect(spotFromLink(map, 'nowhere')).toBeNull();
  });

  it('is much lighter on Low, with the same roads', () => {
    const [full, lite] = [c5Works(map, false)!, c5Works(map, true)!];
    expect(lite.civil.triangles).toBeLessThan(full.civil.triangles / 2);
    // C5 itself, the streets down in Pembo, all the city's flyovers and the grass on its medians and islands.
    expect(lite.civil.triangles).toBeLessThan(140_000);
    for (const m of ['r5', 'r3', 'r2', 'r1'] as const) expect(lite.civil.bufs.get(m)!.p.length).toBe(full.civil.bufs.get(m)!.p.length);
  });
});

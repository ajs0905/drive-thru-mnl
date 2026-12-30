/**
 * Where the real map's ramps begin and end: the wall's end behind a curb island with a sign and striped blocks on it.
 * They stand clear of the paint, the lanes and the traffic, and a car that hits them crashes or glances off, it doesn't fly.
 */
import { readFileSync } from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { NO_KEYS } from '../src/car/controls';
import { PARKED_MODELS } from '../src/car/parked';
import { PLAYER_CAR_IDS, PLAYER_CARS } from '../src/car/playerCars';
import { dressingCorners } from '../src/geometry/dressing';
import { pointInRing, distanceToSegment } from '../src/geometry/polygon';
import { DECK_RAIL_FROM, dedupeWithZ, withRailEnds } from '../src/geometry/road';
import { ACROSS } from '../src/geometry/streets';
import type { Dressing, MapData, Point } from '../src/map/types';
import { unpack } from '../src/map/streets';
import { buildRoadGraph } from '../src/routing/graph';
import { createPropBody, propItem } from '../src/scene/propBodies';
import { createSim, startAt, stepSim } from '../src/sim/headless';
import { junctionGroups } from '../src/traffic/junctions';
import { Signals } from '../src/traffic/signals';
import { parkingRoom, TrafficSim } from '../src/traffic/sim';

const map = JSON.parse(readFileSync('public/data/bgc.json', 'utf8')) as MapData;
const noses = map.streets!.noses!.map((n) => { const p = unpack(n.p); const [a, b] = [0, ACROSS - 1].map((k) => p.filter((_, i) => i % ACROSS === k)); const mid = (i: number): Point => [(a[i][0] + b[i][0]) / 2, (a[i][1] + b[i][1]) / 2]; const [tip, rear] = [mid(a.length - 1), mid(0)]; const ring = [...a, ...[...b].reverse()]; return { ring, tip, rear, h: Math.atan2(tip[1] - rear[1], tip[0] - rear[0]) }; });
const near = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const blocks = map.dressing!.filter((d) => d.k === 'separator');
const blockOf = (tip: Point) => blocks.filter((d) => near(d.p, tip) < 7);
/** On asphalt that isn't under an island. */
const main = map.streets!.main.map((q) => q.map(unpack));
const onRoad = (p: Point) => main.some((q) => q.filter((r) => pointInRing(p, r)).length % 2 === 1) && !noses.some((n) => pointInRing(p, n.ring));
const starts = map.roads.filter((r) => r.z && !r.part && r.cls !== 'path').flatMap((r) => { const o = dedupeWithZ(r.points, r.z!); const w = withRailEnds(o.pts, o.zs); return w.pts.filter((_, i) => Math.abs(w.zs[i] - DECK_RAIL_FROM) < 1e-6); });

beforeAll(async () => { await RAPIER.init(); });

describe('ramp noses', () => {
  it('have an island right in front of the wall, and blocks on the islands', () => {
    expect(noses.length).toBeGreaterThan(5);
    expect(blocks.length).toBeGreaterThan(20);
    for (const n of noses) {
      expect(Math.min(...starts.map((p) => near(p, n.tip))), `${n.tip}`).toBeLessThan(20);
    }
    expect(noses.filter((n) => !blockOf(n.tip).length)).toHaveLength(0);
  });

  it('keep the blocks whole on the island, off the paint and off each other', () => {
    const lines = [...map.streets!.paint!.map((l) => ({ p: unpack(l.p), w: l.w })), ...map.streets!.hatch!.map((h) => ({ p: unpack(h.slice(0, 8)), w: 0 }))];
    for (const d of blocks) {
      for (const q of dressingCorners('separator', d.p, d.rot)) {
        for (const l of lines) for (let i = 1; i < l.p.length; i++) expect(distanceToSegment(q, l.p[i - 1], l.p[i]) - l.w / 2, `${d.p}`).toBeGreaterThan(0.02);
        expect(onRoad(q), `${d.p}`).toBe(false);
      }
      expect(Math.min(...blocks.filter((e) => e !== d).map((e) => near(e.p, d.p)))).toBeGreaterThan(1.25);
      // Nearly upright.
      expect(Math.hypot(...(d.tilt ?? [0, 0]))).toBeLessThan(0.15);
    }
  });

  it('are clear of the traffic', () => {
    const graph = buildRoadGraph(map);
    const groups = junctionGroups(graph);
    const room = parkingRoom(map.roads, map.parked ?? []);
    const seen: Point[] = [];
    let cars = 0;
    for (const n of [...noses, ...blocks.map((d) => ({ tip: d.p }))]) {
      if (seen.some((p) => near(p, n.tip) < 90)) continue;
      seen.push(n.tip);
      const here = noses.filter((e) => near(e.tip, n.tip) < 150);
      const spots = [...here.map((e) => e.tip), ...blocks.map((d) => d.p).filter((p) => near(p, n.tip) < 150)];
      const solid = [...here.map((e) => e.ring), ...blocks.filter((d) => near(d.p, n.tip) < 150).map((d) => dressingCorners('separator', d.p, d.rot))];
      const lights = new Signals(graph, map.dressing ?? [], groups);
      const sim = new TrafficSim(graph, { count: 40, seed: `nose ${n.tip}`, models: PARKED_MODELS.map((m) => ({ size: [m.size[0], m.size[1]], weight: m.weight })), paints: [1], room, signals: lights });
      const passed = new Set<number>();
      for (let t = 0; t < 120; t += 0.1) {
        lights.advance(0.1);
        sim.step(0.1, n.tip);
        for (const a of sim.agents) {
          if (Math.abs(a.z) > 0.6 || !spots.some((e) => near([a.x, a.y], e) < 12)) continue;
          passed.add(a.id);
          const [c, s] = [Math.cos(a.heading), Math.sin(a.heading)];
          for (const [u, v] of [[1, 1], [1, -1], [0, 1], [0, -1], [-1, 1], [-1, -1]]) {
            const p: Point = [a.x + (c * u * a.len) / 2 - (s * v * a.width) / 2, a.y + (s * u * a.len) / 2 + (c * v * a.width) / 2];
            expect(solid.some((r) => pointInRing(p, r)), `car at ${p}`).toBe(false);
          }
        }
      }
      cars += passed.size;
    }
    expect(cars).toBeGreaterThan(15);
  }, 120_000);

  it('stop or turn away a car that drives at them, and never throw it', () => {
    const spec = PLAYER_CARS[PLAYER_CAR_IDS[0]];
    let runs = 0;
    let rolled = 0;
    for (const withBlocks of [false, true]) {
      const car = createSim(RAPIER, map, startAt([0, 0], 0, spec), spec);
      car.world.step();
      for (const n of noses) {
        if (!pointInRing(n.tip, map.playable!)) continue;
        for (const kmh of [30, 70, 110]) for (const off of [-0.8, 0, 0.8]) {
          const bodies = withBlocks ? blockOf(n.tip).map((d: Dressing) => { const e = propItem(d) as ReturnType<typeof propItem> & { y?: number }; return createPropBody(RAPIER, car.world, e, e.y!); }) : [];
          const h = n.h + Math.PI;
          const q: Point = [n.tip[0] - Math.cos(h) * 16 - Math.sin(h) * off, n.tip[1] - Math.sin(h) * 16 + Math.cos(h) * off];
          const at = startAt(q, h, spec, false, 0);
          car.body.setTranslation({ x: at.x, y: at.y + 0.05, z: at.z }, true);
          car.body.setRotation({ x: 0, y: Math.sin(at.yaw / 2), z: 0, w: Math.cos(at.yaw / 2) }, true);
          car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
          car.body.setLinvel({ x: (Math.cos(h) * kmh) / 3.6, y: 0, z: (-Math.sin(h) * kmh) / 3.6 }, true);
          car.car!.reset();
          car.stuck = 0;
          let [high, lean] = [0, 1];
          for (let t = 0; t < 2.5; t += 1 / 60) {
            stepSim(RAPIER, car, NO_KEYS);
            high = Math.max(high, car.body.translation().y - at.y);
            const r = car.body.rotation();
            lean = Math.min(lean, 1 - 2 * (r.x * r.x + r.z * r.z));
          }
          const where = `${n.tip.map(Math.round)} at ${kmh} km/h, ${off} m off${withBlocks ? ', with blocks' : ''}`;
          // Up the ramp and over a block; not into the air.
          expect.soft(high, where).toBeLessThan(4.2);
          if (lean < 0.3) rolled++;
          bodies.forEach((b) => car.world.removeRigidBody(b));
          runs++;
        }
      }
    }
    expect(runs).toBeGreaterThan(100);
    expect(rolled / runs).toBeLessThan(0.03);
  }, 120_000);
});

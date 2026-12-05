/**
 * The cop's driving decisions, checked on a rough car model (speed from the pedals,
 * turning like a bicycle) so they can be tested without the physics; cops.test.ts and
 * chasePhysics.test.ts drive the real thing. And where a chase's cop starts, on the real map.
 */
import { describe, expect, it } from 'vitest';
import bgc from '../../public/data/bgc.json?raw';
import type { DriveInput } from '../car/controls';
import type { MapData, Point } from '../map/types';
import { anchorPose, buildRoadGraph, snap } from '../routing/graph';
import type { Route } from '../routing/route';
import { CHASE } from './chase';
import { newDriver, pursue, PURSUIT, setRoute, spawnBehind, wantsRoute, type Moving } from './pursuit';

const DT = 1 / 60;
const TOP = 38;

/** One step of a rough car: pedals change its speed (the brake reverses once stopped), the steering turns it. */
function move(car: Moving, input: DriveInput, dt: number) {
  let a = 0;
  if (input.throttle > 0) a += input.throttle * 7 * (1 - (car.speed / TOP) ** 2);
  if (input.brake > 0) a -= car.speed > 0.5 ? input.brake * 9 : input.brake * 3 * (car.speed > -6 ? 1 : 0);
  if (!input.throttle && !input.brake) a -= Math.sign(car.speed) * 1.5;
  car.speed += a * dt;
  const lock = 0.55 - 0.45 * Math.sqrt(Math.min(1, Math.abs(car.speed) / TOP));
  car.heading += ((car.speed * Math.tan(input.steer * lock)) / 2.7) * dt;
  car.p = [car.p[0] + Math.cos(car.heading) * car.speed * dt, car.p[1] + Math.sin(car.heading) * car.speed * dt];
}

function input(): DriveInput {
  return { throttle: 0, brake: 0, steer: 0, handbrake: false };
}

function route(points: Point[]): Route {
  const acc = [0];
  for (let i = 1; i < points.length; i++) acc.push(acc[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  return { points, acc, length: acc[acc.length - 1], time: 0, edges: [], from: { edge: 0, s: 0 }, to: { edge: 0, s: 0 } };
}

describe('the cop driving', () => {
  it('steers toward the player, left or right', () => {
    const cop: Moving = { p: [0, 0], heading: 0, speed: 10 };
    expect(pursue(newDriver(), cop, { p: [40, 20], heading: 0, speed: 0 }, true, TOP, DT, input()).steer).toBeGreaterThan(0);
    expect(pursue(newDriver(), cop, { p: [40, -20], heading: 0, speed: 0 }, true, TOP, DT, input()).steer).toBeLessThan(0);
  });

  it('pulls up close behind a stopped player without running into it, close enough to bust', () => {
    const cop: Moving = { p: [0, 0], heading: 0, speed: 0 };
    const player: Moving = { p: [70, 0], heading: 0, speed: 0 };
    const d = newDriver();
    let closest = Infinity;
    for (let t = 0; t < 20; t += DT) {
      move(cop, pursue(d, cop, player, true, TOP, DT, input()), DT);
      closest = Math.min(closest, Math.hypot(player.p[0] - cop.p[0], player.p[1] - cop.p[1]));
    }
    const end = Math.hypot(player.p[0] - cop.p[0], player.p[1] - cop.p[1]);
    expect(end).toBeLessThan(CHASE.bustNear);
    expect(closest).toBeGreaterThan(4.8); // two cars' half lengths: no crash
    expect(Math.abs(cop.speed)).toBeLessThan(1);
  });

  it('keeps up with a player driving away', () => {
    const cop: Moving = { p: [0, 0], heading: 0, speed: 15 };
    const player: Moving = { p: [30, 0], heading: 0, speed: 15 };
    const d = newDriver();
    for (let t = 0; t < 20; t += DT) {
      move(cop, pursue(d, cop, player, true, TOP, DT, input()), DT);
      player.p = [player.p[0] + player.speed * DT, player.p[1]];
    }
    expect(Math.hypot(player.p[0] - cop.p[0], player.p[1] - cop.p[1])).toBeLessThan(25);
  });

  it('follows its route around a corner when the player is out of sight', () => {
    const r = route([[0, 0], [150, 0], [150, 150]]);
    const cop: Moving = { p: [0, 0], heading: 0, speed: 0 };
    const d = newDriver();
    setRoute(d, r);
    let off = 0;
    for (let t = 0; t < 25; t += DT) {
      move(cop, pursue(d, cop, { p: [150, 150], heading: Math.PI / 2, speed: 0 }, false, TOP, DT, input()), DT);
      const [x, y] = cop.p;
      // Distance to the nearer leg of the route.
      const first = Math.hypot(x - Math.min(150, Math.max(0, x)), y);
      const second = Math.hypot(x - 150, y - Math.min(150, Math.max(0, y)));
      off = Math.max(off, Math.min(first, second));
    }
    expect(off).toBeLessThan(6);
    expect(cop.p[1]).toBeGreaterThan(80); // round the corner and up the second leg
  });

  it('backs up, steering the other way, when it is stuck against something', () => {
    const d = newDriver();
    const cop: Moving = { p: [0, 0], heading: 0, speed: 0 };
    let out = input();
    for (let t = 0; t <= PURSUIT.stuckAfter + 0.1; t += DT) out = pursue(d, cop, { p: [40, 10], heading: 0, speed: 0 }, true, TOP, DT, input());
    expect(out.brake).toBe(1);
    expect(out.throttle).toBe(0);
    expect(out.steer).toBeLessThan(0);
  });

  it('asks for a new route about once a second', () => {
    const d = newDriver();
    let asks = 0;
    for (let t = 0; t < 5; t += DT) if (wantsRoute(d, DT)) asks++;
    expect(asks).toBeGreaterThanOrEqual(5);
    expect(asks).toBeLessThanOrEqual(6);
  });
});

describe('where the cop starts, on the real map', () => {
  const map = JSON.parse(bgc) as MapData;
  const graph = buildRoadGraph(map);

  it('is on the road behind the player, the back distance away', () => {
    let tried = 0;
    let found = 0;
    let behind = 0;
    for (let ei = 0; ei < graph.edges.length; ei += 7) {
      const e = graph.edges[ei];
      if (!e.main || e.length - e.trimStart - e.trimEnd < 30) continue;
      tried++;
      const pose = anchorPose(graph, { edge: ei, s: (e.trimStart + e.length - e.trimEnd) / 2 });
      const spot = spawnBehind(graph, { p: pose.p, heading: pose.heading, z: pose.z }, 40);
      if (!spot) continue;
      found++;
      const [dx, dy] = [spot.p[0] - pose.p[0], spot.p[1] - pose.p[1]];
      // Behind (a bendy road or a turn at a junction can put it beside), within the back distance, on a road.
      if (dx * Math.cos(pose.heading) + dy * Math.sin(pose.heading) < 0) behind++;
      expect(Math.hypot(dx, dy)).toBeLessThan(41);
      const on = snap(graph, spot.p, { heading: spot.heading, z: spot.z, reach: 10, any: true });
      expect(on).not.toBeNull();
      expect(on!.d).toBeLessThan(graph.edges[on!.edge].w / 2 + 0.5);
    }
    expect(tried).toBeGreaterThan(100);
    expect(found / tried).toBeGreaterThan(0.95);
    expect(behind / found).toBeGreaterThan(0.95);
  });

  it('comes from ahead of a player going the wrong way down a one-way, facing the player', () => {
    const ei = graph.edges.findIndex((e) => e.oneway && e.main && e.length - e.trimStart - e.trimEnd > 80);
    const e = graph.edges[ei];
    const pose = anchorPose(graph, { edge: ei, s: e.trimStart + 10 });
    const heading = pose.heading + Math.PI; // the wrong way
    const spot = spawnBehind(graph, { p: pose.p, heading, z: pose.z }, 40)!;
    expect(spot).not.toBeNull();
    // Further along the one-way (where the player came from), facing the way the player goes.
    const there = anchorPose(graph, { edge: ei, s: e.trimStart + 50 });
    expect(Math.hypot(spot.p[0] - there.p[0], spot.p[1] - there.p[1])).toBeLessThan(0.5);
    expect(Math.cos(spot.heading - (there.heading + Math.PI))).toBeGreaterThan(0.99);
  });
});

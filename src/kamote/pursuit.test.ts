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
import { boosted, CATCH_UP, catchUp, huntTarget, newCatchUp, newDriver, pursue, PURSUIT, setRoute, slotPoint, SLOT, spawnBehind, trackRoute, wantsRoute, type Moving } from './pursuit';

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

  it('turns around for a player behind it instead of stopping there', () => {
    const cop: Moving = { p: [0, 0], heading: 0, speed: 0 };
    const player: Moving = { p: [-40, 0], heading: Math.PI, speed: 0 };
    const d = newDriver();
    for (let t = 0; t < 25; t += DT) move(cop, pursue(d, cop, player, true, TOP, DT, input()), DT);
    expect(Math.hypot(player.p[0] - cop.p[0], player.p[1] - cop.p[1])).toBeLessThan(CHASE.bustNear);
  });

  it('gets its nose off a wall: backs up and tries again until it is round', () => {
    // A wall across x = 2: the cop faces it, the player is behind the cop.
    const cop: Moving = { p: [0, 0], heading: 0, speed: 0 };
    const player: Moving = { p: [-30, 6], heading: Math.PI, speed: 0 };
    const d = newDriver();
    let backed = false;
    for (let t = 0; t < 30; t += DT) {
      const out = pursue(d, cop, player, true, TOP, DT, input());
      backed ||= out.brake === 1 && cop.speed <= 0.5;
      move(cop, out, DT);
      if (cop.p[0] > 2) [cop.p, cop.speed] = [[2, cop.p[1]], 0];
    }
    expect(backed).toBe(true);
    expect(Math.hypot(player.p[0] - cop.p[0], player.p[1] - cop.p[1])).toBeLessThan(CHASE.bustNear);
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

  it('stops and waits beside a stopped player it can see, instead of pushing it', () => {
    const cop: Moving = { p: [0, 0], heading: 0, speed: 4 };
    const player: Moving = { p: [6.5, 0], heading: 0, speed: 0 };
    const d = newDriver();
    let closest = Infinity;
    for (let t = 0; t < 5; t += DT) {
      move(cop, pursue(d, cop, player, true, TOP, DT, input()), DT);
      closest = Math.min(closest, player.p[0] - cop.p[0]);
    }
    expect(d.mode).toBe('hold');
    expect(Math.abs(cop.speed)).toBeLessThan(0.7);
    expect(closest).toBeGreaterThan(4.8);
  });

  it('ahead of a player coming at it, stops in its way instead of driving into it', () => {
    const cop: Moving = { p: [60, 0], heading: Math.PI, speed: 0 };
    const player: Moving = { p: [0, 0], heading: 0, speed: 8 };
    const d = newDriver();
    let fastest = 0;
    for (let t = 0; t < 4; t += DT) {
      move(cop, pursue(d, cop, player, true, TOP, DT, input()), DT);
      player.p = [player.p[0] + player.speed * DT, 0];
      if (cop.p[0] - player.p[0] < 20) fastest = Math.max(fastest, cop.speed);
    }
    expect(fastest).toBeLessThan(3); // never charging at the player when close
  });

  it('feels its way round things: steers off the side that is close, slows for what is ahead', () => {
    const cop: Moving = { p: [0, 0], heading: 0, speed: 10 };
    const player: Moving = { p: [200, 0], heading: 0, speed: 10 };
    const free = pursue(newDriver(), cop, player, false, TOP, DT, input());
    const right = pursue(newDriver(), cop, player, false, TOP, DT, input(), { left: Infinity, ahead: Infinity, right: 3 });
    const left = pursue(newDriver(), cop, player, false, TOP, DT, input(), { left: 3, ahead: Infinity, right: Infinity });
    expect(right.steer).toBeGreaterThan(free.steer);
    expect(left.steer).toBeLessThan(free.steer);
    const blocked = pursue(newDriver(), cop, player, false, TOP, DT, input(), { left: Infinity, ahead: 3, right: Infinity });
    expect(blocked.throttle).toBe(0);
    expect(blocked.brake).toBeGreaterThan(0);
  });

  it("keeps its place on a route that comes back past it, instead of jumping ahead", () => {
    // Round a block: the end of the route passes 5 m from its start.
    const r = route([[0, 0], [100, 0], [100, 40], [0, 40], [0, 5]]);
    expect(trackRoute(r, [2, 4], 0, 45)).toBeLessThan(10);
    expect(trackRoute(r, [2, 4], 0, r.length)).toBeGreaterThan(200); // what looking along the whole route gets
  });

  it("doesn't reverse forever when turning round", () => {
    const cop: Moving = { p: [0, 0], heading: 0, speed: 0 };
    const d = newDriver();
    let reversing = 0;
    // The player behind it, and the cop held in place (as if boxed in).
    for (let t = 0; t < 10; t += DT) {
      const out = pursue(d, cop, { p: [-40, 1], heading: 0, speed: 0 }, true, TOP, DT, input());
      if (out.brake === 1 && out.throttle === 0) reversing += DT;
    }
    expect(reversing).toBeLessThan(9);
  });

  it('out of sight, hunts from where it last saw the player, on along the way the player was going', () => {
    const last: Moving = { p: [100, 50], heading: Math.PI / 2, speed: 10 };
    expect(huntTarget(last, 0).p).toEqual([100, 50]);
    const later = huntTarget(last, 3).p;
    expect(later[0]).toBeCloseTo(100);
    expect(later[1]).toBeCloseTo(80);
    // Only so far: the player could have turned off anywhere.
    expect(huntTarget(last, 60).p[1]).toBeCloseTo(50 + 10 * PURSUIT.guessFor);
  });

  it('cuts across open ground only when the road way is much longer, or when the player is right there', () => {
    const cop: Moving = { p: [0, 0], heading: 0, speed: 10 };
    const player: Moving = { p: [40, 0], heading: 0, speed: 10 };
    // Routes end on the road by the player.
    const byRoad = (points: [number, number][]) => {
      const d = newDriver();
      setRoute(d, route(points));
      pursue(d, cop, player, true, TOP, DT, input());
      return d.mode;
    };
    expect(byRoad([[0, 0], [0, -2.5], [40, -2.5]])).toBe('route'); // round a corner: keep to the road
    expect(byRoad([[0, 0], [0, -40], [40, -40], [40, 0]])).toBe('close'); // the road goes the long way round: cut across
    const near = newDriver();
    setRoute(near, route([[0, 0], [60, 0]]));
    pursue(near, cop, { ...player, p: [PURSUIT.closeAlways - 5, 0] }, true, TOP, DT, input());
    expect(near.mode).toBe('close');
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

describe('catching up', () => {
  const rolls = (...values: number[]) => {
    let i = 0;
    return () => values[i++ % values.length];
  };

  it('rolls once each time the cop falls behind: some times a boost, some times none', () => {
    const lucky = newCatchUp();
    expect(catchUp(lucky, 200, true, rolls(0.1, 1))).toBeCloseTo(CATCH_UP.most);
    expect(catchUp(lucky, 200, true, rolls(0.99))).toBeCloseTo(CATCH_UP.most); // no second roll while behind
    const unlucky = newCatchUp();
    expect(catchUp(unlucky, 200, false, rolls(0.99, 1))).toBe(0);
  });

  it('fades out as it closes in sight, and is gone close by, which re-arms the roll', () => {
    const c = newCatchUp();
    catchUp(c, 200, true, rolls(0, 1));
    const mid = catchUp(c, (CATCH_UP.near + CATCH_UP.far) / 2, true, rolls(0));
    expect(mid).toBeCloseTo(CATCH_UP.most / 2);
    expect(catchUp(c, 20, true, rolls(0))).toBe(0);
    expect(c.rolled).toBe(false);
    // Out of sight, the whole boost, however close.
    catchUp(c, 30, false, rolls(0, 0));
    expect(catchUp(c, 30, false, rolls(0))).toBeCloseTo(CATCH_UP.least);
  });

  it('boosts the engine and top speed together, and leaves the spec alone with none', () => {
    const spec = { tuning: { engineForce: 10000, topSpeed: 40 } };
    expect(boosted(spec, 0)).toBe(spec);
    expect(boosted(spec, 0.2).tuning).toEqual({ engineForce: 12000, topSpeed: 48 });
    expect(spec.tuning.topSpeed).toBe(40);
  });
});

describe('slots round the player', () => {
  const input = (): DriveInput => ({ throttle: 0, brake: 0, steer: 0, handbrake: false });
  const player: Moving = { p: [0, 0], heading: 0, speed: 10 };
  const behind: Moving = { p: [-15, 0], heading: 0, speed: 10 };

  it('puts the doors beside the player and the spot ahead in front of it', () => {
    expect(slotPoint('left', player)).toEqual([-SLOT.doorBack, SLOT.door]);
    expect(slotPoint('right', player)).toEqual([-SLOT.doorBack, -SLOT.door]);
    expect(slotPoint('ahead', player)[0]).toBeGreaterThan(SLOT.ahead);
    expect(slotPoint('left', player, true)[1]).toBe(SLOT.looseDoor);
  });

  it('drives a cop behind up to the door it was given, and on past the player for the spot ahead', () => {
    const left = pursue(newDriver(), behind, player, true, 40, 1 / 60, input(), undefined, 'left');
    expect(left.steer).toBeGreaterThan(0);
    expect(left.throttle).toBeGreaterThan(0);
    const right = pursue(newDriver(), behind, player, true, 40, 1 / 60, input(), undefined, 'right');
    expect(right.steer).toBeLessThan(0);
    const ahead = pursue(newDriver(), { ...behind, p: [-3, 4] }, player, true, 40, 1 / 60, input(), undefined, 'ahead');
    expect(ahead.throttle).toBeGreaterThan(0);
  });

  it('eases off once it has passed its door', () => {
    const past = pursue(newDriver(), { p: [8, 3.6], heading: 0, speed: 10 }, player, true, 40, 1 / 60, input(), undefined, 'left');
    expect(past.throttle).toBe(0);
  });
});

describe('a player off the roads', () => {
  const input = (): DriveInput => ({ throttle: 0, brake: 0, steer: 0, handbrake: false });
  /** A route straight along x from 0 to 100, ending at the road nearest the player. */
  const road = (): Route => ({ points: [[0, 0], [100, 0]], acc: [0, 100], length: 100, time: 10, edges: [], from: { edge: 0, s: 0 }, to: { edge: 0, s: 100 } });

  it("drives on in from its route's end after a player in an open space, even out of sight", () => {
    const d = newDriver();
    setRoute(d, road());
    // The player 50 m off the road's end, in a plaza; the cop at the end, facing it.
    pursue(d, { p: [98, 0], heading: 0, speed: 3 }, { p: [100, 50], heading: 0, speed: 0 }, false, 30, 1 / 60, input());
    expect(d.mode).toBe('close');
  });

  it('goes straight for one it sees from further than on the roads', () => {
    const d = newDriver();
    setRoute(d, road());
    pursue(d, { p: [20, 0], heading: 0, speed: 10 }, { p: [100, 50], heading: 0, speed: 0 }, true, 30, 1 / 60, input());
    expect(d.mode).toBe('close');
    // On the roads, as far: it keeps to its route.
    const e = newDriver();
    setRoute(e, road());
    pursue(e, { p: [20, 0], heading: 0, speed: 10 }, { p: [100, 2], heading: 0, speed: 10 }, true, 30, 1 / 60, input());
    expect(e.mode).toBe('route');
  });
});

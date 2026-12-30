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
import { pursue, ROLLING } from './ai/brain';
import { CLEAR, cornerSpeed, newDriver, setRoute, trackRoute, wantsRoute, type Feelers } from './ai/driver';
import { endMove, PURSUIT_MOVES, tacticFor, type Tactic } from './ai/moves';
import { huntTarget, PURSUIT, roadGuess, roadLook, roadSlot, SEARCH, searchRing, SLOT, slotOffset, slotPoint, spawnAhead, spawnBehind, travelling, type Fit, type Moving, type SlotName } from './pursuit';
import { followGap, pitSpin, ramShove, shuntSpin, swipeShove } from './tactics';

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

  it('follows close behind at speed without swinging side to side', () => {
    // Right on its spot behind a player at 72 km/h, a meter off to one side: a gentle correction, not full lock.
    const player: Moving = { p: [0, 0], heading: 0, speed: 20 };
    const spot = slotPoint('behind', player);
    const right = pursue(newDriver(), { p: [spot[0], spot[1] - 1], heading: 0, speed: 20 }, player, true, TOP, DT, input());
    expect(right.steer).toBeGreaterThan(0);
    expect(right.steer).toBeLessThan(0.5);
    const left = pursue(newDriver(), { p: [spot[0], spot[1] + 1], heading: 0, speed: 20 }, player, true, TOP, DT, input());
    expect(left.steer).toBeLessThan(0);
    expect(left.steer).toBeGreaterThan(-0.5);
    // Driven on for a while, weaving a meter off the line, it settles onto it instead of swinging wider.
    const cop: Moving = { p: [spot[0], spot[1] - 1.5], heading: 0, speed: 20 };
    const d = newDriver();
    let widest = 0;
    for (let t = 0; t < 6; t += DT) {
      const p: Moving = { p: [player.p[0] + 20 * t, 0], heading: 0, speed: 20 };
      move(cop, pursue(d, cop, p, true, TOP, DT, input()), DT);
      if (t > 1.5) widest = Math.max(widest, Math.abs(cop.p[1]));
    }
    expect(widest).toBeLessThan(1.5);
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

  it('brakes for a corner in time like a player, and takes gentle bends fast', () => {
    const corner = route([[0, 0], [200, 0], [200, 200]]);
    // Far off: flat out. Near: slowed to about what the corner allows; on it, no slower than the slowest.
    expect(cornerSpeed(corner, 0, 30, 45)).toBe(45);
    const at = (s: number) => cornerSpeed(corner, s, 20, 45);
    expect(at(195)).toBeLessThan(13);
    expect(at(195)).toBeGreaterThanOrEqual(PURSUIT.slowest);
    // Braking for it gets harder the nearer it is: the speed allowed falls as it closes in.
    expect(at(150)).toBeGreaterThan(at(170));
    expect(at(170)).toBeGreaterThan(at(190));
    // From high speed it starts braking further back.
    expect(cornerSpeed(corner, 80, 45, 45)).toBeLessThan(45);
    // A wide sweeping bend (a 150 m radius, quarter turn): barely slower.
    const arc: Point[] = Array.from({ length: 31 }, (_, i) => [150 * Math.sin((i / 30) * (Math.PI / 2)), 150 - 150 * Math.cos((i / 30) * (Math.PI / 2))]);
    expect(cornerSpeed(route(arc), 0, 30, 45)).toBeGreaterThan(30);
  });

  it('takes a city corner at speed without running wide into the wall', () => {
    const r = route([[0, 0], [150, 0], [150, 150]]);
    const cop: Moving = { p: [0, 0], heading: 0, speed: 25 };
    const d = newDriver();
    setRoute(d, r);
    let off = 0;
    for (let t = 0; t < 20; t += DT) {
      move(cop, pursue(d, cop, { p: [150, 150], heading: Math.PI / 2, speed: 0 }, false, 45, DT, input()), DT);
      const [x, y] = cop.p;
      off = Math.max(off, Math.min(Math.hypot(x - Math.min(150, Math.max(0, x)), y), Math.hypot(x - 150, y - Math.min(150, Math.max(0, y)))));
    }
    expect(off).toBeLessThan(5);
    expect(cop.p[1]).toBeGreaterThan(60);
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
    // Something ahead with the sides clear: round it, without speeding up.
    const round = pursue(newDriver(), cop, player, false, TOP, DT, input(), { left: Infinity, ahead: 3, right: Infinity });
    expect(round.throttle).toBe(0);
    expect(Math.abs(round.steer)).toBeGreaterThan(Math.abs(free.steer));
    // Hemmed in: it brakes.
    const blocked = pursue(newDriver(), cop, player, false, TOP, DT, input(), { left: 4, ahead: 3, right: 4 });
    expect(blocked.throttle).toBe(0);
    expect(blocked.brake).toBeGreaterThan(0);
  });

  it('goes round traffic on the freer side', () => {
    const cop: Moving = { p: [0, 0], heading: 0, speed: 15 };
    const player: Moving = { p: [200, 0], heading: 0, speed: 15 };
    const left = pursue(newDriver(), cop, player, false, TOP, DT, input(), { left: Infinity, ahead: 8, right: 9 });
    const right = pursue(newDriver(), cop, player, false, TOP, DT, input(), { left: 9, ahead: 8, right: Infinity });
    expect(left.steer).toBeGreaterThan(0);
    expect(right.steer).toBeLessThan(0);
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

  it("follows a fast getaway down the player's road, not just round where they were last seen", () => {
    const graph = buildRoadGraph(JSON.parse(bgc) as MapData);
    let checked = 0;
    for (const [i, e] of graph.edges.entries()) {
      if (!e.main || e.length < 300 || Math.max(...e.z) > 0.5 || checked >= 10) continue;
      const pose = anchorPose(graph, { edge: i, s: 20 });
      const last = { p: pose.p, heading: pose.heading, speed: 45, z: 0 };
      const guess = roadGuess(graph, last, 5);
      // Down the road, about as far as the player got at that speed, and still on a road.
      const d = Math.hypot(guess.p[0] - last.p[0], guess.p[1] - last.p[1]);
      expect(d).toBeGreaterThan(45 * 5 * 0.6);
      expect(d).toBeLessThan(45 * 5 + 1);
      expect(snap(graph, guess.p)?.d ?? Infinity).toBeLessThan(e.w);
      // Only up to the guess's limit, then the search ring grows the longer they stay unseen.
      const far = Math.hypot(roadGuess(graph, last, 60).p[0] - last.p[0], roadGuess(graph, last, 60).p[1] - last.p[1]);
      expect(far).toBeLessThan(45 * PURSUIT.guessFor + 1);
      checked++;
    }
    expect(checked).toBeGreaterThan(3);
    expect(searchRing(150, PURSUIT.guessFor)).toBe(150);
    expect(searchRing(150, PURSUIT.guessFor + 10)).toBe(150 + 10 * SEARCH.grow);
    expect(searchRing(150, 600)).toBe(SEARCH.most);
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

  it('puts a spot ahead along the road the player is on, on the road', () => {
    let tried = 0;
    let good = 0;
    for (let ei = 0; ei < graph.edges.length; ei += 7) {
      const e = graph.edges[ei];
      if (!e.main || e.length < 80 || Math.max(...e.z) > 0.5) continue;
      const pose = anchorPose(graph, { edge: ei, s: e.trimStart + 5 });
      const spot = roadSlot(graph, { p: pose.p, heading: pose.heading, z: pose.z, speed: 15 }, 'ahead');
      if (!spot) continue;
      tried++;
      // On a road (within its half width of a road's middle), going the player's way-ish, ahead of them.
      const at = snap(graph, spot.p, { heading: spot.heading, reach: 30 });
      const middle = at ? anchorPose(graph, at).p : null;
      const along = (spot.p[0] - pose.p[0]) * Math.cos(pose.heading) + (spot.p[1] - pose.p[1]) * Math.sin(pose.heading);
      if (at && middle && Math.hypot(spot.p[0] - middle[0], spot.p[1] - middle[1]) <= graph.edges[at.edge].w / 2 && along > 5) good++;
    }
    expect(tried).toBeGreaterThan(20);
    expect(good).toBeGreaterThan(tried * 0.9);
    expect(roadSlot(graph, { p: [0, 0], heading: 0, z: 0, speed: 10 }, 'left')).toBeNull();
  });

  it('ahead of the player is on their own carriageway, in their lane, facing them', () => {
    let tried = 0;
    let good = 0;
    for (let ei = 0; ei < graph.edges.length; ei++) {
      const e = graph.edges[ei];
      if (!e.main || e.length < 120 || Math.max(...e.z) > 0.5) continue;
      const pose = anchorPose(graph, { edge: ei, s: e.trimStart + 5 });
      const spot = spawnAhead(graph, { p: pose.p, heading: pose.heading, z: pose.z }, 40);
      if (!spot || spot.edge !== ei) continue;
      tried++;
      // On the same edge (the player's carriageway), ahead, facing back, right of the middle the player's way.
      const along = (spot.p[0] - pose.p[0]) * Math.cos(pose.heading) + (spot.p[1] - pose.p[1]) * Math.sin(pose.heading);
      const right = (spot.p[0] - pose.p[0]) * Math.sin(pose.heading) - (spot.p[1] - pose.p[1]) * Math.cos(pose.heading);
      if (along > 30 && Math.cos(spot.heading - pose.heading) < -0.9 && (e.oneway || right > 0.5)) good++;
    }
    expect(tried).toBeGreaterThan(20);
    // The rest are bends: 40 m on, the road runs another way.
    expect(good).toBeGreaterThan(tried * 0.84);
  });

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

describe('slots round the player', () => {
  const input = (): DriveInput => ({ throttle: 0, brake: 0, steer: 0, handbrake: false });
  const player: Moving = { p: [0, 0], heading: 0, speed: 10 };
  const behind: Moving = { p: [-15, 0], heading: 0, speed: 10 };

  it('puts the doors beside the player and the spot ahead in front of it', () => {
    expect(slotPoint('left', player)).toEqual([-SLOT.doorBack, SLOT.door]);
    expect(slotPoint('right', player)).toEqual([-SLOT.doorBack, -SLOT.door]);
    expect(slotPoint('ahead', player)[0]).toBeGreaterThan(SLOT.ahead);
    expect(slotPoint('rear-left', player)[0]).toBeLessThan(slotPoint('left', player)[0]);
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

describe('a cop making its move', () => {
  const input = (): DriveInput => ({ throttle: 0, brake: 0, steer: 0, handbrake: false });
  const player: Moving = { p: [0, 0], heading: 0, speed: 15 };
  // At the player's rear corner, on the left.
  const quarter: Moving = { p: [-4, 2.2], heading: 0, speed: 15 };
  const go = (d: ReturnType<typeof newDriver>, cop: Moving, slot: SlotName, tactic: Tactic = tacticFor(1, false), who: Moving = player, feel?: Feelers, fit: Fit = 'usual') => pursue(d, cop, who, true, 40, 1 / 60, input(), feel, slot, fit, tactic);

  it('goes for the PIT it was given from the rear corner: up beside the rear wheel, then steering into it; without one it only keeps its place', () => {
    const d = newDriver();
    // Its nose still behind the player's bumper: straight on, past it.
    const up = { ...go(d, { ...quarter, p: [-6, 2.2] }, 'rear-left', tacticFor(2, false, 'pit')) };
    expect(d.move).toBe('pit');
    expect(d.mode).toBe('pit');
    expect(d.moveSide).toBe(1);
    expect(Math.abs(up.steer)).toBeLessThan(0.05);
    expect(up.throttle).toBeGreaterThan(0);
    // Beside the rear wheel: into it.
    const out = go(d, { ...quarter, p: [-3.5, 2.2] }, 'rear-left', tacticFor(2, false, 'pit'));
    expect(out.steer).toBeLessThan(0);
    // Right behind the bumper: out to the side first.
    const behind = newDriver();
    expect(go(behind, { ...quarter, p: [-6, 0.6] }, 'rear-left', tacticFor(2, false, 'pit')).steer).toBeGreaterThan(0);
    const told = newDriver();
    go(told, quarter, 'rear-left', tacticFor(4, false));
    expect(told.move).toBeNull();
    // Out of sight, or not at the corner: no.
    const blind = newDriver();
    pursue(blind, quarter, player, false, 40, 1 / 60, input(), undefined, 'rear-left', 'usual', tacticFor(3, false, 'pit'));
    expect(blind.move).toBeNull();
    const ahead = newDriver();
    go(ahead, { ...quarter, p: [6, 2.2] }, 'rear-left', tacticFor(3, false, 'pit'));
    expect(ahead.move).toBeNull();
  });

  it('makes it once a play, hit or miss, and again only in the next', () => {
    const d = newDriver();
    for (let t = 0; t < PURSUIT_MOVES.pit.for + 0.5; t += 1 / 60) go(d, quarter, 'rear-left', tacticFor(3, false, 'pit'));
    expect(d.move).toBeNull();
    expect(d.spent).toBe(true);
    go(d, quarter, 'rear-left', tacticFor(3, false));
    go(d, quarter, 'rear-left', tacticFor(3, false, 'pit'));
    expect(d.move).toBe('pit');
    // Called off halfway: it stops.
    go(d, quarter, 'rear-left', tacticFor(3, false));
    expect(d.move).toBeNull();
  });

  it('leans into the side from beside a door, and shunts from right behind', () => {
    const beside: Moving = { p: [0.5, -3.2], heading: 0, speed: 15 };
    const suv = newDriver();
    const out = go(suv, beside, 'right', tacticFor(2, true, 'ram'));
    expect(suv.move).toBe('ram');
    expect(suv.moveSide).toBe(-1);
    expect(out.steer).toBeGreaterThan(0);
    const tail = newDriver();
    go(tail, { p: [-6, 0.3], heading: 0, speed: 15 }, 'behind', tacticFor(1, false, 'shunt'));
    expect(tail.move).toBe('shunt');
  });

  it('hits harder at higher levels, the SUVs hardest', () => {
    for (const hit of [shuntSpin, pitSpin, swipeShove, ramShove]) for (const l of [1, 2, 3]) expect(hit(l + 1)).toBeGreaterThan(hit(l));
    expect(ramShove(2)).toBeGreaterThan(swipeShove(2));
  });

  it('pins a stopped player from close by when told to, else just holds', () => {
    const stopped: Moving = { p: [0, 0], heading: 0, speed: 0 };
    const near: Moving = { p: [5, 1], heading: Math.PI, speed: 0 };
    const d = newDriver();
    const out = go(d, near, 'ahead', tacticFor(2, false, 'pin'), stopped);
    expect(d.move).toBe('pin');
    expect(out.throttle).toBeGreaterThan(0);
    // Then a rest, and again.
    endMove(d);
    expect(d.spent).toBe(false);
    expect(d.moveRest).toBe(PURSUIT_MOVES.pin.rest);
    const calm = newDriver();
    go(calm, near, 'ahead', tacticFor(1, false), stopped);
    expect(calm.move).toBeNull();
    expect(calm.mode).toBe('hold');
  });

  it('charging, intercepts a player from a side street or down the road, from a standstill too', () => {
    // Coming up a side street from the right, 25 m ahead of the player.
    const cross: Moving = { p: [25, -20], heading: Math.PI / 2, speed: 12 };
    const d = newDriver();
    const out = go(d, cross, 'behind', { ...tacticFor(1, false), charge: true }, { ...player, speed: 20 });
    expect(d.move).toBe('intercept');
    expect(out.throttle).toBeGreaterThan(0);
    // Ahead of where the player is now: it turns right, toward the player's path ahead (straight at the player would be left).
    expect(out.steer).toBeLessThan(0);
    const lurk = newDriver();
    expect(go(lurk, { p: [30, -12], heading: Math.PI / 2, speed: 0 }, 'behind', { ...tacticFor(2, false), charge: true }, { ...player, speed: 20 }).throttle).toBeGreaterThan(0);
    expect(lurk.move).toBe('intercept');
    // Down the player's road, 100 m off.
    const ram = newDriver();
    go(ram, { p: [100, 1], heading: Math.PI, speed: 20 }, 'behind', { ...tacticFor(4, true), charge: true }, { ...player, speed: 20 });
    expect(ram.move).toBe('intercept');
  });

  it("head on, it has picked its line just before it gets there: a late change of lanes isn't followed", () => {
    const d = newDriver();
    const ram: Tactic = { ...tacticFor(4, true), charge: true };
    const from = (x: number): Moving => ({ p: [x, 0], heading: Math.PI, speed: 20 });
    const me: Moving = { ...player, speed: 20 };
    go(d, from(60), 'behind', ram, me);
    expect(d.line).toBeNull();
    go(d, from(30), 'behind', ram, me);
    expect(d.line).not.toBeNull();
    // The player goes a lane to the left: it drives on straight.
    expect(Math.abs(go(d, from(25), 'behind', ram, { ...me, p: [0, 4] }).steer)).toBeLessThan(0.1);
  });

  it("reads a player backing up by the way they're going, so the spots ahead are where they're backing to", () => {
    const backing: Moving = { p: [0, 0], heading: 0, speed: -8 };
    const seen = travelling(backing);
    expect(seen.speed).toBe(8);
    expect(Math.cos(seen.heading)).toBeCloseTo(-1);
    expect(travelling({ p: [0, 0], heading: 0, speed: -1 })).toEqual({ p: [0, 0], heading: 0, speed: -1 }); // creeping back: as it is
    expect(travelling({ p: [0, 0], heading: 0, speed: 8 }).heading).toBe(0);
    // The spot ahead is behind the car (where it's backing to), not off its nose.
    expect(slotPoint('ahead', seen)[0]).toBeLessThan(0);
    // A cop off the car's nose (it's backing away from it) follows instead of stopping there in a block.
    const d = newDriver();
    pursue(d, { p: [15, 0], heading: Math.PI, speed: 0 }, seen, true, TOP, DT, input(), CLEAR, 'ahead', 'usual', { ...tacticFor(1, false), ahead: 'stop' });
    expect(d.mode).not.toBe('stop');
    expect(d.stopping).toBe(false);
  });

  it('ahead of the player does what its part says: keeps its distance, eases off in front of them, or stops dead', () => {
    const ahead: Moving = { p: [16, 0.5], heading: 0, speed: 20 };
    const fast: Moving = { ...player, speed: 20 };
    const scout = newDriver();
    go(scout, ahead, 'ahead', tacticFor(3, false), fast);
    expect(scout.stopping).toBe(false);
    expect(scout.mode).toBe('close');
    const rolling = newDriver();
    expect(go(rolling, ahead, 'ahead', { ...tacticFor(3, false), ahead: 'slow' }, fast).brake).toBeGreaterThan(0);
    expect(rolling.mode).toBe('stop');
    expect(go(newDriver(), { ...ahead, speed: 20 - ROLLING.under }, 'ahead', { ...tacticFor(3, false), ahead: 'slow' }, fast).brake).toBe(0);
    const dead = go(newDriver(), ahead, 'ahead', { ...tacticFor(3, false), ahead: 'stop' }, fast);
    expect(dead.brake).toBe(1);
    expect(dead.throttle).toBe(0);
    // Off to the side, not in the player's way: no block.
    const aside = newDriver();
    go(aside, { ...ahead, p: [16, 8] }, 'ahead', { ...tacticFor(3, false), ahead: 'stop' }, fast);
    expect(aside.stopping).toBe(false);
  });

  it('pulls out to pass the player when it has to get ahead, then cuts in', () => {
    // Right behind the player in their lane, its spot ahead: it heads for the lane beside them.
    const behind: Moving = { p: [-10, 0], heading: 0, speed: 20 };
    const out = go(newDriver(), behind, 'ahead', tacticFor(1, false), { ...player, speed: 20 }, CLEAR);
    expect(Math.abs(out.steer)).toBeGreaterThan(0.2);
    expect(out.throttle).toBeGreaterThan(0);
    // The freer side: the right one clear, the left one blocked.
    expect(go(newDriver(), behind, 'ahead', tacticFor(1, false), { ...player, speed: 20 }, { left: 2, ahead: Infinity, right: Infinity }).steer).toBeLessThan(0);
  });

  it('with nothing on, keeps its distance behind, and in front of the player pulls aside to let them by', () => {
    const calm: Tactic = { ...tacticFor(4, false), calm: true };
    const close: Moving = { p: [-8, 0], heading: 0, speed: 15 };
    expect(go(newDriver(), close, 'behind', calm).throttle).toBe(0);
    expect(go(newDriver(), { ...close, p: [-25, 0] }, 'behind', calm).throttle).toBeGreaterThan(0);
    expect(Math.abs(go(newDriver(), { ...close, p: [10, 0.5] }, 'behind', calm).steer)).toBeGreaterThan(0.1);
  });

  it('spins round on the handbrake to turn back at speed', () => {
    const away: Moving = { p: [20, 0], heading: 0, speed: 12 };
    const to: Moving = { p: [0, 0], heading: Math.PI, speed: 12 };
    const driver = newDriver();
    // Caught out at first: it runs on, braking.
    const first = { ...go(driver, away, 'behind', tacticFor(1, false), to) };
    expect(first.handbrake).toBe(false);
    expect(first.brake).toBe(1);
    let out = first;
    for (let t = 0; t < PURSUIT.juked + 0.05; t += 1 / 60) out = go(driver, away, 'behind', tacticFor(1, false), to);
    expect(out.handbrake).toBe(true);
  });

  it('follows closer at higher levels, and closes up for a strike', () => {
    expect(followGap(4)).toBeLessThan(followGap(1));
    expect(slotOffset('behind', 0, 'usual', followGap(4))[0]).toBeGreaterThan(slotOffset('behind', 0, 'usual', followGap(1))[0]);
    expect(slotOffset('ahead-left', 10)[1]).toBe(SLOT.aheadSide);
    expect(slotOffset('ahead-right', 10)[1]).toBe(-SLOT.aheadSide);
    expect(slotOffset('ahead', 20, 'tight')[0]).toBeLessThan(slotOffset('ahead', 20)[0]);
    expect(slotOffset('ahead', 20, 'scout')[0]).toBeGreaterThanOrEqual(slotOffset('ahead', 20)[0]);
    expect(slotOffset('ahead', 20, 'far')[0]).toBeGreaterThan(slotOffset('ahead', 20, 'scout')[0] + 10);
    expect(slotOffset('left', 20, 'tight')[1]).toBeLessThan(slotOffset('left', 20)[1]);
  });
});

describe('looking down the road', () => {
  const graph = buildRoadGraph(JSON.parse(bgc) as MapData);

  it('says how far it is straight, and how far off the next junction is, less and less as the player drives on', () => {
    let straights = 0;
    let junctions = 0;
    for (let i = 0; i < graph.edges.length; i += 17) {
      const e = graph.edges[i];
      if (!e.main || e.length < 80) continue;
      const at = (s: number) => {
        const pose = anchorPose(graph, { edge: i, s });
        return roadLook(graph, { p: pose.p, heading: pose.heading, z: pose.z })!;
      };
      const [near, far] = [at(20), at(40)];
      if (near.straight >= 90) straights++;
      if (near.junction < Infinity && far.junction < Infinity) {
        junctions++;
        expect(near.junction).toBeLessThanOrEqual(e.length);
      }
      if (near.junction < Infinity && far.junction > 0 && far.junction < Infinity) expect(near.junction - far.junction).toBeCloseTo(20, 0);
    }
    expect(straights).toBeGreaterThan(3);
    expect(junctions).toBeGreaterThan(3);
    expect(roadLook(graph, { p: [1e5, 1e5], heading: 0, z: 0 })).toBeNull();
  });
});

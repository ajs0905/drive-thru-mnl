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
import { boosted, CATCH_UP, catchUp, cornerSpeed, cutoffTarget, endMove, huntTarget, newCatchUp, roadGuess, SEARCH, searchRing, travelling, newDriver, pursue, PURSUIT, PURSUIT_MOVES, setRoute, catchUpDistance, slotOffset, slotPoint, SLOT, spawnAhead, spawnBehind, tacticFor, ROLLING, roadSlot, trackRoute, wantsRoute, CLEAR, type Feelers, type Moving } from './pursuit';
import { followGap, MoveBudget, pitRest, pitSpin, ramRest, TACTICS } from './tactics';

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
    const spot = slotPoint('behind', player, false);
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
    expect(at(195)).toBeLessThan(11);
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
    for (let ei = 0; ei < graph.edges.length; ei += 7) {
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
    expect(good).toBeGreaterThan(tried * 0.9);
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

describe('catching up', () => {
  /** The boost after `seconds` at a distance (it eases in). */
  const settle = (c: ReturnType<typeof newCatchUp>, dist: number, seen: boolean, level: number, seconds = 5) => {
    let b = 0;
    for (let t = 0; t < seconds; t += 0.1) b = catchUp(c, dist, seen, level, 0.1);
    return b;
  };

  it("measures from the cop's spot round the player; a spot ahead still behind the player counts as further", () => {
    const player: Moving = { p: [0, 0], heading: 0, speed: 10 };
    expect(catchUpDistance([-30, 0], player, 'behind')).toBeCloseTo(30, 6);
    expect(catchUpDistance([-30, 0], player, 'ahead')).toBeGreaterThan(30 + CATCH_UP.overtake);
    const spot = slotPoint('ahead', player);
    expect(catchUpDistance([spot[0] + 1, spot[1]], player, 'ahead')).toBeCloseTo(1, 6);
  });

  it('always boosts a cop far behind, more at higher levels, easing in', () => {
    const c = newCatchUp();
    const first = catchUp(c, 300, true, 4, 0.1);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(CATCH_UP.most[3]);
    expect(settle(c, 300, true, 4)).toBeCloseTo(CATCH_UP.most[3], 6);
    expect(settle(newCatchUp(), 300, true, 1)).toBeCloseTo(CATCH_UP.most[0], 6);
  });

  it('fades out as it closes in sight, none close by; out of sight, at least part of it however close', () => {
    const c = newCatchUp();
    settle(c, 300, true, 2);
    expect(settle(c, (CATCH_UP.near + CATCH_UP.far) / 2, true, 2)).toBeCloseTo(CATCH_UP.most[1] / 2, 6);
    expect(settle(c, 20, true, 2)).toBe(0);
    expect(settle(c, 20, false, 2)).toBeCloseTo(CATCH_UP.most[1] * CATCH_UP.unseen, 6);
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

describe('moves by alert level', () => {
  const input = (): DriveInput => ({ throttle: 0, brake: 0, steer: 0, handbrake: false });
  const player: Moving = { p: [0, 0], heading: 0, speed: 15 };
  // At the player's left door, a little behind: the rear quarter.
  const quarter: Moving = { p: [-2.5, 2.2], heading: 0, speed: 15 };
  const go = (d: ReturnType<typeof newDriver>, cop: Moving, slot: 'behind' | 'left' | 'right' | 'ahead', tactic = tacticFor(1, false), who: Moving = player, feel?: Feelers) => pursue(d, cop, who, true, 40, 1 / 60, input(), feel, slot, false, tactic);

  it('goes for a PIT from the rear quarter at every level, steering into the corner, with the budget allowing', () => {
    for (const level of [1, 2, 3, 4]) {
      const d = newDriver();
      const out = go(d, quarter, 'left', tacticFor(level, false));
      expect(d.move).toBe('pit');
      expect(d.mode).toBe('pit');
      expect(d.moveSide).toBe(1);
      expect(out.steer).toBeLessThan(0);
      expect(out.throttle).toBeGreaterThan(0);
    }
    // Not with the budget spent, not out of sight.
    const spent = newDriver();
    go(spent, quarter, 'left', tacticFor(3, false, false));
    expect(spent.move).toBeNull();
    const blind = newDriver();
    pursue(blind, quarter, player, false, 40, 1 / 60, input(), undefined, 'left', false, tacticFor(3, false));
    expect(blind.move).toBeNull();
  });

  it('waits less between PITs at higher levels', () => {
    const rest = (level: number) => {
      const d = newDriver();
      go(d, quarter, 'left', tacticFor(level, false));
      endMove(d, true);
      return d.moveRest;
    };
    expect(rest(1)).toBe(pitRest(1));
    expect(rest(4)).toBe(pitRest(4));
    expect(rest(4)).toBeLessThan(rest(1));
    expect(pitSpin(4)).toBeGreaterThan(pitSpin(1));
  });

  it('rams from alongside if an SUV; otherwise a swipe, then a ram, by turns; then rests', () => {
    const beside: Moving = { p: [0.5, -3.2], heading: 0, speed: 15 };
    const suv = newDriver();
    const out = go(suv, beside, 'right', tacticFor(2, true));
    expect(suv.move).toBe('ram');
    expect(suv.moveSide).toBe(-1);
    // Into the player's side: left, toward it.
    expect(out.steer).toBeGreaterThan(0);
    endMove(suv, true);
    expect(suv.moveRest).toBe(ramRest(2));
    go(suv, beside, 'right', tacticFor(2, true));
    expect(suv.move).toBeNull();
    const sedan = newDriver();
    go(sedan, beside, 'right', tacticFor(2, false));
    expect(sedan.move).toBe('swipe');
    endMove(sedan, true);
    sedan.moveRest = 0;
    go(sedan, beside, 'right', tacticFor(2, false));
    expect(sedan.move).toBe('ram');
  });

  it('pins a stopped player from close by, from level 2', () => {
    const stopped: Moving = { p: [0, 0], heading: 0, speed: 0 };
    const near: Moving = { p: [5, 1], heading: Math.PI, speed: 0 };
    const d = newDriver();
    const out = go(d, near, 'ahead', tacticFor(2, false), stopped);
    expect(d.move).toBe('pin');
    expect(out.throttle).toBeGreaterThan(0);
    const calm = newDriver();
    go(calm, near, 'ahead', tacticFor(1, false), stopped);
    expect(calm.move).toBeNull();
    expect(calm.mode).toBe('hold');
  });

  it('intercepts a player from a side street, aiming ahead of their nose', () => {
    // Coming up a side street from the right, 25 m ahead of the player.
    const cross: Moving = { p: [25, -20], heading: Math.PI / 2, speed: 12 };
    const d = newDriver();
    const out = go(d, cross, 'behind', tacticFor(1, false), { ...player, speed: 20 });
    expect(d.move).toBe('intercept');
    expect(out.throttle).toBeGreaterThan(0);
    // Ahead of where the player is now: it turns right, toward the player's path ahead (straight at the player would be left).
    expect(out.steer).toBeLessThan(0);
  });

  it('backs into a player coming up behind it while it blocks ahead', () => {
    const ahead: Moving = { p: [9, 0.3], heading: 0, speed: 0 };
    const d = newDriver();
    const out = go(d, ahead, 'ahead', tacticFor(1, false), { ...player, speed: 10 });
    expect(d.move).toBe('reverse');
    expect(out.brake).toBe(1);
    expect(out.throttle).toBe(0);
  });

  it('backs into a fast player in time: starts further off the faster they close in', () => {
    // At 20 m/s, 25 m back is just over a second away: already backing.
    const ahead: Moving = { p: [25, 0.3], heading: 0, speed: 0 };
    const d = newDriver();
    go(d, ahead, 'ahead', tacticFor(1, false), { ...player, speed: 20 });
    expect(d.move).toBe('reverse');
    // Slow, the same gap is too far yet.
    const slow = newDriver();
    go(slow, ahead, 'ahead', tacticFor(1, false), { ...player, speed: 6 });
    expect(slow.move).not.toBe('reverse');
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
    const nose: Moving = { p: [15, 0], heading: Math.PI, speed: 0 };
    pursue(d, nose, seen, true, TOP, DT, input(), CLEAR, 'ahead');
    expect(d.mode).not.toBe('stop');
    expect(d.stopping).toBe(false);
  });

  it('gives up a move that runs out of time', () => {
    const d = newDriver();
    for (let t = 0; t < PURSUIT_MOVES.pit.for + 0.1; t += 1 / 60) go(d, quarter, 'left', tacticFor(3, false));
    expect(d.move).toBeNull();
    expect(d.moveRest).toBeGreaterThan(0);
  });

  it('blocks ahead of the player in its way: a rolling roadblock at speed, a dead stop when slow', () => {
    const ahead: Moving = { p: [20, 0.5], heading: 0, speed: 20 };
    // At 72 km/h: it rolls on a little slower than the player.
    const rolling = newDriver();
    const roll = go(rolling, ahead, 'ahead', tacticFor(1, false), { ...player, speed: 20 });
    expect(rolling.mode).toBe('stop');
    expect(roll.brake).toBeGreaterThan(0);
    const steady = newDriver();
    const keep = go(steady, { ...ahead, speed: 20 - ROLLING.under }, 'ahead', tacticFor(1, false), { ...player, speed: 20 });
    expect(keep.brake).toBe(0);
    // At 36 km/h: a dead stop.
    const dead = newDriver();
    const stop = go(dead, { ...ahead, speed: 8 }, 'ahead', tacticFor(1, false), { ...player, speed: 10 });
    expect(dead.mode).toBe('stop');
    expect(stop.brake).toBe(1);
    expect(stop.throttle).toBe(0);
    // Off to the side, not in the player's way: no block.
    const aside = newDriver();
    go(aside, { ...ahead, p: [20, 8] }, 'ahead', tacticFor(1, false), { ...player, speed: 20 });
    expect(aside.stopping).toBe(false);
  });

  it('pulls out to pass the player when it has to get ahead, then cuts in', () => {
    // Right behind the player in their lane, its spot ahead: it heads for the lane beside them.
    const behind: Moving = { p: [-10, 0], heading: 0, speed: 20 };
    const d = newDriver();
    const out = go(d, behind, 'ahead', tacticFor(1, false, false), { ...player, speed: 20 }, { left: Infinity, ahead: Infinity, right: Infinity });
    expect(Math.abs(out.steer)).toBeGreaterThan(0.2);
    expect(out.throttle).toBeGreaterThan(0);
    // The freer side: the right one clear, the left one blocked.
    const right = newDriver();
    const r = go(right, behind, 'ahead', tacticFor(1, false, false), { ...player, speed: 20 }, { left: 5, ahead: Infinity, right: Infinity });
    expect(r.steer).toBeLessThan(0);
  });

  it('shunts the back bumper from right behind, then PITs next time', () => {
    const tail: Moving = { p: [-6, 0.3], heading: 0, speed: 15 };
    const d = newDriver();
    go(d, tail, 'behind', tacticFor(2, false));
    expect(d.move).toBe('shunt');
    endMove(d, true);
    d.moveRest = 0;
    go(d, tail, 'behind', tacticFor(2, false));
    expect(d.move).toBe('pit');
  });

  it('swipes in a door squeeze whatever the budget and rest; charges out from a standstill', () => {
    const beside: Moving = { p: [0.5, 3.4], heading: 0, speed: 15 };
    const d = newDriver();
    d.moveRest = 5;
    go(d, beside, 'left', { ...tacticFor(2, false, false), squeeze: true });
    expect(d.move).toBe('swipe');
    // Waiting on a side street to the right, 30 m ahead, standing: out it charges.
    const lurk: Moving = { p: [30, -12], heading: Math.PI / 2, speed: 0 };
    const c = newDriver();
    const out = go(c, lurk, 'behind', { ...tacticFor(2, false, false), charge: true }, { ...player, speed: 20 });
    expect(c.move).toBe('intercept');
    expect(out.throttle).toBeGreaterThan(0);
  });

  it('spins round on the handbrake to turn back at speed', () => {
    const away: Moving = { p: [20, 0], heading: 0, speed: 12 };
    const out = go(newDriver(), away, 'behind', tacticFor(1, false, false), { p: [0, 0], heading: Math.PI, speed: 12 });
    expect(out.handbrake).toBe(true);
  });

  it('follows closer at higher levels', () => {
    expect(followGap(4)).toBeLessThan(followGap(1));
    expect(slotOffset('behind', 0, false, followGap(4))[0]).toBeGreaterThan(slotOffset('behind', 0, false, followGap(1))[0]);
    expect(slotOffset('ahead-left', 10)[1]).toBe(SLOT.aheadSide);
    expect(slotOffset('ahead-right', 10)[1]).toBe(-SLOT.aheadSide);
  });

  it('cuts the player off at where they will be', () => {
    const at = cutoffTarget({ p: [0, 0], heading: Math.PI / 2, speed: 20 });
    expect(at.p[0]).toBeCloseTo(0, 6);
    expect(at.p[1]).toBeCloseTo(20 * PURSUIT_MOVES.cutoff.lead, 6);
    expect(cutoffTarget({ p: [0, 0], heading: 0, speed: 0 }).p[0]).toBeGreaterThan(0);
  });
});

describe('the move budget', () => {
  it('lets only so many cops make a move at once, and gives the player a breather after a hit', () => {
    const b = new MoveBudget();
    expect(b.free(1, 0, 1)).toBe(true);
    b.begin(1);
    expect(b.free(2, 0, 1)).toBe(false);
    expect(b.free(1, 0, 1)).toBe(true);
    // Level 4: two at once.
    expect(b.free(2, 0, 4)).toBe(true);
    b.end(1, true, 10, 1);
    expect(b.moving).toBe(0);
    expect(b.free(2, 10.5, 1)).toBe(false);
    expect(b.free(2, 10 + TACTICS.budget.grace[0], 1)).toBe(true);
    b.clear();
    expect(b.free(2, 0, 1)).toBe(true);
  });
});

/**
 * The cops' driving, part by part: their pace against the player's car, keeping off each
 * other, what they notice and when, turning round in time, parking by a stopped player,
 * getting unstuck and taking bends. The chase as a whole: tests/chaseSim.test.ts; the spots,
 * routes and moves: kamote/pursuit.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { DriveInput } from '../../car/controls';
import { COP_IDS, COPS } from '../../car/cops';
import { PLAYER_CAR_IDS, PLAYER_CARS } from '../../car/playerCars';
import type { Point } from '../../map/types';
import type { Route } from '../../routing/route';
import { PURSUIT, slotPoint, type Moving } from '../pursuit';
import { PARK, pursue, SWING } from './brain';
import { CROWD, keepClear } from './crowd';
import { CLEAR, cornerSpeed, newDriver, planFrom, setRoute, takeRoute, type Feelers } from './driver';
import { tacticFor } from './moves';
import { Trail } from './trail';
import { catchingUp, catchUp, catchUpDistance, closeUp, crashedFor, PACE, pacedSpec, rushing, turnGrip } from './pace';

const DT = 1 / 60;
const TOP = 40;
const input = (): DriveInput => ({ throttle: 0, brake: 0, steer: 0, handbrake: false });

function route(points: Point[]): Route {
  const acc = [0];
  for (let i = 1; i < points.length; i++) acc.push(acc[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  return { points, acc, length: acc[acc.length - 1], time: 0, edges: [], from: { edge: 0, s: 0 }, to: { edge: 0, s: 0 } };
}

describe('the pace', () => {
  const hatch = PLAYER_CARS['hot-hatch'];
  const pull = (s: { mass: number; tuning: { engineForce: number } }) => s.tuning.engineForce / s.mass;

  it("goes by the player's car: quicker cops for a quicker car, at every level", () => {
    for (const id of COP_IDS) {
      for (const level of [1, 2, 3, 4]) {
        const tops = [...PLAYER_CAR_IDS].sort((a, b) => PLAYER_CARS[a].tuning.topSpeed - PLAYER_CARS[b].tuning.topSpeed).map((p) => pacedSpec(COPS[id], PLAYER_CARS[p], level).tuning.topSpeed);
        expect(tops, `${id} at ${level}`).toEqual([...tops].sort((a, b) => a - b));
        // Next to the player it's a little quicker than them, never by much (the slowest car gets the closest to that).
        const super_ = pacedSpec(COPS[id], PLAYER_CARS.supercar, level).tuning.topSpeed / PLAYER_CARS.supercar.tuning.topSpeed;
        expect(super_).toBeGreaterThan(0.95);
        expect(super_).toBeLessThan(1.35);
      }
    }
  });

  it('gets harder by level, and a level 1 Patrol Sedan is about even with the Hot Hatch', () => {
    const sedan = [1, 2, 3, 4].map((l) => pacedSpec(COPS['patrol-sedan'], hatch, l));
    for (let i = 1; i < 4; i++) {
      expect(sedan[i].tuning.topSpeed).toBeGreaterThan(sedan[i - 1].tuning.topSpeed);
      expect(pull(sedan[i])).toBeGreaterThanOrEqual(pull(sedan[i - 1]));
    }
    expect(sedan[0].tuning.topSpeed / hatch.tuning.topSpeed).toBeLessThan(1.11);
    expect(pull(sedan[0]) / pull(hatch)).toBeLessThan(1.11);
    // The Highway Sedan is the quickest of them.
    for (const id of COP_IDS) if (id !== 'highway-sedan') expect(pacedSpec(COPS['highway-sedan'], hatch, 3).tuning.topSpeed).toBeGreaterThan(pacedSpec(COPS[id], hatch, 3).tuning.topSpeed);
  });

  it('has the Heavy SUVs corner like the sedans once they are the chasers (level 5), and not before', () => {
    const at = (level: number) => pacedSpec(COPS['heavy-suv'], hatch, level).tuning;
    expect(at(5).maxSteer).toBe(COPS['highway-sedan'].tuning.maxSteer);
    expect(at(5).frictionSlip).toBeGreaterThanOrEqual(COPS['highway-sedan'].tuning.frictionSlip);
    expect(at(4).maxSteer).toBe(COPS['heavy-suv'].tuning.maxSteer);
    expect(at(5).topSpeed).toBeGreaterThan(at(4).topSpeed);
  });

  it('leaves the car as it was made otherwise, and gives it the tires for the engine', () => {
    const s = pacedSpec(COPS['patrol-sedan'], PLAYER_CARS.supercar, 4, 0.3);
    expect(s.mass).toBe(COPS['patrol-sedan'].mass);
    expect(s.tuning.brake).toBe(COPS['patrol-sedan'].tuning.brake);
    expect(s.tuning.frictionSlip).toBeGreaterThan(COPS['patrol-sedan'].tuning.frictionSlip);
    expect(COPS['patrol-sedan'].tuning.topSpeed).toBe(40); // the original isn't touched
  });

  it('adds more far behind, easing in, gone by the time the cop is near, and no strikes until then', () => {
    const settle = (from: number, dist: number, seen: boolean, level: number) => {
      let more = from;
      for (let t = 0; t < 5; t += 0.1) more = catchUp(more, dist, seen, level, 0.1);
      return more;
    };
    expect(catchUp(0, 300, true, 4, 0.1)).toBeCloseTo(PACE.easeFar * 0.1, 6);
    expect(catchUp(0, 40, true, 4, 0.1)).toBeCloseTo(PACE.ease * 0.1, 6);
    expect(settle(0, 300, true, 4)).toBeCloseTo(PACE.far[3], 6);
    expect(settle(0, 300, true, 1)).toBeCloseTo(PACE.far[0], 6);
    expect(settle(0.3, 9, true, 4)).toBe(0);
    expect(settle(0.2, 30, true, 2)).toBe(0);
    // From alert 3 on it still has some of it close behind; at 1 and 2 none that near.
    expect(settle(0, 30, true, 3)).toBeGreaterThan(0.1);
    expect(settle(0, 30, true, 5)).toBeGreaterThan(settle(0, 30, true, 3));
    expect(settle(0, 20, false, 2)).toBeCloseTo(PACE.far[1] * PACE.unseen, 6);
    expect(catchingUp(PACE.far[0])).toBe(true);
    expect(catchingUp(0)).toBe(false);
  });

  it('has little of its catching up left by the time it reaches the player in the manhunt', () => {
    const most = PACE.far[4];
    expect(closeUp(most, PACE.close.from + 1, 5)).toBe(most);
    expect(closeUp(most, PACE.close.touch, 5)).toBeCloseTo(PACE.close.left[4], 6);
    expect(closeUp(most, 10, 5)).toBeLessThan(closeUp(most, 14, 5));
    // Never more than it had, and the other levels as they were.
    expect(closeUp(0.1, PACE.close.touch, 5)).toBe(0.1);
    expect(closeUp(PACE.far[3], PACE.close.touch, 4)).toBe(PACE.far[3]);
  });

  it('left behind, takes the bends faster, pulls harder at speed and is back sooner after a crash', () => {
    expect(turnGrip(5, PACE.far[4])).toBeCloseTo(turnGrip(5) * (1 + PACE.bends), 6);
    expect(turnGrip(5, 0)).toBe(PACE.turn[4]);
    expect(crashedFor(10)).toBe(PACE.crashed);
    expect(crashedFor(200)).toBeCloseTo(PACE.crashedFar, 6);
    // Not from a standstill, not up close, and not at alert 1.
    expect(rushing(5, 0.9, 40)).toBeGreaterThan(1);
    expect(rushing(5, 0.9, 5)).toBe(0);
    expect(rushing(5, 0, 40)).toBe(0);
    expect(rushing(1, 0.2, 40)).toBe(0);
    const pull = (rush: number) => pacedSpec(COPS['heavy-suv'], PLAYER_CARS.hypercar, 5, 0.5, rush).tuning;
    expect(pull(1).engineForce).toBeCloseTo(pull(0).engineForce * 2, 3);
    expect(pull(1).topSpeed).toBe(pull(0).topSpeed);
  });

  it("measures from the cop's spot round the player; a spot ahead still behind the player counts as further", () => {
    const player: Moving = { p: [0, 0], heading: 0, speed: 10 };
    expect(catchUpDistance([-30, 0], player, 'behind')).toBeCloseTo(30, 6);
    expect(catchUpDistance([-30, 0], player, 'ahead')).toBeGreaterThan(30 + PACE.overtake);
    const spot = slotPoint('ahead', player);
    expect(catchUpDistance([spot[0] + 1, spot[1]], player, 'ahead')).toBeCloseTo(1, 6);
  });
});

describe('cops near each other', () => {
  const cop: Moving = { p: [0, 0], heading: 0, speed: 20 };

  it('drives no faster than it can still brake for the one in front', () => {
    const close = keepClear(cop, [{ p: [8, 0], heading: 0, speed: 12 }]);
    const far = keepClear(cop, [{ p: [24, 0], heading: 0, speed: 12 }]);
    expect(close.most).toBeGreaterThan(9);
    expect(close.most).toBeLessThan(20);
    expect(far.most).toBeGreaterThan(close.most);
    // Behind it, or well to the side: not its problem.
    expect(keepClear(cop, [{ p: [-10, 0], heading: 0, speed: 20 }]).most).toBe(Infinity);
    expect(keepClear(cop, [{ p: [8, 6], heading: 0, speed: 20 }])).toEqual({ steer: 0, most: Infinity });
  });

  it('leans away from one alongside, and steers off one about to cut across', () => {
    expect(keepClear(cop, [{ p: [1, 2.2], heading: 0, speed: 20 }]).steer).toBeLessThan(0);
    expect(keepClear(cop, [{ p: [1, -2.2], heading: 0, speed: 20 }]).steer).toBeGreaterThan(0);
    // Coming across from the left, to be in its way in a second.
    const across = keepClear(cop, [{ p: [14, 9], heading: -Math.PI / 2, speed: 9 }]);
    expect(Math.abs(across.steer)).toBeGreaterThan(0.1);
  });

  it('two head on give way to different sides of the road', () => {
    const other: Moving = { p: [22, 0], heading: Math.PI, speed: 20 };
    const [a, b] = [keepClear(cop, [other]).steer, keepClear(other, [cop]).steer];
    expect(a).not.toBe(0);
    expect(Math.sign(a)).toBe(Math.sign(b)); // both to their own right
  });

  it('never steers more than full lock, however many there are', () => {
    const crowd = Array.from({ length: 8 }, (_, i): Moving => ({ p: [2, 1 + i * 0.2], heading: 0, speed: 20 }));
    expect(Math.abs(keepClear(cop, crowd).steer)).toBeLessThanOrEqual(CROWD.steer);
  });
});

describe('what a cop does', () => {
  const at = (p: Point, heading = 0, speed = 0): Moving => ({ p, heading, speed });

  it('notices the player braking late at level 1, at once at level 4', () => {
    /** The throttle or brake (as one number) of a follower on its spot, a tenth of a second after the player brakes from 20 to 8 m/s. */
    const after = (level: number) => {
      const d = newDriver();
      const out = input();
      const tactic = tacticFor(level, false);
      const spot = slotPoint('behind', { p: [0, 0], heading: 0, speed: 20 });
      for (let i = 0; i < 10; i++) pursue(d, at(spot, 0, 20), at([0, 0], 0, 20), true, TOP, DT, out, undefined, 'behind', 'usual', tactic);
      for (let i = 0; i < 6; i++) pursue(d, at(spot, 0, 20), at([0, 0], 0, 8), true, TOP, DT, out, undefined, 'behind', 'usual', tactic);
      return out.throttle - out.brake;
    };
    expect(after(4)).toBeLessThan(after(1));
    expect(after(4)).toBeLessThan(0); // braking already
  });

  it('turns round ahead of a player coming at it fast, in time to go their way; not for a slow one, or charging them', () => {
    const run = (speed: number, charge = false, from = 130) => {
      const d = newDriver();
      pursue(d, at([from, 0], Math.PI, 12), at([0, 0], 0, speed), true, TOP, DT, input(), undefined, 'behind', 'usual', { ...tacticFor(3, false), charge });
      return d.mode;
    };
    expect(run(25)).toBe('turn');
    expect(run(SWING.faster - 3)).not.toBe('turn');
    expect(run(25, true)).not.toBe('turn');
    // Too late to get round: out of the way first, not side on across their nose.
    expect(run(25, false, 60)).not.toBe('turn');
  });

  it('caught across the player in front of them, it clears their line instead of stopping there', () => {
    for (const heading of [Math.PI / 2, -Math.PI / 2, Math.PI * 0.9]) {
      const d = newDriver();
      const out = pursue(d, at([30, 0.5], heading, 2), at([0, 0], 0, 20), true, TOP, DT, input(), undefined, 'behind', 'usual', tacticFor(3, false));
      expect(d.mode).toBe('close');
      expect(out.throttle, `${heading}`).toBeGreaterThan(0);
    }
  });

  it("follows the way the player drove, not a straight line at them, spread over the road's lanes", () => {
    // The player went ahead, then left round a corner.
    const trail = new Trail();
    for (let x = 0; x <= 40; x += 1) trail.push([x, 0]);
    for (let y = 1; y <= 25; y += 1) trail.push([40, y]);
    const player = at([40, 25], Math.PI / 2, 15);
    const aimOf = (place: number) => {
      const d = newDriver();
      pursue(d, at([5, 0], 0, 15), player, true, TOP, DT, input(), undefined, 'behind', 'usual', { ...tacticFor(4, false), trail, room: [5, 5], place });
      return d.aim;
    };
    // Still on the road it's on, not cutting the corner.
    expect(Math.abs(aimOf(0)[1])).toBeLessThan(1);
    expect(aimOf(0)[0]).toBeGreaterThan(10);
    expect(Math.abs(aimOf(2)[1] - aimOf(1)[1])).toBeGreaterThan(2);
  });

  it('goes round what is ahead on the way that is open, and stays with that side', () => {
    const drive = (feel: Feelers, d = newDriver()) => pursue(d, at([0, 0], 0, 20), at([150, 0], 0, 20), false, TOP, DT, input(), feel);
    const ahead = { ahead: 14, left: 9, right: 9, aheadSpeed: 0 };
    expect(drive({ ...ahead, nearLeft: Infinity, nearRight: 15 }).steer).toBeGreaterThan(0);
    expect(drive({ ...ahead, nearLeft: 15, nearRight: Infinity }).steer).toBeLessThan(0);
    // Now both are: the side it has taken.
    const d = newDriver();
    drive({ ...ahead, nearLeft: Infinity, nearRight: 15 }, d);
    expect(drive({ ...ahead, nearLeft: 24, nearRight: Infinity }, d).steer).toBeGreaterThan(0);
    // Hemmed in behind something moving, it slows to its speed; behind something standing, it stops.
    const shut = { ahead: 8, left: 3, right: 3, nearLeft: 8, nearRight: 8 };
    expect(drive({ ...shut, aheadSpeed: 18 }).brake).toBe(0);
    expect(drive({ ...shut, aheadSpeed: 0 }).brake).toBeGreaterThan(0.5);
  });

  it('parks where the queue ends by a stopped player, and where it can get no closer', () => {
    const player = at([0, 0]);
    const second = newDriver();
    pursue(second, at([-12.5, 0]), player, true, TOP, DT, input(), undefined, 'behind', 'usual', { ...tacticFor(4, false), place: 1 });
    expect(second.mode).toBe('hold');
    // The first in line goes on in from there; held up, it stays put instead of pushing.
    const first = newDriver();
    const out = input();
    pursue(first, at([-13, 0]), player, true, TOP, DT, out);
    expect(first.mode).toBe('close');
    expect(out.throttle).toBeGreaterThan(0);
    for (let t = 0; t < PARK.after + 0.5; t += DT) pursue(first, at([-13, 0]), player, true, TOP, DT, out);
    expect(first.mode).toBe('hold');
    expect(out.throttle).toBe(0);
    // Off again when the player is.
    pursue(first, at([-13, 0]), at([0, 0], 0, 10), true, TOP, DT, out);
    expect(first.mode).toBe('close');
  });

  it('lets a cop that has shot past its place fall back, instead of stopping in front', () => {
    const out = input();
    // Beside the player's nose, going their way, with its place behind.
    pursue(newDriver(), at([2, 4], 0, 20), at([0, 0], 0, 20), true, TOP, DT, out);
    expect(out.throttle).toBe(0);
    expect(out.handbrake).toBe(false);
  });
});

describe('getting unstuck', () => {
  it('grinding along a wall and getting nowhere counts, even while the wheels turn', () => {
    const d = newDriver();
    const out = input();
    const player: Moving = { p: [200, 0], heading: 0, speed: 0 };
    let backed = 0;
    // Creeping at 2 m/s by the speedo, back and forth within a meter.
    for (let t = 0; t < PURSUIT.nowhereFor + 1; t += DT) {
      pursue(d, { p: [Math.sin(t * 2), 0], heading: 0, speed: 2 }, player, false, TOP, DT, out);
      if (d.mode === 'back') backed += DT;
    }
    expect(backed).toBeGreaterThan(0.5);
  });

  it('backs up longer, and the other way, when it is still stuck', () => {
    const d = newDriver();
    const out = input();
    const player: Moving = { p: [200, 60], heading: 0, speed: 0 };
    const tries: { for: number; steer: number }[] = [];
    let was = false;
    for (let t = 0; t < 16; t += DT) {
      pursue(d, { p: [0, 0], heading: 0, speed: 0 }, player, false, TOP, DT, out);
      const back = d.mode === 'back';
      if (back && !was) tries.push({ for: 0, steer: Math.sign(out.steer) });
      if (back) tries[tries.length - 1].for += DT;
      was = back;
    }
    expect(tries.length).toBeGreaterThanOrEqual(3);
    expect(tries[1].for).toBeGreaterThan(tries[0].for + 0.3);
    expect(tries[1].steer).toBe(-tries[0].steer);
  });
});

describe('not driving oddly', () => {
  const at = (p: Point, heading = 0, speed = 0): Moving => ({ p, heading, speed });

  it('backs off a parked car right in front of it, instead of standing there for good', () => {
    const d = newDriver();
    const out = input();
    let backed = false;
    for (let t = 0; t < PURSUIT.stuckAfter + 1; t += DT) {
      pursue(d, at([0, 0]), at([200, 0], 0, 10), false, TOP, DT, out, { left: 2, ahead: 2, right: 2 });
      backed ||= d.mode === 'back';
    }
    expect(backed).toBe(true);
  });

  it('keeps to its road after a fast player, though they have driven on since the route was planned', () => {
    const d = newDriver();
    // Planned to where the player was, 20 m back: that isn't the player leaving the road.
    setRoute(d, route([[0, 0], [0, 60], [60, 60]]), [60, 60]);
    pursue(d, at([0, 0], Math.PI / 2, 20), at([80, 60], 0, 30), true, TOP, DT, input());
    expect(d.mode).toBe('route');
    // Planned to a player in a plaza, 40 m off the road's end: straight in after them.
    setRoute(d, route([[0, 0], [0, 60], [60, 60]]), [80, 25]);
    pursue(d, at([0, 0], Math.PI / 2, 20), at([80, 25], 0, 5), true, TOP, DT, input());
    expect(d.mode).toBe('close');
  });

  it("drives on past a row of parked cars without swerving, and leans off one it's about to scrape", () => {
    const steer = (left: number) => pursue(newDriver(), at([0, 0], 0, 25), at([300, 0], 0, 25), false, TOP, DT, input(), { ...CLEAR, left }).steer;
    expect(steer(7)).toBeCloseTo(0, 6);
    expect(steer(3)).toBeLessThan(-0.3);
  });

  it('only turns back for a new route that is much shorter than the one it is on', () => {
    const cop = at([0, 0], 0, 20);
    const on = route([[0, 0], [100, 0], [100, 100], [0, 100]]);
    const back = (length: number) => route([[0, 0], [-length / 2 + 50, 0], [-length / 2 + 50, 100], [0, 100]]);
    const taken = (length: number) => {
      const d = newDriver();
      setRoute(d, on, [0, 100]);
      const next = back(length);
      takeRoute(d, cop, next, [0, 100]);
      return d.route === next;
    };
    expect(taken(280)).toBe(false);
    expect(taken(140)).toBe(true);
  });

  it('plans from the road it is on, not from the way its nose points halfway round a corner', () => {
    const d = newDriver();
    setRoute(d, route([[-50, 0], [0, 0], [0, 50]]), [0, 50]);
    d.s = 50;
    const from = planFrom(d, at([1, 2], 0.6, 12));
    expect(from.heading).toBeCloseTo(Math.PI / 2, 6);
    expect(from.p[0]).toBeCloseTo(0, 6);
    // Knocked well off it: from where it is.
    const off = at([30, 2], 0.6, 12);
    expect(planFrom(d, off)).toBe(off);
  });

  it('turns round one way to the end, and gives up reversing with something behind it', () => {
    const d = newDriver();
    const out = input();
    const steers = new Set<number>();
    // What it's after right behind it, a hair to one side, then the other.
    for (let i = 0; i < 20; i++) {
      pursue(d, at([0, 0], 0, -2), at([-200, i % 2 ? 1 : -1], Math.PI), false, TOP, DT, out);
      steers.add(Math.sign(out.steer));
    }
    expect(d.mode).toBe('turn');
    expect(steers.size).toBe(1);
    for (let t = 0; t < PURSUIT.turnHeld + 0.2; t += DT) pursue(d, at([0, 0]), at([-200, 1], Math.PI), false, TOP, DT, out);
    expect(d.mode).not.toBe('turn');
    expect(out.throttle).toBeGreaterThan(0);
  });

});

describe('taking bends', () => {
  const bent = (angle: number): Route => route([[0, 0], [100, 0], [100 + 100 * Math.cos(angle), 100 * Math.sin(angle)]]);

  it('hardly slows for a kink where two roads join, and does for a corner', () => {
    expect(cornerSpeed(bent(0.12), 85, 35, 40)).toBeGreaterThan(38);
    expect(cornerSpeed(bent(0.35), 85, 35, 40)).toBeGreaterThan(22);
    const corner = cornerSpeed(bent(Math.PI / 2), 92, 20, 40);
    expect(corner).toBeLessThan(16);
    expect(corner).toBeGreaterThanOrEqual(PURSUIT.slowest);
  });

  it('brakes for it in time', () => {
    const r = bent(Math.PI / 2);
    expect(cornerSpeed(r, 20, 30, 40)).toBeGreaterThan(cornerSpeed(r, 60, 30, 40));
    expect(cornerSpeed(r, 60, 30, 40)).toBeGreaterThan(cornerSpeed(r, 90, 30, 40));
  });

  it('follows its route out of sight', () => {
    const d = newDriver();
    setRoute(d, bent(0));
    const out = input();
    pursue(d, { p: [0, 0], heading: 0, speed: 5 }, { p: [400, 0], heading: 0, speed: 10 }, false, TOP, DT, out);
    expect(d.mode).toBe('route');
    expect(out.throttle).toBeGreaterThan(0);
  });
});

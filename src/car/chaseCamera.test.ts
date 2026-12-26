import { describe, expect, it } from 'vitest';
import { CHASE, cameraPull, chaseView, clipDistance, compressedLift, crashShake, damp, fadePunch, LIVELY, livelyFov, livelyPull, livelyView, LOW_CEILING, lowCeilingView, punchFor, RISE, riseOver, shakeOffset, shiftIn, speedFov, stepBounce, stepRise, stepTilt, turnToward, viewDirection, roomFor, roomier } from './chaseCamera';
import { PLAYER_CARS } from './playerCars';

describe('looking back', () => {
  it('turns the view round: in front of the car, looking back past it', () => {
    const dir: [number, number] = [0, 1]; // car facing +z
    expect(viewDirection(dir, false)).toBe(dir);
    const v = chaseView([10, 0, 20], ...viewDirection(dir, true), 0);
    expect(v.position[2]).toBeCloseTo(20 + CHASE.distance);
    expect(v.position[1]).toBeCloseTo(CHASE.height);
    expect(v.lookAt[2]).toBeCloseTo(20 - CHASE.lookAhead);
  });
});

describe('chaseView', () => {
  it('sits behind and above the car, looking ahead of it', () => {
    const v = chaseView([10, 0, 20], 0, 1, 0); // car facing +z
    expect(v.position[0]).toBeCloseTo(10);
    expect(v.position[2]).toBeCloseTo(20 - CHASE.distance);
    expect(v.position[1]).toBeCloseTo(CHASE.height);
    expect(v.lookAt[2]).toBeCloseTo(20 + CHASE.lookAhead);
    expect(v.lookAt[1]).toBeLessThan(v.position[1]);
  });
  it('follows the direction it is given, normalized', () => {
    const v = chaseView([0, 5, 0], 10, 0, 0); // facing +x, not a unit vector
    expect(v.position[0]).toBeCloseTo(-CHASE.distance);
    expect(v.position[2]).toBeCloseTo(0);
    expect(v.position[1]).toBeCloseTo(5 + CHASE.height);
  });
  it('pulls back with speed, up to a limit', () => {
    const still = chaseView([0, 0, 0], 0, 1, 0).position[2];
    const fast = chaseView([0, 0, 0], 0, 1, 30).position[2];
    expect(fast).toBeLessThan(still);
    expect(chaseView([0, 0, 0], 0, 1, 500).position[2]).toBe(chaseView([0, 0, 0], 0, 1, CHASE.maxSpeed).position[2]);
    expect(chaseView([0, 0, 0], 0, 1, -30).position[2]).toBe(fast); // reversing counts the same
  });
});

describe('damp', () => {
  it('is frame rate independent', () => {
    const once = damp(4, 1 / 30);
    const twice = 1 - (1 - damp(4, 1 / 60)) ** 2;
    expect(twice).toBeCloseTo(once, 10);
    expect(damp(4, 0)).toBe(0);
    expect(damp(4, 100)).toBeCloseTo(1);
  });
});

describe('turnToward', () => {
  it('turns the short way round and returns a unit vector', () => {
    const half = turnToward([1, 0], [0, 1], 0.5);
    expect(Math.hypot(...half)).toBeCloseTo(1);
    expect(Math.atan2(half[1], half[0])).toBeCloseTo(Math.PI / 4);
    // From just above -x to just below it: a small step across the back, not the long way.
    const across = turnToward([Math.cos(3), Math.sin(3)], [Math.cos(-3), Math.sin(-3)], 0.5);
    expect(across[0]).toBeCloseTo(-1, 2);
  });
  it('keeps the old direction when the goal has no ground direction', () => {
    expect(turnToward([0, 1], [0, 0], 0.5)).toEqual([0, 1]);
  });
});

describe('camera reaction to acceleration and speed', () => {
  it('hangs back when speeding up and eases in when braking, by about a meter at most', () => {
    expect(cameraPull(0)).toBe(0);
    expect(cameraPull(4)).toBeGreaterThan(0);
    expect(cameraPull(-4)).toBeLessThan(0);
    expect(cameraPull(100)).toBe(CHASE.maxPullBack);
    expect(cameraPull(-100)).toBe(-CHASE.maxPullIn);
    expect(CHASE.maxPullIn).toBeLessThanOrEqual(1);
  });
  it('moves the camera along the car by the pull', () => {
    const base = chaseView([0, 0, 0], 0, 1, 10);
    const pulled = chaseView([0, 0, 0], 0, 1, 10, 0.8);
    expect(pulled.position[2]).toBeCloseTo(base.position[2] - 0.8);
    expect(pulled.lookAt).toEqual(base.lookAt);
  });
  it('widens the view a few degrees with speed', () => {
    expect(speedFov(0)).toBe(CHASE.fov);
    expect(speedFov(30)).toBeGreaterThan(CHASE.fov);
    expect(speedFov(1000) - CHASE.fov).toBeLessThanOrEqual(7);
    expect(speedFov(-20)).toBe(speedFov(20));
  });
});

describe('riseOver', () => {
  it('goes up only as far as it takes to see over what is behind, and no farther than the most', () => {
    expect(riseOver(() => false)).toBe(0);
    expect(riseOver((up) => up < 1.2)).toBe(1.5);
    expect(riseOver(() => true)).toBe(RISE.most);
  });
  it('goes up quickly and comes down slowly', () => {
    expect(stepRise(0, 1, 0.1)).toBeGreaterThan(0.5);
    expect(stepRise(1, 0, 0.1)).toBeGreaterThan(0.8);
  });
});

describe('clipDistance', () => {
  it('stays at full distance when nothing is in the way', () => {
    expect(clipDistance(7, null, 7, 1 / 60)).toBe(7);
  });
  it('jumps in front of a wall at once, keeping a margin', () => {
    expect(clipDistance(7, 4, 7, 1 / 60)).toBeCloseTo(4 - CHASE.clipMargin);
  });
  it('never comes closer than the minimum, even with a wall right behind the car', () => {
    expect(clipDistance(7, 0.3, 7, 1 / 60)).toBe(CHASE.minDistance);
  });
  it('eases back out once the wall is gone', () => {
    const next = clipDistance(3, null, 7, 1 / 60);
    expect(next).toBeGreaterThan(3);
    expect(next).toBeLessThan(3.3);
    let d = 3;
    for (let i = 0; i < 180; i++) d = clipDistance(d, null, 7, 1 / 60);
    expect(d).toBeCloseTo(7, 1);
  });
});

describe('crash handling', () => {
  it('reads a crash as no more than hard braking', () => {
    expect(cameraPull(-183)).toBe(cameraPull(-CHASE.maxAccel));
    expect(cameraPull(-CHASE.maxAccel)).toBeGreaterThanOrEqual(-CHASE.maxPullIn);
  });
  it('eases in only a little during the split second of a crash', () => {
    // A crash: 0.15 s at the deceleration limit, then the car is stopped.
    let pull = 0;
    let most = 0;
    for (let i = 0; i < 60; i++) {
      pull += (cameraPull(i < 9 ? -183 : 0) - pull) * damp(CHASE.pullRate, 1 / 60);
      most = Math.min(most, pull);
    }
    expect(most).toBeGreaterThan(-0.45);
  });
  it('shakes harder for harder crashes, up to a limit, and not at all for none', () => {
    expect(crashShake(0)).toBe(0);
    expect(crashShake(5)).toBeLessThan(crashShake(10));
    expect(crashShake(100)).toBe(1);
    expect(shakeOffset(0, 1.234)).toEqual([0, 0]);
    for (let t = 0; t < 1; t += 0.05) {
      const [x, y] = shakeOffset(1, t);
      expect(Math.hypot(x, y)).toBeLessThanOrEqual(CHASE.shake * Math.SQRT2 + 1e-9);
    }
  });
});

describe('compressedLift', () => {
  it('leaves the camera alone at its usual distance and lifts it over the roof when a wall presses it in', () => {
    expect(compressedLift(6)).toBe(0);
    expect(compressedLift(CHASE.liftFrom)).toBe(0);
    // Pressed all the way in, it ends up well above the roof (the view line starts at roof height, the car is about 1.7 m tall).
    const lowest = CHASE.focusHeight + compressedLift(CHASE.minDistance) - 0.5;
    expect(lowest).toBeGreaterThan(2.1);
  });
});

describe('lowCeilingView', () => {
  const car: [number, number, number] = [0, 3.4, 0];
  const view = chaseView(car, 0, 1, 20);

  it('leaves the view as it is with no ceiling', () => {
    expect(lowCeilingView(view, car, 0, 1, 6.25, 0)).toBe(view);
  });

  it('comes in close and keeps under the ceiling, all the way in', () => {
    const ceiling = 6.25;
    const low = lowCeilingView(view, car, 0, 1, ceiling, 1);
    expect(low.position[1]).toBeLessThanOrEqual(ceiling - LOW_CEILING.margin + 1e-9);
    expect(Math.hypot(low.position[0] - car[0], low.position[2] - car[2])).toBeCloseTo(LOW_CEILING.distance);
    expect(Math.hypot(view.position[0] - car[0], view.position[2] - car[2])).toBeGreaterThan(LOW_CEILING.distance);
    expect(low.lookAt[1]).toBeCloseTo(car[1] + LOW_CEILING.lookHeight);
  });

  it('eases between the two', () => {
    const half = lowCeilingView(view, car, 0, 1, 6.25, 0.5);
    const full = lowCeilingView(view, car, 0, 1, 6.25, 1);
    expect(half.position[2]).toBeLessThan(full.position[2]);
    expect(half.position[2]).toBeGreaterThan(view.position[2]);
  });
});

describe('the livelier camera', () => {
  it('backs off gently with speed: the car keeps most of its size on screen, more than with the plain view', () => {
    const back = (speed: number) => -livelyView([0, 0, 0], 0, 1, speed).position[2];
    const size = (speed: number) => 1 / (back(speed) * Math.tan((livelyFov(speed) * Math.PI) / 360));
    const plain = (speed: number) => 1 / (-chaseView([0, 0, 0], 0, 1, speed).position[2] * Math.tan((speedFov(speed) * Math.PI) / 360));
    expect(size(38) / size(0)).toBeGreaterThan(0.75);
    expect(size(38) / size(0)).toBeLessThan(0.9);
    expect(size(38) / size(0)).toBeGreaterThan(plain(38) / plain(0));
  });

  it('hangs back less than the plain one on the gas, and dips in less on the brakes', () => {
    expect(livelyPull(6)).toBeLessThan(cameraPull(6));
    expect(livelyPull(-12)).toBeGreaterThan(cameraPull(-12));
    expect(livelyPull(100)).toBe(LIVELY.pull.back);
  });

  it('dips in at an upshift and is back after it', () => {
    expect(shiftIn(-0.1)).toBe(0);
    expect(shiftIn(LIVELY.shift.time * 0.2)).toBeCloseTo(LIVELY.shift.in, 5);
    expect(shiftIn(LIVELY.shift.time)).toBe(0);
  });

  it('widens more toward top speed', () => {
    expect(livelyFov(0)).toBe(speedFov(0));
    expect(livelyFov(38)).toBeGreaterThan(speedFov(38) + 3);
  });

  it('follows the car down a landing with a small dip, then settles', () => {
    let s = { y: 1, v: -4 };
    let lowest = 1;
    for (let i = 0; i < 180; i++) {
      s = stepBounce(s, 0, 1 / 60);
      lowest = Math.min(lowest, s.y);
    }
    expect(lowest).toBeLessThan(0);
    expect(lowest).toBeGreaterThan(-0.5);
    expect(Math.abs(s.y)).toBeLessThan(0.01);
  });

  it('punches in on a crash and lets go quickly', () => {
    expect(punchFor(2)).toBe(0);
    expect(punchFor(100)).toBe(LIVELY.punch.in);
    let p = punchFor(100);
    for (let i = 0; i < 30; i++) p = fadePunch(p, 1 / 60);
    expect(p).toBeLessThan(LIVELY.punch.in * 0.1);
  });

  it('leans only slightly in a corner', () => {
    let t = 0;
    for (let i = 0; i < 120; i++) t = stepTilt(t, 30, 1 / 60);
    expect((t * 180) / Math.PI).toBeCloseTo(LIVELY.tilt.most, 1);
  });
});

describe('room for the tall ones', () => {
  it('leaves the view as it is behind a car, and goes back and up behind the van and the jeepney, over their roofs', () => {
    for (const spec of Object.values(PLAYER_CARS)) {
      const room = roomFor(spec);
      const usual = chaseView([0, 0, 0], 0, 1, 10);
      const view = roomier(usual, 0, 1, room);
      const roof = spec.cabin!.y + spec.cabin!.halfExtents[1];
      if (roof < 1.65) expect(view, spec.id).toEqual(usual);
      else {
        expect(view.position[1], spec.id).toBeGreaterThan(roof + 0.8);
        // As far behind its back bumper as behind a car's, or nearly.
        expect(-view.position[2] - spec.halfExtents[2], spec.id).toBeGreaterThan(-usual.position[2] - 2.45 - 0.01);
      }
    }
  });
});

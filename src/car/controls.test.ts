import { describe, expect, it } from 'vitest';
import { driveCommand, handbrakeDrag, inputFromKeys, KEY_BINDINGS, maxSteer, nextHeld, NO_KEYS, nextSteer, settleSpeed, STOPPING } from './controls';
import { SEDAN } from './spec';

const t = SEDAN.tuning;
const input = (o: Partial<ReturnType<typeof inputFromKeys>> = {}) => ({ throttle: 0, brake: 0, steer: 0, handbrake: false, ...o });

describe('inputFromKeys', () => {
  it('maps WASD and the arrows, left steering positive', () => {
    expect(KEY_BINDINGS.KeyW).toBe('up');
    expect(KEY_BINDINGS.ArrowLeft).toBe('left');
    expect(KEY_BINDINGS.Space).toBe('handbrake');
    expect(KEY_BINDINGS.KeyC).toBe('lookBack');
    expect(inputFromKeys({ ...NO_KEYS, lookBack: true })).toEqual(inputFromKeys(NO_KEYS)); // the camera's, not the car's
    expect(inputFromKeys({ ...NO_KEYS, up: true, left: true })).toEqual({ throttle: 1, brake: 0, steer: 1, handbrake: false });
    expect(inputFromKeys({ ...NO_KEYS, right: true })).toMatchObject({ steer: -1 });
    expect(inputFromKeys({ ...NO_KEYS, left: true, right: true })).toMatchObject({ steer: 0 });
  });
});

describe('steering', () => {
  it('has full lock when slow and less at speed', () => {
    expect(maxSteer(0, t)).toBeCloseTo(t.maxSteer);
    expect(maxSteer(t.topSpeed, t)).toBeCloseTo(t.minSteer);
    expect(maxSteer(20, t)).toBeLessThan(maxSteer(10, t));
    expect(maxSteer(-10, t)).toBe(maxSteer(10, t)); // same in reverse
  });
  it('turns the wheels at a limited rate, and back to center faster', () => {
    const dt = 1 / 60;
    const first = nextSteer(0, 1, 0, dt, t);
    expect(first).toBeCloseTo(t.steerRate * dt);
    let a = 0;
    for (let i = 0; i < 120; i++) a = nextSteer(a, 1, 0, dt, t);
    expect(a).toBeCloseTo(t.maxSteer); // reaches full lock and stays there
    expect(a - nextSteer(a, 0, 0, dt, t)).toBeCloseTo(t.steerReturn * dt);
  });
});

describe('driveCommand', () => {
  it('drives the rear wheels, fading out toward top speed', () => {
    const slow = driveCommand(input({ throttle: 1 }), 0, 0, t);
    expect(slow.engine).toBeCloseTo(t.engineForce / 2);
    expect(slow.brakeFront).toBe(0);
    expect(driveCommand(input({ throttle: 1 }), t.topSpeed * 0.9, 0, t).engine).toBeLessThan(slow.engine * 0.25);
    expect(driveCommand(input({ throttle: 1 }), t.topSpeed, 0, t).engine).toBe(0);
  });
  it('brakes while moving forward, then reverses with the same key', () => {
    const braking = driveCommand(input({ brake: 1 }), 20, 0, t);
    expect(braking.engine).toBe(0);
    expect(braking.brakeFront).toBe(t.brake);
    const reversing = driveCommand(input({ brake: 1 }), 0, 0, t);
    expect(reversing.engine).toBeLessThan(0);
    expect(reversing.brakeFront).toBe(0);
    expect(driveCommand(input({ brake: 1 }), -t.reverseSpeed, 0, t).engine).toBeCloseTo(0);
  });
  it('brakes with the throttle while rolling backward', () => {
    const c = driveCommand(input({ throttle: 1 }), -5, 0, t);
    expect(c.engine).toBe(0);
    expect(c.brakeFront).toBe(t.brake);
  });
  it('coasts with a light drag', () => {
    expect(driveCommand(input(), 15, 0, t)).toMatchObject({ engine: 0, brakeFront: t.coastBrake, brakeRear: t.coastBrake });
  });
  it('brakes the rear wheels with the handbrake and cuts the engine while it is held', () => {
    const c = driveCommand(input({ handbrake: true }), 15, 0.2, t);
    expect(c.brakeRear).toBe(t.handbrake);
    expect(c.brakeFront).toBe(t.coastBrake);
    expect(c.steer).toBe(0.2);
    expect(driveCommand(input({ handbrake: true, throttle: 1 }), 15, 0, t)).toMatchObject({ engine: 0, brakeRear: t.handbrake });
  });
  it('sets rear sideways grip from the drift assist', () => {
    expect(driveCommand(input(), 15, 0, t).rearSideFriction).toBe(t.sideFriction);
    expect(driveCommand(input(), 15, 0, t, 0).rearSideFriction).toBe(t.driftSideFriction);
  });
});

describe('stopping', () => {
  const dt = 1 / 60;
  it('finishes a stop on the brake at a steady rate, right down to 0 and never past it', () => {
    let v = STOPPING.below - 0.1;
    let steps = 0;
    while (v > 0 && steps < 1000) {
      const next = settleSpeed(v, input({ brake: 1 }), dt);
      expect(v - next).toBeCloseTo(Math.min(v, STOPPING.brake * dt), 9);
      v = next;
      steps++;
    }
    expect(v).toBe(0);
    expect(steps * dt).toBeLessThan(STOPPING.below / STOPPING.brake + 2 * dt);
  });
  it('finishes a stop the same way on the throttle rolling backward, and on the handbrake either way', () => {
    expect(settleSpeed(-1, input({ throttle: 1 }), dt)).toBeCloseTo(-1 + STOPPING.brake * dt, 9);
    expect(settleSpeed(1, input({ handbrake: true }), dt)).toBeCloseTo(1 - STOPPING.brake * dt, 9);
    expect(settleSpeed(-1, input({ handbrake: true }), dt)).toBeCloseTo(-1 + STOPPING.brake * dt, 9);
  });
  it('leaves faster driving, pulling away and reversing alone', () => {
    expect(settleSpeed(STOPPING.below + 1, input({ brake: 1 }), dt)).toBe(STOPPING.below + 1);
    expect(settleSpeed(1, input({ throttle: 1 }), dt)).toBe(1);
    expect(settleSpeed(-1, input({ brake: 1 }), dt)).toBe(-1);
    expect(settleSpeed(STOPPING.coastBelow + 1, input(), dt)).toBe(STOPPING.coastBelow + 1);
  });
  it('rolls a coasting car to a stop, gently', () => {
    expect(settleSpeed(1, input(), dt)).toBeCloseTo(1 - STOPPING.coast * dt, 9);
    expect(settleSpeed(-0.01, input(), dt)).toBe(0);
    expect(STOPPING.coast).toBeLessThan(STOPPING.brake);
  });
  it('holds the car stopped a moment on the brake before reversing', () => {
    let held = 0;
    held = nextHeld(held, input({ brake: 1 }), 5, dt);
    expect(held).toBe(0);
    for (let i = 0; i < Math.round(STOPPING.hold / 2 / dt); i++) held = nextHeld(held, input({ brake: 1 }), 0, dt);
    const waiting = driveCommand(input({ brake: 1 }), 0, 0, t, 1, held);
    expect(waiting.engine).toBe(0);
    expect(waiting.brakeFront).toBe(t.brake);
    for (let i = 0; i < Math.round(STOPPING.hold / dt); i++) held = nextHeld(held, input({ brake: 1 }), 0, dt);
    expect(driveCommand(input({ brake: 1 }), 0, 0, t, 1, held).engine).toBeLessThan(0);
    // Backing up, it keeps reversing; let go, and the next press waits again.
    held = nextHeld(held, input({ brake: 1 }), -4, dt);
    expect(driveCommand(input({ brake: 1 }), -4, 0, t, 1, held).engine).toBeLessThan(0);
    expect(nextHeld(held, input(), -4, dt)).toBe(0);
  });
  it('slows the car more on the handbrake going straight, less with steering, none at full lock', () => {
    expect(handbrakeDrag(input({ handbrake: true }), dt)).toBeCloseTo(STOPPING.handbrakeDrag * dt, 9);
    expect(handbrakeDrag(input({ handbrake: true, steer: 0.5 }), dt)).toBeCloseTo(STOPPING.handbrakeDrag * dt * 0.5, 9);
    expect(handbrakeDrag(input({ handbrake: true, steer: -1 }), dt)).toBe(0);
    expect(handbrakeDrag(input(), dt)).toBe(0);
  });
});

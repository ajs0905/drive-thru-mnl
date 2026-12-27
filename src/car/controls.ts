/**
 * Arcade handling: turns what the player presses into what the wheels do. Pure functions,
 * so the feel can be unit tested and tuned without a browser.
 *
 * - One pedal for brake and reverse: holding brake slows the car, and once it's
 *   stopped (and held there a moment, `STOPPING.hold`) the same key reverses, as in most
 *   arcade racers.
 * - Low speed (`STOPPING`): braking (or the handbrake) finishes a stop cleanly instead of
 *   fading out, and a coasting car rolls to a stop instead of creeping on.
 * - Steering lock falls off with speed, and the wheels turn toward the input at a
 *   limited rate (faster back to center), so a keyboard tap doesn't jerk the car.
 * - Engine force fades out toward the top speed instead of cutting off.
 * - The handbrake brakes the rear wheels hard and cuts the engine while held; together
 *   with the rear grip from drift.ts (which it drops) a tap while steering starts a drift.
 */
import { rearSideFriction } from './drift';
import type { Tuning } from './spec';

export interface DriveKeys {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
  /** The camera looks back past the car while held (no effect on the driving). */
  lookBack: boolean;
  /** Nitro, on a car that has it (car/nitro.ts). */
  nitro: boolean;
}

export interface DriveInput {
  /** 0..1 */
  throttle: number;
  /** 0..1 */
  brake: number;
  /** -1..1, positive steers left. */
  steer: number;
  handbrake: boolean;
}

export interface DriveCommand {
  /** Force on each rear wheel (N), positive forward. */
  engine: number;
  /** Brake impulse on each front and each rear wheel. */
  brakeFront: number;
  brakeRear: number;
  /** Front wheel angle (radians), positive left. */
  steer: number;
  /** Sideways grip of the rear tires. */
  rearSideFriction: number;
}

export const NO_KEYS: DriveKeys = { up: false, down: false, left: false, right: false, handbrake: false, lookBack: false, nitro: false };

/** Keyboard code -> the control it drives (WASD and the arrow keys, space for the handbrake, L to look back, either Shift for nitro). */
export const KEY_BINDINGS: Record<string, keyof DriveKeys> = {
  KeyW: 'up',
  ArrowUp: 'up',
  KeyS: 'down',
  ArrowDown: 'down',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  Space: 'handbrake',
  KeyL: 'lookBack',
  ShiftLeft: 'nitro',
  ShiftRight: 'nitro',
};

export function inputFromKeys(k: DriveKeys): DriveInput {
  return {
    throttle: k.up ? 1 : 0,
    brake: k.down ? 1 : 0,
    steer: (k.left ? 1 : 0) - (k.right ? 1 : 0),
    handbrake: k.handbrake,
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Steering lock at a forward speed (m/s): full when slow, down to `minSteer` at top speed. */
export function maxSteer(speed: number, t: Tuning): number {
  const f = clamp(Math.abs(speed) / t.topSpeed, 0, 1);
  return t.maxSteer + (t.minSteer - t.maxSteer) * Math.sqrt(f);
}

/** Moves the wheel angle toward what the input asks for, at a limited rate. */
export function nextSteer(current: number, input: number, speed: number, dt: number, t: Tuning): number {
  const goal = clamp(input, -1, 1) * maxSteer(speed, t);
  const returning = Math.abs(goal) < Math.abs(current) || goal * current < 0;
  const step = (returning ? t.steerReturn : t.steerRate) * dt;
  return current + clamp(goal - current, -step, step);
}

/**
 * How a car finishes a stop, the same for every car (the physics' wheel brakes fade out as
 * the car slows, so on their own a stop crawls on for a while).
 */
export const STOPPING = {
  /** Under this speed (m/s), braking against the way the car rolls, or the handbrake, takes speed off at `brake` m/s^2 straight down to a standstill. */
  below: 3,
  brake: 8,
  /** Coasting (no pedals, no handbrake) under this speed (m/s), the car rolls to a stop at `coast` m/s^2 instead of creeping on. */
  coastBelow: 2,
  coast: 1.2,
  /** Holding the brake at a standstill, reverse comes in after this long (s), so a stop stays a stop for a moment. */
  hold: 0.3,
  /** The handbrake held going straight slows the car this much more (m/s^2) on top of its rear brakes; less the more the player steers, none at full lock (so drifts are as before). */
  handbrakeDrag: 4,
};

/** The speed along the car (m/s, + forward) after this step's low-speed help (`STOPPING`): toward 0 at a steady rate, never past it. */
export function settleSpeed(speed: number, input: DriveInput, dt: number): number {
  const against = (input.brake > 0 && speed > 0) || (input.throttle > 0 && speed < 0) || input.handbrake;
  const coasting = input.throttle === 0 && input.brake === 0 && !input.handbrake;
  const rate = against && Math.abs(speed) < STOPPING.below ? STOPPING.brake : coasting && Math.abs(speed) < STOPPING.coastBelow ? STOPPING.coast : 0;
  if (!rate) return speed;
  const step = rate * dt;
  return Math.abs(speed) <= step ? 0 : speed - Math.sign(speed) * step;
}

/** How long (s) the brake has been held with the car stopped or backing (0 once let go, or rolling forward): reverse waits for `STOPPING.hold`. */
export function nextHeld(held: number, input: DriveInput, speed: number, dt: number): number {
  return input.brake > 0 && speed <= 0.5 ? held + dt : 0;
}

/** Extra slowing from the handbrake this step (m/s): `STOPPING.handbrakeDrag`, less with steering. */
export function handbrakeDrag(input: DriveInput, dt: number): number {
  return input.handbrake ? STOPPING.handbrakeDrag * (1 - clamp(Math.abs(input.steer), 0, 1)) * dt : 0;
}

/**
 * What the wheels should do this step, for an input, the car's forward speed (m/s), its
 * wheel angle, its rear grip (0 loose to 1 normal, from drift.ts), and how long the brake
 * has held it at a standstill (`nextHeld`; reverse once that's `STOPPING.hold`).
 */
export function driveCommand(input: DriveInput, speed: number, steer: number, t: Tuning, rearGrip = 1, held = Infinity): DriveCommand {
  let engine = 0;
  let brake = 0;
  if (input.throttle > 0) {
    if (speed < -0.5) brake = input.throttle * t.brake; // rolling backward: throttle brakes first
    else engine = (input.throttle * t.engineForce * clamp(1 - (speed / t.topSpeed) ** 2, 0, 1)) / 2;
  }
  if (input.brake > 0) {
    if (speed > 0.5 || held < STOPPING.hold) brake = Math.max(brake, input.brake * t.brake);
    else engine = (-input.brake * t.reverseForce * clamp(1 - (-speed / t.reverseSpeed) ** 2, 0, 1)) / 2;
  }
  if (input.throttle === 0 && input.brake === 0) brake = t.coastBrake;
  // The handbrake cuts the engine, as with the clutch in: the rear wheels are the driven
  // ones, and the physics skips a wheel's brake while it has engine force.
  if (input.handbrake) engine = 0;
  return {
    engine,
    brakeFront: brake,
    brakeRear: input.handbrake ? Math.max(brake, t.handbrake) : brake,
    steer,
    rearSideFriction: rearSideFriction(rearGrip, t),
  };
}

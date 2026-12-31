/**
 * The car model: one physics step of a car on four wheels, engine-neutral. The physics engine
 * (Rapier, physics/engines) only gives it the body (`Chassis`: where it is, how it moves,
 * pushes on it, and a ray down from each wheel); everything a car does on its wheels is here:
 *
 * - **Suspension**: a spring and damper per wheel from the ray's length (firmer compressing
 *   than extending), anti-roll bars between the two sides, a bump stop. The spring force is
 *   the tire's load, so weight moves: the nose dives under braking, the outside wheels carry
 *   more in a corner. A landing halves the pitch and roll; in the air the car falls a little
 *   faster than real, so jumps feel weighty.
 * - **Tires** (physics/tire.ts): sideways grip from the slip angle with a peak and a fall-off,
 *   along from what the drive and the brakes ask, one budget shared by both (the gas takes
 *   more of it than the brakes). Locked wheels slide the way the car is going. A little more
 *   grip at middle speeds.
 * - **Drivetrain**: an engine with a torque curve, an automatic gearbox, front, rear or all
 *   wheel drive; the drive fades out at the car's top speed. Brakes with a front share and
 *   ABS; the handbrake on the rear.
 * - **Aero**: drag and a little downforce.
 * - **Assists**, as much as each car has: steering that tightens with speed (opening up off
 *   the gas, on the brakes and while a turn is held), steering into a slide, the rear
 *   gripping more as it slides out of a drift (yaw control), a stability help that takes out
 *   the spin a car didn't ask for, traction control.
 * - **Drift**: the handbrake over drift speed starts it; an amount from 0 to 1 that builds
 *   quickly and fades slowly, so it eases in and out. While drifting the rear lets go a
 *   little, steering turns the car (in drift mode the throttle keeps its speed), and the car swinging back
 *   against the slide is damped.
 *
 * Input is the game's (car/controls.ts `DriveInput`): gas, brake (reverse once stopped),
 * steer, handbrake. Pure: no engine, three.js or React.
 */
import type { Boost } from '../car/nitro';
import type { DriveInput } from '../car/controls';
import { turning } from '../car/turning';
import { hillPull } from '../geometry/hills';
import { hypot2 } from '../map/hypot';
import { axles, inertiaOf, type Handling } from './handling';
import { combine, gripFor, lateralShare } from './tire';
import { clamp, dot, length, lerp, put, putAdd, putCross, putFlat, putRotated, putScaled, putSub, putUnit, putUnrotated, spare, v3, type Quat, type Vec3 } from './vec';

/** A wheel's hit: how far down from its mount (m), and the ground's normal. */
export interface WheelHit {
  distance: number;
  normal: Vec3;
}

/** The car's body, as the engine has it (world space; y up). */
export interface Chassis {
  position(): Vec3;
  rotation(): Quat;
  linvel(): Vec3;
  angvel(): Vec3;
  /** The center of mass, world space. */
  com(): Vec3;
  applyImpulse(impulse: Vec3, at: Vec3): void;
  applyTorqueImpulse(torque: Vec3): void;
  /** The nearest thing the wheels stand on (fixed things only, never another car or a loose prop) along a ray, written into `hit`, or null: `distance` to the ground. */
  castDown(from: Vec3, dir: Vec3, length: number, hit: WheelHit): WheelHit | null;
  /** Is there nothing of the same kind on the straight line between two points? */
  clear(from: Vec3, to: Vec3): boolean;
}

/** Each car's lean: more grip and help, as it comes, or looser and drifty. */
export type Setup = 'grip' | 'balanced' | 'drift';
const SETUP: Record<Setup, { rear: number; help: number; drift: number }> = {
  grip: { rear: 1.06, help: 1.25, drift: 0.8 },
  balanced: { rear: 1, help: 1, drift: 1 },
  drift: { rear: 0.92, help: 0.7, drift: 1.25 },
};

/** Knobs the test track turns over a car's own numbers (1: as the car comes). */
export interface Tweaks {
  grip: number;
  power: number;
  steer: number;
  driftHelp: number;
  assists: number;
}
export const NO_TWEAKS: Tweaks = { grip: 1, power: 1, steer: 1, driftHelp: 1, assists: 1 };

export interface CarOptions {
  setup: Setup;
  tweaks: Tweaks;
  /**
   * Drift mode, kept for a drift mode later (the player, 2026-12-21): the gas keeps a drift's
   * speed and can build it. Off, as in normal driving, the gas doesn't hold it: a drift bleeds
   * speed off.
   */
  driftMode: boolean;
}
export const CAR_OPTIONS: CarOptions = { setup: 'balanced', tweaks: NO_TWEAKS, driftMode: false };

/** Which way a yaw torque turns the slide angle (+1: a yaw the same sign as the slide closes it). */
const DRIFT_SIGN = 1;

/**
 * The drift, as the reference rebuild has it (no angle limit, nothing pushing the car back):
 * it starts over `from` m/s on the handbrake or with the car sliding past `slide` rad, and
 * goes on while the handbrake is held or the slide times the gas stays over `slide`. Its
 * amount builds `rise` a second and fades by the car's own `Feel.fade` (handling.ts). While drifting, the car turning deeper is
 * damped at `damp` a second times `DEEPER` of the angle (more at speed, up to `fastDamp`
 * times from `calm` to `fast` m/s), so a drift settles at an angle instead of spinning, and
 * the rear's grip is `REAR` of how hard it's steered into the slide, how fast it turns and
 * how deep it is (more of any: less grip, so nothing pulls it straight while it's held).
 */
export const DRIFT = {
  from: 13.4,
  end: 5,
  slide: 0.21,
  rise: 8,
  damp: 5,
  fastDamp: 5,
  /** Ours (the player found the copied drift too slippery): each car has its own share of the reference's rear grip loss, less from `calm` to `fast` m/s, and keeps some grip on the handbrake at speed (handling.ts `Feel`, with how a drift fades, straightens and settles). */
  calm: 18,
  fast: 42,
  /** The handbrake going straight under `from` slows the car this much more (m/s^2), less the more it steers (as in car/controls.ts). */
  handbrakeDrag: 4,
  /** Ours (the player: speeding up in a drift is for a drift mode): out of drift mode the drive drops to this share at a full drift, and none once it would speed the car up. */
  drive: 0.6,
};

/** How hard turning deeper into a drift is damped by its angle (rad, share): very little when shallow, most from about 45 degrees. */
const DEEPER: [number, number][] = [
  [0, 0],
  [0.26, 0.1],
  [0.52, 0.45],
  [0.79, 0.85],
  [1.05, 1.1],
  // Ours: firmer past about 60 degrees, so full lock on keys doesn't wind a drift round into a spin.
  [1.2, 2],
  [1.4, 3.5],
];

/** The rear's grip in a drift (a share), over 0 to 1 of (steering into it x 4 + (turning + angle) / 2) x the drift's amount. */
const REAR = [1.1, 0.95, 0.87, 0.77, 0.67, 0.6, 0.51, 0.43, 0.37, 0.34];

/** Evenly spaced values over 0 to 1, straight lines between, flat past the ends. */
function table(t: number[], x: number): number {
  const p = clamp(x, 0, 1) * (t.length - 1);
  const i = Math.min(Math.floor(p), t.length - 2);
  return lerp(t[i], t[i + 1], p - i);
}

/** Steering opens up off the gas (`offGas` more at none) and on the brakes or handbrake (`brake`), and while a turn has been held over the last `window` s (`held` more at full). */
export const STEER_OPEN = { offGas: 0.3, brake: 0.25, held: 0.2, window: 0.55 };

/** Grip by speed (m/s, multiplier): more as the speed rises, arcade style (the player found the cars hard to turn into corners at high speed). */
const GRIP_BY_SPEED: [number, number][] = [
  [0, 1.1],
  [12, 1.12],
  [25, 1.15],
  [40, 1.25],
  [55, 1.3],
];

/** A player's quick tap of the steering stays a small correction: its extra turning (car/turning.ts) rises by the power `curve`, all of it once the steering has been held this much (`CarModel.held`, 0 to 1). Going straight on it holds the road against a shove: from `pushed` of it, all of it sliding this far (`slide`, rad). On the handbrake or in a slide it starts from `sliding`. At the speed of a corner (`EASE.from`) it's `low`: from more of it, and all of it sooner. */
export const TAP = { pushed: 0.3, held: 0.6, curve: 4, slide: 0.12, sliding: 0.6, low: { from: 0.3, held: 0.55 } };

/**
 * The player's steering comes on and goes off over a moment instead of at once, so the car has some weight: pressed, the
 * first `first` of it at `quick` a second (it answers right away), the rest at `build`; let go, it's back at `back`, and
 * steered over to the other side at `over`. In a slide or on the handbrake it's as quick as the hands (`free` a second).
 * The front tires bite into the turn by it: from `least` of the most they can, rising by the power `curve`.
 *
 * All of that is for speed: none of it up to `from` m/s, where the corners are (the car turns in at once and a tap gets
 * its extra sooner, `TAP.low`), all of it from `full`.
 */
export const EASE = { first: 0.3, quick: 8, build: 3.2, back: 6.5, over: 9, free: 30, least: 0.12, curve: 1.3, from: 22, full: 29 };

/** How much weight the player's steering has at this speed (m/s), 0 to 1 (`EASE.from` to `EASE.full`). */
export function steerWeight(speed: number): number {
  const k = clamp((speed - EASE.from) / (EASE.full - EASE.from), 0, 1);
  return k * k * (3 - 2 * k);
}

/** Turning hard at speed costs the player some of it: from `from` m/s^2 sideways, all of it (`most` m/s^2) at `full`, over `above` m/s. */
export const SCRUB = { from: 16, full: 32, most: 1.8, above: 14 };

/** The steering `e` a moment `dt` later, for hands at `to` (-1 to 1), with this much weight (0: as quick as the hands; `EASE`). */
export function easeSteer(e: number, to: number, weight: number, dt: number): number {
  const E = EASE;
  let left = dt;
  let now = e;
  for (let k = 0; k < 4 && left > 1e-6 && now !== to; k++) {
    const against = now !== 0 && Math.sign(to) !== Math.sign(now);
    const more = !against && Math.abs(to) > Math.abs(now);
    // One piece at a time, each at its own speed.
    const goal = against ? 0 : more && Math.abs(now) < E.first ? Math.sign(to) * Math.min(E.first, Math.abs(to)) : to;
    const slow = against ? (to === 0 ? E.back : E.over) : more ? (Math.abs(now) < E.first ? E.quick : E.build) : E.back;
    const rate = 1 / lerp(1 / E.free, 1 / slow, weight);
    const need = Math.abs(goal - now) / rate;
    now = need <= left ? goal : now + Math.sign(goal - now) * rate * left;
    left -= Math.min(need, left);
  }
  return now;
}

/** The tail stepping out on the gas (handling.ts `Feel.tail`): all of it up to `full` m/s, none from `none`, and none left of it once it slides `most` rad (short of `DRIFT.slide`), so it never turns into a drift by itself. */
export const TAIL = { full: 20, none: 45, most: 0.17 };

/**
 * The handbrake that drags (handling.ts `handbrake`, the player's cars): the share of the rear tires' grip it
 * takes along, how hard turning is held back while it's on and more with the steering let go (a second), so the
 * tail stops coming round. Pulled into a turn, the tail steps out at once: a push round (`kick`) for `kicks` s. Let go, the car is pulled straight for `catches` s (as hard as its grip comes back, its
 * swing damped `swing` a second), and a slide only goes on as a drift past `on` rad with the wheel turned over `turn`.
 */
const DRAG_BRAKE = { along: 0.75, turning: 0.6, loose: 5, on: 0.45, turn: 0.5, catches: 0.6, swing: 2.5, kicks: 0.3 };
/**
 * The handbrake turns the car, not only its nose: on it (and for the moment it's caught after, `DRAG_BRAKE.catches`)
 * the way the car goes comes round to where it points, `pull` of the angle between them a second, at most `most`
 * (rad/s, slow and at speed). Without it the car slid straight on, side first. `spin`: how much the nose keeps coming
 * round with the steering held over (rad/s^2).
 */
export const CARVE = { pull: 1.7, most: [1.1, 0.8] as [number, number], spin: 3.4 };
/**
 * A cop in a chase that slides without having been hit (out of a turn round, off a bend) gets hold again: past `from`
 * rad of slide the way it goes comes round to its nose, `pull` of the angle a second, at most `most` (rad/s).
 */
export const HOLD_ON = { from: 0.06, pull: 5, most: 1.8 };
/**
 * On a hill. Off the gas a car is held where it stands: nothing pulls it under `still` m/s, all of it from `rolls` on.
 * The most a crest or a dip lifts or presses it (m/s^2), and how fast it's felt (a second), so it never jolts.
 */
const HILL = { still: 0.4, rolls: 2.5, most: 2, felt: 10 };
/**
 * Braking never spins the player's cars, whatever they're steered into or stand on: past `from` rad of slide they're turned back
 * (`back`, rad/s^2 for each rad) and their swing is taken out (`swing`, a second). The handbrake is for sliding.
 */
const STRAIGHT_BRAKES = { from: 0.14, back: 45, swing: 7 };
/** The brake pedal only starts to reverse once the car is under this speed whichever way it moves (m/s): spun round, it still brakes. */
const REVERSES = 1.5;
/** In the air the car falls this much faster than gravity (m/s^2), and a landing takes this share of its pitch and roll out. */
export const AIR = { fall: 3, landing: 0.5 };

/** Straight lines between (x, y) points, flat past the ends. */
function graph(g: [number, number][], x: number): number {
  if (x <= g[0][0]) return g[0][1];
  for (let i = 1; i < g.length; i++) if (x <= g[i][0]) return lerp(g[i - 1][1], g[i][1], (x - g[i - 1][0]) / (g[i][0] - g[i - 1][0]));
  return g[g.length - 1][1];
}

/** A change in pitch and roll faster than this in one step (rad/s) is a hit, not the suspension; with wheels off the ground, this share of the pitch and roll (times `steady`) goes each step. */
export const STEADY = { jump: 0.6, air: 0.1 };

/** The turn-in help (car.ts step): from this speed (m/s), toward a turn of at most `most` rad/s or `accel` m/s^2 over the speed, closing `rate` of the gap a second (times the brake pedal, or `coast` off the gas). */
export const TURN_IN = { from: 3, most: 1.2, accel: 12, rate: 8, coast: 0.4 };

/** Pulling away, the engine runs at least this share of the way from idle to its peak torque (the clutch slips), so first gear pulls hard from a standstill. */
export const LAUNCH = 0.8;

/** ABS keeps the grip the corner needs and brakes with what's left, but with at least this share of the tire's grip (braking into a corner still turns the car, as the old one did). */
const ABS_FLOOR = 0.35;

/** A `calm` car (handling.ts): each wheel stops at most this share of its own sideways motion in a step, and how far its dampers hold back from overdoing it (1: one corner alone; more: with the others). */
export const CALM = { stop: 0.25, damper: 3 };

/** Getting round something (`CarModel.planted`): this much more grip sideways, and how hard a slide is straightened (a second, per radian) and its swing damped (a second). */
export const PLANTED = { grip: 0.25, straighten: 14, damp: 4 };

/**
 * A cop surging (a slingshot, catching up) without its body showing it: the pull builds by at
 * most `jerk` m/s^2 a second to at most `most` m/s^2, a gear change doesn't cut it, and the tires' forces act this
 * much (`level`) of the way up to the center of mass, so the nose doesn't rear up and drop.
 */
export const SMOOTH = { jerk: 30, most: 22, level: 0.96 };

/** Knocked about (`CarModel.knocked`): the assists come back over `back` s, and for `noDrift` s after them only the handbrake starts a drift. */
export const LOOSE = { back: 0.25, noDrift: 1.6 };

/**
 * Shoved by a cop's car (`CarModel.shoved`): for `time` s the tires bite, `grip` more sideways, and
 * the turn it was given dies down (`spin` a second), so the car is pushed across the road and
 * held there by the cop's, not thrown off as if on ice. It eases out over the last `back` s.
 */
export const SHOVED = { time: 0.9, back: 0.3, grip: 1.3, spin: 7 };

/**
 * Cops up against the car (`CarModel.pressed`: how many in the way it's driving, weighed by alert
 * level, and how many rubbing along its sides). One in the way takes `each` of its pull (1 / (1 + each * n),
 * never under `least`), under `under` m/s, none of it `fade` m/s over that: its wheels spin against it.
 * Ones along its sides slow it by `drag` m/s^2 each, `most` in all and never over `share` of its own pull, from `slow` m/s up to `fast`.
 * All of it only while they touch: it comes on in `on` s and is gone `off` s after, however many
 * there were, so an open way out is a real one.
 */
export const PINNED = { each: 0.9, least: 0.3, under: 15, fade: 4, on: 0.1, off: 0.2, drag: 0.5, most: 4, share: 0.45, slow: 3, fast: 26 };

/** At speed, the front wheels turn at most this many times their tires' peak slip angle away from where the front of the car is going. */
export const STEER_SLIP = 1.15;

/** The tire's shape, felt by rays down from points along it: ahead of and behind its middle, as shares of its radius. The round tire sits as high as the highest ground under it needs, so its front climbs a curb before its middle gets there. */
export const TIRE_RAYS = [0, -0.25, 0.25, -0.5, 0.5, -0.7, 0.7, -0.9, 0.9];
const TIRE_RAYS_BY_COUNT: Record<number, number[]> = { 1: [0], 3: [0, -0.7, 0.7], 5: [0, -0.45, 0.45, -0.8, 0.8], 9: TIRE_RAYS };

/**
 * Slowing down, as the reference rebuild does it: off both pedals under `coast` m/s (`reverse`
 * backing up) the brakes come on by themselves, from `least` of full at that speed to `most`
 * of it at a standstill (ours: softer than the reference's full brakes), so a coasting car
 * eases to a stop; and the air's drag doubles off the
 * gas. Reverse comes in after the brake is held `hold` s at a standstill; going straight on
 * the handbrake under `below` m/s it only slows. Rolling resistance: `roll` of the weight.
 */
export const STOPPING = { coast: 8, reverse: 10, least: 0.05, most: 0.45, below: 3, hold: 0.15, roll: 0.02, turning: 0.8 };

/**
 * Even ground: one ray down from each wheel's middle, and one line along each side of the car
 * `over` m above where they meet the ground, from behind the back tire to where the front one
 * will be after the step. Nothing on the line, and no wheel's ground more than `step` m off
 * where it was, and the round tire stands right under its middle: no need to feel its shape
 * (`TIRE_RAYS`, more of them the faster it goes). Otherwise its shape is felt, and for `keep` s
 * after, so a tire coming down off a curb still rests on it.
 */
export const EVEN = { over: 0.02, step: 0.015, keep: 0.25 };

/** What a wheel is doing, for drawing it and the readouts. */
export interface WheelState {
  contact: boolean;
  /** Spring length (m), spin angle (rad), steer angle (rad). */
  length: number;
  spin: number;
  steer: number;
  /** Load (N), slip angle (rad), share of its grip in use (over 1: sliding), spinning or locked. */
  load: number;
  slip: number;
  use: number;
  slipping: boolean;
}

export interface CarTelemetry {
  /** Forward speed (m/s, negative backing up), the body's slip angle (rad, + sliding to its left), yaw rate (rad/s). */
  speed: number;
  slip: number;
  yaw: number;
  gear: number;
  rpm: number;
  drifting: boolean;
  braking: boolean;
  reversing: boolean;
  /** Acceleration in the car's frame (m/s^2): forward and to its left. */
  accel: { forward: number; left: number };
}

/** Engine torque as a share of its peak at an engine speed (rpm). */
export function torqueShare(e: Handling['engine'], rpm: number): number {
  if (rpm <= e.peak) return lerp(0.62, 1, clamp((rpm - e.idle) / (e.peak - e.idle), 0, 1));
  return lerp(1, 0.72, clamp((rpm - e.peak) / (e.red - e.peak), 0, 1));
}

/**
 * How hard a car pulls for its weight (m/s^2): its engine's drive through the best gear,
 * averaged from walking pace to near its top speed. A chase paces a cop's pull to the
 * player's by these (scene/copBody.ts).
 */
export function pullPerKg(h: Handling): number {
  const known = PULLS.get(h);
  if (known !== undefined) return known;
  const e = h.engine;
  const r = h.wheelRadius;
  let sum = 0;
  let n = 0;
  for (let v = 3; v <= e.top * 0.9; v += 1) {
    let best = 0;
    for (const g of e.gears) {
      const rpm = (v / r) * g * e.final * (60 / (2 * Math.PI));
      if (rpm > e.red) continue;
      best = Math.max(best, (e.torque * torqueShare(e, Math.max(rpm, e.idle)) * g * e.final * 0.9) / r);
    }
    sum += best / h.mass;
    n++;
  }
  const out = n > 0 ? sum / n : 0;
  PULLS.set(h, out);
  return out;
}
const PULLS = new WeakMap<Handling, number>();

/** Vectors every car's step works with, one car at a time (vec.ts `spare`): the car's own directions, the ground's under a wheel, and a few for a moment. */
const [UP, FWD, LEFT, DOWN, ROLL, SIDE, ARM, CONTACT, AT, FROM, SPEED, FLAT, FORCE, PUSH, SPIN, SUM, S1, S2] = Array.from({ length: 18 }, spare);
const [FRONT_ON, FRONT_AT, BACK_ON, BACK_AT, LINE] = Array.from({ length: 5 }, spare);
/** The most wheels a car has. */
const WHEELS = 4;
const newHit = (): WheelHit => ({ distance: 0, normal: v3() });
/** Per wheel, this step: its mount, what's under its middle, what it stands on (null: nothing in reach), how far its center is from the mount, how much its spring is pressed, and its load. */
const MOUNTS = Array.from({ length: WHEELS }, spare);
const UNDER = Array.from({ length: WHEELS }, newHit);
const BEST = Array.from({ length: WHEELS }, newHit);
const FELT = newHit();
const STANDS: (WheelHit | null)[] = [null, null, null, null];
const CENTERS = new Float64Array(WHEELS);
const COMP = new Float64Array(WHEELS);
const LOADS = new Float64Array(WHEELS);
/** The body's inertia this step (kg m^2, its own x, y, z), and how it's turned. */
const INERTIA = new Float64Array(3);
let TURN: Quat = { x: 0, y: 0, z: 0, w: 1 };

/** What a push of 1 at `arm` (from the center of mass) toward `dir` moves there, for a body of mass `m`: 1 over the mass it feels. */
function give(m: number, arm: Vec3, dir: Vec3): number {
  putCross(S1, arm, dir);
  putUnrotated(S1, TURN, S1);
  putRotated(S1, TURN, S1.x / INERTIA[0], S1.y / INERTIA[1], S1.z / INERTIA[2]);
  return 1 / m + dot(dir, putCross(S1, S1, arm));
}

export class CarModel {
  /** Its handling. Only the tires and steering may change once it's made (a chase's chasers, scene/copBody.ts): its mass and size are taken from it at the start. */
  h: Handling;
  readonly wheels: WheelState[];
  readonly telemetry: CarTelemetry = { speed: 0, slip: 0, yaw: 0, gear: 1, rpm: 0, drifting: false, braking: false, reversing: false, accel: { forward: 0, left: 0 } };
  /** Mass properties (kg, kg m^2) and the center of mass in the car frame, for the engine to build the body with. */
  readonly mass: number;
  readonly inertia: [number, number, number];
  readonly comLocal: Vec3;

  private steer = 0;
  /** The player's steering as it comes on (`easeSteer`). */
  private eased = 0;
  private gear = 1;
  private shiftLeft = 0;
  private reversing = false;
  private brakeHeld = 0;
  private drifting = false;
  /** How much it's drifting (0 to 1): builds quickly once a drift starts, fades slowly after. */
  private amount = 0;
  /** The slowest the drift has been (m/s, plus a little): out of drift mode the drive stops there, so it never speeds up in a drift. */
  private entry = 0;
  /** The rear's sideways grip in a drift (1: all of it), as the game's drift has it. */
  private grip = 1;
  /** How long since the handbrake was let go it's still pulled straight (s). */
  private catching = 0;
  /** How much lighter (or less than 0: heavier) the hill makes it (m/s^2). */
  private away = 0;
  /** How long the handbrake has been held in this slide (s). */
  private pulledFor = 0;
  /** The steering input's average over `STEER_OPEN.window` (unsigned). */
  private held = 0;
  /** Wheels on the ground last step. */
  private onGround = 0;
  /** Its speed at the last step, and is there one (not right after a reset)? */
  private readonly lastVel: Vec3 = v3(0, 0, 0);
  private moved = false;
  /** The body's turning (car frame) after the last step's own pushes: a sudden change since then came from a hit. `spun`: is there one (`letRoll`)? */
  private readonly lastSpin: Vec3 = v3(0, 0, 0);
  private spun = false;

  /** In a crash (set by the game each step, playerCar.ts): the tires' sideways force acts at the ground, so a hard hit from the side can trip the car over. */
  crashing = false;

  /** Knocked about (`knocked`): the assists that hold it straight let go for this long (s), and a slide doesn't start a drift for this long. */
  private loose = -LOOSE.back;
  private hitFor = 0;
  /** Shoved by a cop (`SHOVED`): seconds of it left. */
  private biting = 0;
  /** Cops up against it (`PINNED`), this step: in front, behind, and along its sides. */
  pressed = { ahead: 0, behind: 0, beside: 0 };
  /** How much of its pull that takes, and how much it slows it (m/s^2), eased. */
  private pinned = 0;
  private rubbed = 0;

  /**
   * Hit so it should turn (a PIT, the player into a cop's rear corner): for `time` s the
   * stability help and yaw control let the car go, then come back; and for `LOOSE.noDrift` s
   * more the slide isn't taken for a drift, so countersteering catches it on full grip.
   */
  knocked(time: number) {
    this.loose = Math.max(this.loose, time);
    this.hitFor = Math.max(this.hitFor, time + LOOSE.noDrift);
    if (this.drifting && this.amount < 0.5) this.drifting = false;
  }

  /** Shoved by a cop's car (`SHOVED`): the tires bite, and the slide isn't taken for a drift. */
  shoved() {
    this.biting = SHOVED.time;
    this.hitFor = Math.max(this.hitFor, LOOSE.noDrift);
  }

  /** A roll given on purpose since the last step (a takedown, a hard crash): the steady assist leaves it be. */
  letRoll() {
    this.spun = false;
  }
  private readonly springK: number[];
  private readonly damperC: number[];
  private readonly mountY: number[];
  private readonly nominal: number[];
  private readonly ax: ReturnType<typeof axles>;

  constructor(h: Handling) {
    this.h = h;
    this.mass = h.mass;
    this.inertia = inertiaOf(h);
    this.comLocal = v3(0, h.cgHeight, h.cgZ);
    this.ax = axles(h);
    const g = 9.81;
    const perWheel = h.wheels.map((w) => (w.front ? this.ax.frontShare : 1 - this.ax.frontShare) / 2);
    this.nominal = perWheel.map((s) => s * h.mass * g);
    this.springK = h.wheels.map((w, i) => {
      const f = w.front ? h.suspension.hz[0] : h.suspension.hz[1];
      return perWheel[i] * h.mass * (2 * Math.PI * f) ** 2;
    });
    this.damperC = this.springK.map((k, i) => 2 * h.suspension.damping * Math.sqrt(k * perWheel[i] * h.mass));
    // The mount, so that at rest (sagged under its share of the weight) the wheel center sits at `wheelY`.
    this.mountY = this.springK.map((k, i) => h.wheelY + h.suspension.free - this.nominal[i] / k);
    this.sides = [true, false].map((left) => {
      let [front, back] = [-1, -1];
      h.wheels.forEach((w, i) => {
        if (w.x > 0 !== left) return;
        if (w.front) front = i;
        else back = i;
      });
      return [front, back];
    });
    this.pairs = [true, false].flatMap((front) => {
      const [a, b, ...more] = h.wheels.flatMap((w, i) => (w.front === front ? [i] : []));
      if (b === undefined || more.length) return [];
      return [h.wheels[a].x > 0 ? { a, b, front } : { a: b, b: a, front }];
    });
    this.wheels = h.wheels.map(() => ({ contact: false, length: h.suspension.free, spin: 0, steer: 0, load: 0, slip: 0, use: 0, slipping: false }));
  }

  /** Where a wheel's spring is mounted, car frame. */
  mount(i: number): Vec3 {
    const w = this.h.wheels[i];
    return v3(w.x, this.mountY[i], w.z);
  }
  /** Each side's front and back wheel (`isEven`), and each axle's two, the left one first (the anti-roll bars). None of a side or an axle without two. */
  private readonly sides: [number, number][];
  private readonly pairs: { a: number; b: number; front: boolean }[];

  /** The wheel center's height in the car frame (for drawing it). */
  wheelCenterY(i: number): number {
    return this.mountY[i] - this.wheels[i].length;
  }

  /**
   * Its weight, a share of its mass (a cop's changes with what it's doing; the engine body
   * gets the rest as added mass): springs, dampers, brakes, the engine and every push scale
   * with it, so it handles the same, only heavier in a hit.
   */
  weight = 1;
  /** Nitro's push (car/nitro.ts), as shares more; all 0 without it, and then it changes nothing. */
  boost: Boost = { pull: 0, top: 0, grip: 0 };
  /** A chase's pace (a cop's, kamote/ai/pace.ts): its top speed (m/s; null: its own), its pull (a share of its own) and its tires' grip for pulling (a share: more pull than they were made for would only spin them). `smooth` (0 to 1): how much of a surge is smoothed out (`SMOOTH`). */
  pace: { top: number | null; power: number; grip: number; turn: number; smooth: number; brake?: number; lock?: number } = { top: null, power: 1, grip: 1, turn: 1, smooth: 0 };
  /** The speed its own tires gave it last step (m/s, world space): not a crash, however hard it pulls (playerCar.ts). */
  readonly own: Vec3 = v3(0, 0, 0);
  /** The pull it's at (m/s^2), eased in while smooth. */
  private pulled = 0;

  /** Planted (0 to 1): getting round something at speed, it grips more sideways and its slide and swing are damped (`PLANTED`), so it settles on its line instead of fishtailing. */
  planted = 0;
  /** Upshifts so far (a counter, so the drawing can notice one between frames). */
  upshifts = 0;
  /** Each wheel's contact point's height (world y) at the last step, or null off the ground. */
  readonly contactY: (number | null)[] = [];

  /** Too far off for anyone to see how its wheels stand: one ray a tire, wherever it drives. */
  coarse = false;
  /** Feeling the tires' shape for this much longer (s, `EVEN`), and how far down the ground was under each wheel's middle at the last step (m; null: none in reach). */
  private rough = 0;
  private readonly under: (number | null)[] = [];

  /** Is the ground the car stands on even, from behind its back tires to where the front ones will be after this step (`EVEN`)? `under`: what's under each wheel's middle. */
  private isEven(ch: Chassis, fwd: Vec3, ahead: number): boolean {
    const r = this.h.wheelRadius;
    for (let i = 0; i < this.h.wheels.length; i++) {
      const [u, was] = [STANDS[i], this.under[i]];
      if (!u || u.normal.y < 0.9 || was == null || Math.abs(u.distance - was) > EVEN.step) return false;
    }
    const on = 0.9 * r + Math.max(0, ahead);
    const behind = 0.9 * r + Math.max(0, -ahead);
    for (const [front, back] of this.sides) {
      if (front < 0 || back < 0) return false;
      // Just over the ground, where the two rays met it.
      putAdd(FRONT_AT, MOUNTS[front], UP, r - STANDS[front]!.distance + EVEN.over);
      putAdd(BACK_AT, MOUNTS[back], UP, r - STANDS[back]!.distance + EVEN.over);
      putUnit(LINE, putSub(LINE, FRONT_AT, BACK_AT));
      if (dot(LINE, fwd) < 0.9 || !ch.clear(putAdd(BACK_ON, BACK_AT, LINE, -behind), putAdd(FRONT_ON, FRONT_AT, LINE, on))) return false;
    }
    return true;
  }

  /** The last step's length (s), and the body's speed along its up then: the wheels are worked out before the engine moves the body, so drawn on the moved body they're this far behind (`drawnCenterY`). */
  lastDt = 0;
  lastRise = 0;

  /** Each wheel's center's distance from its mount to the ground under it at the last step (m; Infinity: no ground in reach). */
  private readonly reach: number[] = [];

  /** The wheel center's height for drawing on the body as it is now: on the ground, even landing fast. */
  drawnCenterY(i: number): number {
    const c = this.reach[i];
    if (c === undefined || !Number.isFinite(c)) return this.wheelCenterY(i);
    const now = c + this.lastRise * this.lastDt;
    return this.mountY[i] - clamp(now, 0, this.h.suspension.free);
  }

  /** Back to standing still (after a reset). */
  reset() {
    this.steer = this.eased = 0;
    this.gear = 1;
    this.shiftLeft = 0;
    this.pulled = 0;
    put(this.own, 0, 0, 0);
    this.reversing = false;
    this.brakeHeld = 0;
    this.drifting = false;
    this.amount = 0;
    this.grip = 1;
    this.catching = this.pulledFor = this.away = 0;
    this.held = 0;
    this.loose = -LOOSE.back;
    this.biting = 0;
    this.hitFor = 0;
    this.onGround = 0;
    this.moved = false;
    this.spun = false;
    this.rough = 0;
    this.under.length = 0;
  }

  /** A gear's ratio, final drive and all (backing up: reverse's), and the engine's speed in it at a road speed. */
  private ratio(g: number): number {
    const e = this.h.engine;
    return (this.reversing ? e.reverse : e.gears[g - 1]) * e.final;
  }
  private rpmAt(speed: number, g: number): number {
    return (Math.abs(speed) / this.h.wheelRadius) * this.ratio(g) * (60 / (2 * Math.PI));
  }

  /** One step: reads the body, works out every force and pushes the body. Call before the engine steps its world. */
  step(ch: Chassis, hands: DriveInput, dt: number, opts: CarOptions = CAR_OPTIONS) {
    const h = this.h;
    const tw = opts.tweaks;
    // Its weight now (a cop's, by what it's doing): every force that goes with mass goes with it, so a heavier car handles the same.
    const W = this.weight;
    const M = h.mass * W;
    INERTIA[0] = this.inertia[0] * W;
    INERTIA[1] = this.inertia[1] * W;
    INERTIA[2] = this.inertia[2] * W;
    const n = h.wheels.length;
    const setup = SETUP[opts.setup];
    const rot = ch.rotation();
    const pos = ch.position();
    const v = ch.linvel();
    const w = ch.angvel();
    const com = ch.com();
    TURN = rot;
    const up = putRotated(UP, rot, 0, 1, 0);
    const fwd = putRotated(FWD, rot, 0, 0, 1);
    const left = putRotated(LEFT, rot, 1, 0, 0);
    const along = dot(v, fwd);
    const sideways = dot(v, left);
    const flat = hypot2(along, sideways);
    const yawRate = dot(w, up);

    // The player's hands, as the car takes them: over a moment, but at once in a slide or on the handbrake.
    let steer = hands.steer;
    let slides = false;
    const weight = h.handbrake ? steerWeight(flat) : 0;
    if (h.handbrake) {
      slides = hands.handbrake || this.amount > 0.05 || this.catching > 0 || this.loose > 0 || (flat > 4 && Math.abs(Math.atan2(sideways, Math.max(Math.abs(along), 1))) > TAP.slide);
      this.eased = easeSteer(this.eased, clamp(hands.steer, -1, 1), slides ? 0 : weight, dt);
      steer = this.eased;
    }

    // --- A hit's sudden pitch and roll, mostly taken out: a hit spins or shoves the car, it doesn't flip it.
    const spin = putUnrotated(SPIN, rot, w);
    if (this.spun && h.assists.steady > 0) {
      const jx = spin.x - this.lastSpin.x;
      const jz = spin.z - this.lastSpin.z;
      if (hypot2(jx, jz) > STEADY.jump) {
        const k = h.assists.steady;
        ch.applyTorqueImpulse(putRotated(PUSH, rot, -jx * k * INERTIA[0], 0, -jz * k * INERTIA[2]));
      }
    }
    put(this.lastSpin, spin.x, spin.y, spin.z);
    this.spun = true;

    // --- Pedals: the brake reverses once stopped (held a moment), the gas then brakes.
    if (hands.brake > 0.1 && along < 0.5 && (!h.handbrake || flat < REVERSES || this.reversing) && hands.throttle < 0.1) this.brakeHeld += dt;
    else if (hands.brake <= 0.1) this.brakeHeld = 0;
    if (!this.reversing && this.brakeHeld > STOPPING.hold) this.reversing = true;
    if (this.reversing && hands.throttle > 0.1 && along > -0.8) this.reversing = false;
    if (this.reversing && hands.brake <= 0.1 && hands.throttle <= 0.1 && along > -0.3) this.reversing = false;
    const gas = this.reversing ? hands.brake : hands.throttle;
    const brakePedal = this.reversing ? hands.throttle : hands.brake;

    // --- Steering: the lock tightens with speed, opens up off the gas, on the brakes and in a held turn; the wheels turn at a rate; into a slide by the assist.
    const st = h.steering;
    this.held += (Math.abs(steer) - this.held) * (1 - Math.exp(-dt / (STEER_OPEN.window / 2)));
    const open = 1 + STEER_OPEN.offGas * (1 - gas) + STEER_OPEN.brake * Math.max(brakePedal, hands.handbrake ? 1 : 0) + STEER_OPEN.held * this.held;
    let lock = Math.min(st.lock, lerp(st.lock, st.lockFast, Math.sqrt(clamp(Math.abs(along) / st.fast, 0, 1))) * open) * tw.steer;
    const bodySlip = Math.atan2(sideways, Math.max(Math.abs(along), 1));
    // Steering into a slide (countersteering) gets as much lock as the slide needs, so it can always be caught.
    if (steer * bodySlip > 0) lock = Math.max(lock, Math.min(st.lock, Math.abs(bodySlip) + 0.1));
    // (A cop closing in on a stopped car turns its wheels further: kamote/ai/ring.ts `RING.lock`.)
    const goal = clamp(steer, -1, 1) * lock * (this.pace.lock ?? 1);
    const rate = (Math.abs(goal) > Math.abs(this.steer) && Math.sign(goal) === Math.sign(this.steer || goal) ? st.rate : st.back) * dt;
    this.steer += clamp(goal - this.steer, -rate, rate);
    const assist = clamp(tw.assists * setup.help, 0, 2);
    // The countersteer assist, mostly off in a drift (there the player countersteers).
    const counter = along > 3 ? clamp(bodySlip * h.assists.countersteer * assist * (1 - 0.8 * this.amount), -st.lock * 0.6, st.lock * 0.6) : 0;
    let steerAngle = clamp(this.steer + counter, -st.lock, st.lock);
    // At speed, never past the angle where the front tires grip best: full lock turns as hard as they can hold, instead of sliding them wide.
    if (along > 6 && h.assists.steer > 0) {
      const arm = putRotated(ARM, rot, 0, 0, this.ax.front - h.cgZ);
      const vFront = putAdd(SPEED, v, putCross(SPEED, w, arm));
      const heading = Math.atan2(dot(vFront, left), Math.max(dot(vFront, fwd), 1));
      const most = h.tires.front.peak * STEER_SLIP;
      // The player's comes on by how far it's steered (`EASE`): into the turn only, so catching the car is always all there.
      const into = most * lerp(1, lerp(EASE.least, 1, Math.min(1, Math.abs(this.eased)) ** EASE.curve), weight);
      const limited = clamp(steerAngle, heading - (this.eased < 0 ? into : most), heading + (this.eased > 0 ? into : most));
      steerAngle = lerp(steerAngle, limited, clamp((along - 6) / 8, 0, 1) * h.assists.steer);
    }

    // Just knocked about: the assists hold it less for a moment.
    this.loose = Math.max(-LOOSE.back, this.loose - dt);
    this.hitFor = Math.max(0, this.hitFor - dt);
    this.biting = Math.max(0, this.biting - dt);
    const bite = clamp(this.biting / SHOVED.back, 0, 1);
    const hold = clamp(-this.loose / LOOSE.back, 0, 1);

    // How hard it turns now.
    const long = clamp(this.held / TAP.held, 0, 1);
    const shoved = Math.min(1, Math.abs(bodySlip) / TAP.slide);
    const quick = lerp(TAP.low.from, 1, Math.max(clamp(this.held / TAP.low.held, 0, 1), shoved));
    const heavy = Math.max(slides ? lerp(TAP.sliding, 1, long) : long ** TAP.curve, lerp(TAP.pushed, 1, shoved) * Math.max(0, 1 - 3 * Math.abs(this.eased)));
    const meant = this.pace.top !== null || shoved === 1 ? 1 : lerp(quick, heavy, weight);
    const sharp = 1 + (turning(flat) - 1) * h.feel.turn * hold * meant;

    // --- Drift: the handbrake starts it.
    this.updateDrift(hands, steer, flat, bodySlip, dt);

    const dragging = hands.handbrake && h.handbrake && flat > DRIFT.end ? h.handbrake : null;
    // --- Drivetrain: engine speed from the road speed, shifting, torque at the wheels.
    const e = h.engine;
    const r = h.wheelRadius;
    if (this.reversing) this.gear = 1;
    let rpm = Math.max(e.idle, this.rpmAt(along, this.gear));
    if (this.shiftLeft > 0) this.shiftLeft -= dt;
    else if (!this.reversing) {
      if (rpm > e.up && this.gear < e.gears.length) {
        this.gear++;
        this.upshifts++;
        this.shiftLeft = e.shift;
      } else if (this.gear > 1 && this.rpmAt(along, this.gear - 1) < e.up * 0.92 && rpm < e.down) {
        this.gear--;
        this.shiftLeft = e.shift * 0.5;
      }
      rpm = Math.max(e.idle, this.rpmAt(along, this.gear));
    }
    const top = this.reversing ? e.reverseTop : (this.pace.top ?? e.top) * (1 + this.boost.top);
    const speedHere = Math.abs(along);
    const smooth = this.pace.smooth;
    const governor = clamp((top - speedHere) / (top * 0.12), 0, 1);
    // Pulling away the clutch slips: the engine pulls from at least `LAUNCH` of the way to its peak torque, not from idle.
    const pulling = Math.max(rpm, e.idle + (e.peak - e.idle) * LAUNCH * gas);
    const torque = e.torque * W * this.pace.power * (1 + this.boost.pull) * tw.power * torqueShare(e, Math.min(pulling, e.red)) * gas * (this.shiftLeft > 0 ? lerp(0.15, 1, smooth) : 1) * (rpm >= e.red * 1.02 ? 0 : 1);
    let driveTotal = ((torque * this.ratio(this.gear) * 0.9) / r) * governor * (this.reversing ? -1 : 1) * (opts.driftMode || this.amount === 0 ? 1 : flat >= this.entry ? 0 : lerp(1, DRIFT.drive, this.amount));
    // A cop in its way: its wheels spin against it.
    const inTheWay = this.reversing ? this.pressed.behind : this.pressed.ahead;
    const taken = Math.min(1 - PINNED.least, 1 - 1 / (1 + PINNED.each * inTheWay));
    this.pinned += clamp(taken - this.pinned, -dt / PINNED.off, dt / PINNED.on);
    driveTotal *= 1 - this.pinned * clamp((PINNED.under + PINNED.fade - speedHere) / PINNED.fade, 0, 1);
    const slowed = Math.min(PINNED.most, this.pressed.beside * PINNED.drag);
    this.rubbed += clamp(slowed - this.rubbed, (-PINNED.most * dt) / PINNED.off, (PINNED.most * dt) / PINNED.on);
    const rub = Math.min(this.rubbed, gas > 0.1 ? (Math.abs(driveTotal) / M) * PINNED.share : PINNED.most) * clamp(speedHere / PINNED.slow - 1, 0, 1) * clamp((PINNED.fast - speedHere) / PINNED.fade, 0, 1);
    // Surging smoothly: the pull comes on over a moment instead of in one yank.
    // The clutch is in.
    if (dragging) driveTotal = 0;
    this.pulledFor = dragging ? this.pulledFor + dt : 0;
    if (smooth > 0) driveTotal = Math.min(driveTotal, M * Math.min(SMOOTH.most / smooth, Math.max(0, this.pulled) + (SMOOTH.jerk * dt) / smooth));
    // And a higher gear takes it down over a moment too.
    if (smooth > 0 && gas > 0.5 && governor > 0 && !this.reversing) driveTotal = Math.max(driveTotal, Math.min(SMOOTH.most * governor, this.pulled - (SMOOTH.jerk * 2 * dt) / smooth) * M);
    this.pulled = driveTotal / M;
    const layout = h.drive.layout;
    const frontDrive = layout === 'fwd' ? 1 : layout === 'rwd' ? 0 : h.drive.front;
    // Lifting off in gear: engine braking, more at high revs.
    const engineBrake = gas < 0.05 && speedHere > 0.5 && !this.reversing ? (0.04 + 0.08 * clamp(rpm / e.red, 0, 1)) * M * 9.81 : 0;
    // Off both pedals and slow: the brakes come on by themselves, more the slower (a coasting car eases to a stop), less while steering (it rolls on round a slow corner).
    const coastUnder = this.reversing ? STOPPING.reverse : STOPPING.coast;
    const autoBrake = gas < 0.05 && brakePedal < 0.05 && !hands.handbrake && speedHere < coastUnder ? lerp(STOPPING.most, STOPPING.least, speedHere / coastUnder) * (1 - STOPPING.turning * Math.min(1, Math.abs(steer))) : 0;

    const ahead = along * dt;
    this.stand(ch, pos, v, w, com, ahead, M, dt);
    let touching = 0;
    let total = 0;
    for (let i = 0; i < n; i++) {
      if (STANDS[i]) touching++;
      total += LOADS[i];
    }
    const anyOn = touching > 0;

    // --- Landing: half the pitch and roll goes. In the air: a little extra fall.
    if (this.onGround === 0 && touching > 0) ch.applyTorqueImpulse(putRotated(PUSH, rot, -spin.x * AIR.landing * INERTIA[0], 0, -spin.z * AIR.landing * INERTIA[2]));
    if (touching === 0) ch.applyImpulse(put(PUSH, 0, -AIR.fall * M * dt, 0), com);
    this.onGround = touching;

    // --- The hill it's on (geometry/hills.ts): the slope pulls it down along its nose as hard as it stands on it, and over a crest or in a dip it
    // gets lighter or heavier. Its tires hold it sideways, and on the brakes it stops as on level ground: those are what a slope would spoil.
    const hill = hillPull(pos.x, -pos.z, v.x, -v.z);
    const stands = Math.min(1.5, total / (M * 9.81)) * (gas < 0.05 ? clamp((flat - HILL.still) / (HILL.rolls - HILL.still), 0, 1) : 1) * (1 - Math.max(brakePedal, hands.handbrake ? 1 : 0));
    const downhill = hill.east * fwd.x - hill.north * fwd.z;
    this.away += (clamp(hill.away, -HILL.most, HILL.most) - this.away) * Math.min(1, HILL.felt * dt);
    putScaled(PUSH, fwd, downhill * stands * M * dt);
    PUSH.y += this.away * M * dt;
    ch.applyImpulse(PUSH, com);

    // --- Two wheels or more off the ground (a hit, a curb, a ramp): pitch and roll are damped, so the car lands on its wheels instead of tipping over.
    if (h.assists.steady > 0 && n - touching >= 2) {
      const k = h.assists.steady * STEADY.air;
      ch.applyTorqueImpulse(putRotated(PUSH, rot, -spin.x * k * INERTIA[0], 0, -spin.z * k * INERTIA[2]));
    }

    // --- Tires.
    const own = put(SUM, 0, 0, 0);
    let frontLoad = 0;
    let rearLoad = 0;
    for (let i = 0; i < n; i++) {
      if (h.wheels[i].front) frontLoad += LOADS[i];
      else rearLoad += LOADS[i];
    }
    // A chaser brakes harder than its tires could (kamote/ai/pace.ts `braking`).
    const bites = this.pace.brake ?? 1;
    const brakeTotal = Math.max(brakePedal, autoBrake) * h.brakes.force * W * bites + rub * M;
    const bySpeed = graph(GRIP_BY_SPEED, flat);
    // Sideways only: a chaser's cornering, and holding a dodge.
    const turnGrip = Math.max(sharp, 1 + SHOVED.grip * bite) * this.pace.turn * (1 + PLANTED.grip * this.planted);
    // Turning harder, it leans no more than it did: the tires' forces act higher up.
    const level = 1 - (1 - h.suspension.raise) / Math.max(1, turnGrip);
    const raise = lerp(level, Math.max(level, SMOOTH.level), smooth);
    // The gas's extra weight in the grip budget, none in a drift (there the gas keeps the speed).
    const power = 1 + (h.feel.gas - 1) * (1 - this.amount);
    // The tail stepping out on the gas.
    const out = h.feel.tail * (this.reversing ? 0 : gas) * Math.min(1, Math.abs(steer)) * clamp((TAIL.none - flat) / (TAIL.none - TAIL.full), 0, 1) * clamp((flat - 4) / 4, 0, 1) * clamp(1 - Math.abs(bodySlip) / TAIL.most, 0, 1) * (1 - this.amount);
    // The rear's grip in a drift: less the harder it's steered into the slide, the faster it turns and the deeper it is.
    const into = steer * bodySlip > 0 ? Math.abs(steer) : 0;
    const fast = clamp((flat - DRIFT.calm) / (DRIFT.fast - DRIFT.calm), 0, 1);
    const driftGrip = 1 - (1 - table(REAR, (into * 4 + (Math.abs(yawRate) + Math.abs(bodySlip)) * 0.5) * this.amount)) * lerp(h.feel.loose[0], h.feel.loose[1], fast) * clamp(tw.driftHelp * setup.drift, 0, 1.5);
    // Yaw control: out of a drift, the rear grips more the more the car slides (not on the handbrake).
    const yawGrip = hands.handbrake ? 1 : 1 + Math.min(0.35, (flat / 30) * Math.abs(bodySlip) * h.assists.yawControl * assist * hold) * (1 - this.amount);
    for (let i = 0; i < n; i++) {
      const wh = h.wheels[i];
      const ws = this.wheels[i];
      ws.steer = wh.front ? steerAngle : 0;
      const hit = STANDS[i];
      this.contactY[i] = hit ? MOUNTS[i].y - up.y * (Math.max(0, CENTERS[i]) + r) : null;
      if (!hit) {
        ws.load = ws.use = 0;
        ws.slipping = false;
        ws.spin += (along / r) * dt;
        continue;
      }
      const nrm = hit.normal;
      const contact = putAdd(CONTACT, MOUNTS[i], up, -(Math.max(0, CENTERS[i]) + r));
      // The wheel's rolling direction and its left, on the ground.
      const sa = ws.steer;
      const roll = putUnit(ROLL, putFlat(ROLL, putAdd(ROLL, putScaled(ROLL, fwd, Math.cos(sa)), left, Math.sin(sa)), nrm));
      const side = putCross(SIDE, nrm, roll);
      const arm = putSub(ARM, contact, com);
      const pv = putAdd(SPEED, v, putCross(SPEED, w, arm));
      const vLong = dot(pv, roll);
      const vLat = dot(pv, side);
      const load = LOADS[i];
      const driven = wh.front ? frontDrive : 1 - frontDrive;
      const curve = wh.front ? h.tires.front : h.tires.rear;
      let mu = gripFor(curve, load, this.nominal[i] * W) * tw.grip * bySpeed;
      if (!wh.front) mu *= setup.rear;
      const limit = mu * load;
      // Pulling (a chase's pace): more grip along, for the engine it has.
      const alongLimit = limit * this.pace.grip * (1 + this.boost.grip);
      // Sideways: from the slip angle.
      const slip = Math.atan2(vLat, Math.max(Math.abs(vLong), 2.5));
      let latMu = 1;
      const dragged = dragging && !wh.front;
      // The rear's grip in a drift (the handbrake takes it, it comes back once let go).
      if (dragged) latMu *= dragging.bite;
      else if (!wh.front) latMu *= Math.min(1 - (1 - this.grip) * clamp(tw.driftHelp * setup.drift, 0, 1.5), driftGrip) * yawGrip * (1 - out);
      let lateral = -Math.sign(slip) * lateralShare(curve, slip) * limit * latMu * turnGrip;
      // Never more than it takes to stop the wheel's sideways motion this step (steady at low speed).
      const mSide = 1 / give(M, arm, side);
      const mRoll = 1 / give(M, arm, roll);
      // (All four stopping all of it at once overdo it: a grippy car rocked from side to side by itself after a knock, so a `calm` one's wheels each do a share.)
      let stop = (mSide * Math.abs(vLat)) / dt;
      if (h.calm) {
        // The slide where the force acts (`at` below), so the body's own rocking isn't taken for one.
        const from = putAdd(FROM, arm, up, -raise * dot(arm, up));
        const slide = dot(putAdd(SPEED, v, putCross(SPEED, w, from)), side);
        stop = ((CALM.stop / give(M, from, side)) * Math.max(0, slide * Math.sign(vLat))) / dt;
      }
      lateral = clamp(lateral, -stop, stop);
      // Along: the drive's share (by load between the two driven wheels, like a limited-slip differential), the brakes.
      const axleLoad = wh.front ? frontLoad : rearLoad;
      let drive = driven > 0 && axleLoad > 0 ? driveTotal * driven * (load / axleLoad) : 0;
      // Traction control: no more drive than the grip the corner leaves over.
      const room = Math.sqrt(Math.max(0, alongLimit * alongLimit - (lateral * lateral) / (turnGrip * turnGrip))) / (1 + (power - 1) * Math.min(1, Math.abs(lateral) / (0.3 * limit)));
      if (h.assists.traction > 0 && Math.abs(drive) > room) drive = lerp(drive, Math.sign(drive) * room * 0.97, clamp(h.assists.traction * assist, 0, 1));
      let brake = brakeTotal * (wh.front ? h.brakes.front : 1 - h.brakes.front) / 2;
      // ABS: never locks, and keeps the grip the corner needs (as the old car did: braking never stopped it turning), at least `ABS_FLOOR` of it for braking.
      if (h.assists.abs) brake = Math.min(brake, 0.99 * bites * Math.max(limit * ABS_FLOOR, Math.sqrt(Math.max(0, limit * limit - lateral * lateral))));
      // The handbrake locks the rear at drift speed; slower, it only brakes (no slide).
      if (dragged) brake = Math.min(h.brakes.handbrake * W, limit * DRAG_BRAKE.along);
      else if (!wh.front && hands.handbrake) brake += flat > DRIFT.from ? h.brakes.handbrake * W / 2 : Math.min(h.brakes.handbrake * W / 2, limit * 0.9);
      if (engineBrake && driven > 0) brake += (engineBrake * driven) / 2;
      // A brake can't push back more than it takes to stop the wheel this step.
      const brakeForce = -Math.sign(vLong) * Math.min(brake, (mRoll * Math.abs(vLong)) / dt);
      let fAlong: number;
      let fAcross: number;
      let slipping = false;
      if (brake > limit * bites && Math.abs(vLong) > 1) {
        // Locked: it slides the way the contact is going.
        const dir = putUnit(FORCE, putAdd(FORCE, putScaled(FORCE, roll, vLong), side, vLat));
        const k = -limit * curve.slide;
        fAlong = dot(dir, roll) * k;
        fAcross = clamp(dot(dir, side) * k, (-mSide * Math.abs(vLat)) / dt, (mSide * Math.abs(vLat)) / dt);
        slipping = true;
      } else {
        const c = combine((drive > brake ? alongLimit : limit * bites) * turnGrip, drive + brakeForce, lateral, curve.slide, Math.sign(drive + brakeForce) === Math.sign(vLong) && Math.abs(drive) > brake ? power : 1);
        fAlong = c.along;
        fAcross = c.across;
        slipping = c.slipping;
      }
      const force = putAdd(FORCE, putScaled(FORCE, roll, fAlong), side, fAcross);
      // Tire forces act part of the way up toward the center of mass, so the body rolls less.
      const at = putAdd(AT, contact, up, (this.crashing ? 0 : raise) * dot(putSub(AT, com, contact), up));
      putAdd(own, own, force);
      ch.applyImpulse(putScaled(PUSH, force, dt), at);
      // The spring holds the body up at the wheel's mount.
      ch.applyImpulse(putScaled(PUSH, nrm, LOADS[i] * dt), putAdd(AT, contact, up, 0.01));
      ws.load = load;
      ws.slip = slip;
      ws.use = limit > 0 ? hypot2(fAlong, fAcross) / limit + (slipping ? 0.5 : 0) : 0;
      ws.slipping = slipping;
      const spinning = slipping && Math.abs(drive) > limit;
      const locked = slipping && brake > limit;
      ws.spin += (locked ? 0 : (vLong + (spinning ? Math.sign(drive) * 6 : 0)) / r) * dt;
    }

    if (dragging && flat > 1 && anyOn) {
      ch.applyImpulse(putScaled(PUSH, putUnit(PUSH, putFlat(PUSH, v, up)), -dragging.drag * M * dt), com);
      const round = this.pulledFor < DRAG_BRAKE.kicks ? 0 : clamp(steer, -1, 1) * CARVE.spin * clamp((flat - DRIFT.from) / 9, 0, 1);
      const kick = round + (this.pulledFor < DRAG_BRAKE.kicks ? clamp(steer, -1, 1) * dragging.kick * clamp((flat - DRIFT.from) / 9, 0, 1) : 0);
      ch.applyTorqueImpulse(putScaled(PUSH, up, (kick - yawRate * (Math.abs(steer) < 0.1 ? DRAG_BRAKE.loose : DRAG_BRAKE.turning)) * INERTIA[1] * dt));
    }

    // Braking in a slide.
    if (h.handbrake && !hands.handbrake && brakePedal > 0.1 && !this.reversing && anyOn) {
      const slide = Math.atan2(sideways, along);
      const past = Math.abs(slide) - STRAIGHT_BRAKES.from;
      if (past > 0) {
        const k = brakePedal * clamp((flat - 2) / 4, 0, 1) * Math.min(1, past / STRAIGHT_BRAKES.from);
        ch.applyTorqueImpulse(putScaled(PUSH, up, (DRIFT_SIGN * Math.sign(slide) * Math.min(past, 0.6) * STRAIGHT_BRAKES.back - yawRate * STRAIGHT_BRAKES.swing) * k * INERTIA[1] * dt));
      }
    }

    // Let go: the car snaps straight, less while it's still steered into a corner.
    if (dragging) this.catching = DRAG_BRAKE.catches;
    else if (this.catching > 0) {
      this.catching -= dt;
      if (h.handbrake && flat > 4 && anyOn) ch.applyTorqueImpulse(putScaled(PUSH, up, (DRIFT_SIGN * bodySlip * h.handbrake.back * 1.5 - (Math.abs(steer) < 0.1 ? yawRate * DRAG_BRAKE.swing : 0)) * (1 - 0.6 * Math.abs(steer)) * INERTIA[1] * dt));
    }

    // And it goes where it points: the way it's going comes round to its nose.
    if (h.handbrake && (dragging || this.catching > 0) && flat > DRIFT.end && anyOn && steer * bodySlip <= 0) {
      const round = Math.min(Math.abs(bodySlip) * CARVE.pull, lerp(CARVE.most[0], CARVE.most[1], fast)) * -Math.sign(bodySlip);
      const push = putScaled(FORCE, putCross(FORCE, up, putUnit(FORCE, putFlat(FORCE, v, up))), round * flat * M);
      putAdd(own, own, push);
      ch.applyImpulse(putScaled(PUSH, push, dt), com);
    }

    if (this.pace.top !== null && !hands.handbrake && this.hitFor <= 0 && along > 4 && touching > 2) {
      const off = Math.max(0, Math.abs(bodySlip) - HOLD_ON.from);
      const push = putScaled(FORCE, putCross(FORCE, up, putUnit(FORCE, putFlat(FORCE, v, up))), -Math.sign(bodySlip) * Math.min(off * HOLD_ON.pull, HOLD_ON.most) * flat * M);
      putAdd(own, own, push);
      ch.applyImpulse(putScaled(PUSH, push, dt), com);
    }

    putScaled(this.own, own, dt / M);

    // --- Aero: drag and downforce; and the tires' rolling resistance.
    const vFlat = putFlat(FLAT, v, up);
    const sp = length(vFlat);
    if (sp > 0.1) ch.applyImpulse(putScaled(PUSH, vFlat, -h.aero.drag * sp * (2 - clamp(gas, 0, 1)) * dt), com);
    if (sp > 0.1 && anyOn) ch.applyImpulse(putScaled(PUSH, putUnit(PUSH, vFlat), -Math.min(sp * M, STOPPING.roll * M * 9.81 * dt)), com);
    // Turning hard costs a bit of speed.
    if (h.handbrake && this.amount === 0 && !this.crashing && anyOn) {
      const scrub = SCRUB.most * clamp((Math.abs(this.telemetry.accel.left) - SCRUB.from) / (SCRUB.full - SCRUB.from), 0, 1) * clamp((sp - SCRUB.above) / 6, 0, 1);
      if (scrub > 0) ch.applyImpulse(putScaled(PUSH, putUnit(PUSH, vFlat), -scrub * M * dt), com);
    }
    if (h.aero.downforce > 0) ch.applyImpulse(putScaled(PUSH, up, -h.aero.downforce * sp * sp * dt), com);

    // --- Drift help, or the stability assist.
    const izz = INERTIA[1];
    // The turn-in help: off the gas or on the brakes, the car swings into the corner as hard as the old car did (up to `TURN_IN.most`, or `accel` over the speed), never against a turn.
    const swing = Math.max(brakePedal, (1 - gas) * TURN_IN.coast) * h.assists.turnIn;
    let turnIn = 0;
    if (anyOn && this.amount === 0 && along > TURN_IN.from && swing > 0 && Math.abs(steer) > 0.1) {
      turnIn = clamp(steer, -1, 1) * Math.min(TURN_IN.most, (TURN_IN.accel * sharp) / along);
      const short = turnIn - yawRate;
      if (Math.sign(short) === Math.sign(turnIn)) ch.applyTorqueImpulse(putScaled(PUSH, up, short * TURN_IN.rate * swing * assist * izz * dt));
    }
    if (anyOn && this.amount > 0) {
      const k = clamp(tw.driftHelp * setup.drift, 0, 2) * this.amount;
      // Turning deeper into the slide is damped, more the deeper it is and the faster: the drift settles at an angle instead of spinning (no limit, nothing pushing back).
      const fastness = clamp((flat - DRIFT.calm) / (DRIFT.fast - DRIFT.calm), 0, 1);
      if (flat > 4 && touching > 1 && Math.sign(yawRate) === -DRIFT_SIGN * Math.sign(bodySlip)) ch.applyTorqueImpulse(putScaled(PUSH, up, -yawRate * DRIFT.damp * h.feel.settle * this.amount * graph(DEEPER, Math.abs(bodySlip)) * lerp(1, DRIFT.fastDamp, fastness) * izz * dt));
      // The steering let go: it straightens up, as in the live game.
      if (flat > 4 && Math.abs(steer) < 0.1) ch.applyTorqueImpulse(putScaled(PUSH, up, DRIFT_SIGN * bodySlip * h.feel.straighten * this.amount * izz * dt));
      // Drift mode: the throttle keeps its speed. Otherwise the drift bleeds speed off.
      if (opts.driftMode && gas > 0.1 && sp > 2) ch.applyImpulse(putScaled(PUSH, putUnit(PUSH, vFlat), h.drift.keep * k * gas * M * dt), com);
    } else if (anyOn && along > 4 && h.assists.stability > 0) {
      // The turn the front wheels ask for, at most what the tires can hold; or the turn-in help's.
      let wanted = clamp((along * Math.tan(steerAngle)) / this.ax.base, -(h.feel.corner * sharp * 9.81) / Math.max(along, 5), (h.feel.corner * sharp * 9.81) / Math.max(along, 5));
      if (Math.abs(turnIn) > Math.abs(wanted)) wanted = turnIn;
      const extra = yawRate - wanted;
      // Only take out spin the car didn't ask for.
      if (Math.abs(extra) > 0.12 && Math.sign(extra) === Math.sign(yawRate)) ch.applyTorqueImpulse(putScaled(PUSH, up, -(extra - Math.sign(extra) * 0.12) * h.assists.stability * assist * hold * 6 * izz * dt));
    }

    if (bite > 0 && anyOn) ch.applyTorqueImpulse(putScaled(PUSH, up, -yawRate * SHOVED.spin * bite * izz * dt));
    // Planted: a slide is straightened out and the swing after it damped.
    if (this.planted > 0 && anyOn && along > 4 && this.amount === 0) ch.applyTorqueImpulse(putScaled(PUSH, up, (bodySlip * PLANTED.straighten - (Math.abs(bodySlip) > 0.05 ? yawRate * PLANTED.damp : 0)) * this.planted * izz * dt));

    // --- The low-speed help: a stop finishes at a steady rate, a coasting car rolls to a stop, the handbrake going straight slows it.
    if (anyOn) {
      let less = 0;
      if (hands.handbrake && this.amount === 0 && Math.abs(along) >= STOPPING.below) less += DRIFT.handbrakeDrag * (1 - Math.min(1, Math.abs(steer))) * dt;
      if (less > 0) ch.applyImpulse(putScaled(PUSH, fwd, -Math.sign(along) * Math.min(Math.abs(along), less) * M), com);
      // Standing: no creeping sideways either.
      if (gas < 0.05 && Math.abs(along) < 0.4 && Math.abs(sideways) < 0.4) ch.applyImpulse(putScaled(PUSH, putFlat(PUSH, putAdd(PUSH, v, fwd, -along), up), -M * 0.5), com);
    }

    // --- Readouts.
    if (this.moved) {
      const a = putScaled(S2, putSub(S2, v, this.lastVel), 1 / dt);
      const k = 1 - Math.exp(-dt / 0.1);
      const t = this.telemetry.accel;
      t.forward += (dot(a, fwd) - t.forward) * k;
      t.left += (dot(a, left) - t.left) * k;
    }
    put(this.lastVel, v.x, v.y, v.z);
    this.moved = true;
    this.lastDt = dt;
    this.lastRise = dot(v, up);
    const t = this.telemetry;
    t.speed = along;
    t.slip = bodySlip;
    t.yaw = yawRate;
    // R backing up, N standing still off the gas.
    t.gear = this.reversing ? -1 : Math.abs(along) < 0.5 && gas < 0.05 ? 0 : this.gear;
    t.rpm = Math.min(rpm, e.red);
    t.drifting = this.amount > 0.5;
    t.braking = brakePedal > 0.05 || hands.handbrake;
    t.reversing = this.reversing;
  }

  /**
   * The suspension: each wheel's ray, spring and damper, and the anti-roll bars. Leaves what each wheel stands on, how far
   * its center is from its mount, how much its spring is pressed and its load in `STANDS`, `CENTERS`, `COMP` and `LOADS`.
   */
  private stand(ch: Chassis, pos: Vec3, v: Vec3, w: Vec3, com: Vec3, ahead: number, M: number, dt: number) {
    const h = this.h;
    const sus = h.suspension;
    const r = h.wheelRadius;
    const n = h.wheels.length;
    const down = putScaled(DOWN, UP, -1);
    const reach = sus.free + 2 * r + 0.05;
    for (let i = 0; i < n; i++) {
      const wheel = h.wheels[i];
      const m = MOUNTS[i];
      putRotated(m, TURN, wheel.x, this.mountY[i], wheel.z);
      putAdd(m, pos, m);
      STANDS[i] = ch.castDown(putAdd(FROM, m, UP, r), down, reach, UNDER[i]);
    }
    if (this.coarse) this.rough = 0;
    else if (this.isEven(ch, FWD, ahead)) this.rough = Math.max(0, this.rough - dt);
    else this.rough = EVEN.keep;
    for (let i = 0; i < n; i++) {
      const hit = STANDS[i];
      this.under[i] = hit ? hit.distance : null;
      // How far the wheel's center is from its mount (m): the round tire over the ground under it (`TIRE_RAYS`).
      CENTERS[i] = hit ? hit.distance - 2 * r : Infinity;
      if (hit && hit.normal.y <= 0.5) put(hit.normal, UP.x, UP.y, UP.z);
      if (this.rough > 0) this.feel(ch, i, ahead, down, reach);
      const center = CENTERS[i];
      const on = STANDS[i] !== null && center <= sus.free;
      if (!on) STANDS[i] = null;
      COMP[i] = on ? sus.free - clamp(center, sus.free - sus.travel, sus.free) : 0;
      // Drawn where it really is: on the ground, even past the end of its travel.
      this.wheels[i].length = on ? Math.max(0, center) : sus.free;
      this.wheels[i].contact = on;
      this.reach[i] = center;
    }
    for (let i = 0; i < n; i++) LOADS[i] = STANDS[i] ? this.springLoad(i, v, w, com, M, dt) : 0;
    // Anti-roll bars: the side compressed more takes more, the other less.
    for (const { a, b, front } of this.pairs) {
      const d = (front ? sus.antiRoll[0] : sus.antiRoll[1]) * (COMP[a] - COMP[b]);
      if (STANDS[a]) LOADS[a] = Math.max(0, LOADS[a] + d);
      if (STANDS[b]) LOADS[b] = Math.max(0, LOADS[b] - d);
    }
  }

  /**
   * The tire's shape felt over the ground (`TIRE_RAYS`), moving also where it will be after this step, so a curb lifts the
   * wheel before it's drawn inside it; fast, along the way there too (a curb narrower than one step still lifts it).
   */
  private feel(ch: Chassis, i: number, ahead: number, down: Vec3, reach: number) {
    const r = this.h.wheelRadius;
    const points = TIRE_RAYS_BY_COUNT[this.h.suspension.rays] ?? TIRE_RAYS;
    for (const k of points) if (k !== 0) this.feelAt(ch, i, k * r, k * r, down, reach);
    if (Math.abs(ahead) > 0.1 * r) {
      const steps = Math.ceil(Math.abs(ahead) / 0.25);
      for (let j = 1; j <= steps; j++) for (const k of points) if (k * r * ahead >= 0) this.feelAt(ch, i, k * r + (ahead * j) / steps, k * r, down, reach);
    }
  }

  /** One ray of that, `dx` m ahead of the wheel's middle: `onTire`, where it meets the round tire, from the wheel's middle. */
  private feelAt(ch: Chassis, i: number, dx: number, onTire: number, down: Vec3, reach: number) {
    const r = this.h.wheelRadius;
    // From a little above the mount, so ground already up in the wheel (a bottomed-out landing) is still found.
    putAdd(FROM, MOUNTS[i], FWD, dx);
    const ray = ch.castDown(putAdd(FROM, FROM, UP, r), down, reach, FELT);
    if (!ray) return;
    const c = ray.distance - r - Math.sqrt(r * r - onTire * onTire);
    if (c >= CENTERS[i]) return;
    CENTERS[i] = c;
    const best = BEST[i];
    best.distance = ray.distance;
    const nrm = ray.normal.y > 0.5 ? ray.normal : UP;
    put(best.normal, nrm.x, nrm.y, nrm.z);
    STANDS[i] = best;
  }

  /** What a wheel on the ground carries (N): its spring and damper, and the bump stop. */
  private springLoad(i: number, v: Vec3, w: Vec3, com: Vec3, M: number, dt: number): number {
    const h = this.h;
    const sus = h.suspension;
    const W = this.weight;
    const arm = putSub(ARM, MOUNTS[i], com);
    const rising = dot(putAdd(SPEED, v, putCross(SPEED, w, arm)), UP);
    // Firmer compressing (the mount coming down) than extending.
    const c = this.damperC[i] * W * (rising < 0 ? sus.bump : sus.rebound);
    let damping = c * rising;
    if (h.calm) {
      // Rocking, never more than it takes to stop its corner: a light, stiff car's dampers pushed it past level every step and it buzzed from side to side.
      const rocking = dot(putCross(S2, putScaled(S2, FWD, dot(w, FWD)), arm), UP);
      damping -= c * rocking * (1 - 1 / (1 + CALM.damper * c * dt * give(M, arm, UP)));
    }
    let f = this.springK[i] * W * COMP[i] - damping;
    // The bump stop (landing a jump): it soaks the corner's fall up, mostly, instead of springing the car back into the air.
    const past = sus.free - sus.travel - CENTERS[i];
    if (past > 0) f += this.springK[i] * W * 6 * past + (((this.nominal[i] * W) / 9.81) * Math.max(0, -rising) * 0.8) / dt;
    return Math.max(0, f);
  }

  /** The drift's start and end (as the reference rebuild has it), its amount, and the rear's grip on the handbrake. */
  private updateDrift(input: DriveInput, steer: number, flat: number, slip: number, dt: number) {
    const d = this.h.drift;
    const gas = this.reversing ? input.brake : input.throttle;
    // In: the handbrake at speed, or the car sliding past `slide`. On: the handbrake, or the slide times the gas over `slide`.
    // Ours, as the live game: with the steering let go it ends (the car straightens up).
    if (!this.drifting) {
      // (A cop in a chase only on the handbrake: sliding, it gets its grip back instead.)
      this.drifting = flat > DRIFT.from && (input.handbrake || (this.pace.top === null && this.hitFor <= 0 && Math.abs(slip) > (this.h.handbrake ? DRAG_BRAKE.on : DRIFT.slide) && Math.abs(steer) >= 0.1));
      if (this.drifting && this.amount === 0) this.entry = flat;
    } else this.drifting = flat > DRIFT.end && (input.handbrake || (this.h.handbrake ? Math.abs(slip) * gas > DRAG_BRAKE.on && Math.abs(steer) >= DRAG_BRAKE.turn : Math.abs(slip) * gas > DRIFT.slide && Math.abs(steer) >= 0.1));
    this.amount = clamp(this.amount + (this.drifting ? DRIFT.rise : -this.h.feel.fade) * dt, 0, 1);
    // Out of drift mode it never speeds back up: the drive stops at the slowest it's been in this drift.
    if (this.amount > 0) this.entry = Math.min(this.entry, flat + 0.5);
    // The handbrake at drift speed takes the rear's grip; let go, it comes back at `recover` a second.
    if (input.handbrake && flat > DRIFT.from) this.grip = lerp(d.rearGrip, this.h.feel.handbrakeFast, clamp((flat - DRIFT.calm) / (DRIFT.fast - DRIFT.calm), 0, 1));
    else this.grip = Math.min(1, this.grip + (this.h.handbrake?.back ?? d.recover) * dt);
  }

}

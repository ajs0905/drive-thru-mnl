/**
 * Nitro: a tank the player burns for a short, strong push. For now only behind a test link
 * (`?nitro`, `?nitro=2`, `?nitro=3` for its three levels), and only on the cars in `PIPES`.
 *
 * - Holding it burns the tank: more pull, a higher top speed and more grip for the pull, eased
 *   in and out (`push`), so it comes on fast without a yank and runs out without a drop.
 * - It starts from `NITRO.from` with at least one part of the tank full, and stops on the brake,
 *   the handbrake or in a drift: it never speeds up a slide.
 * - The tank fills back up by driving, after a short wait.
 *
 * Pure: the car steps it with the physics (scene/Car.tsx), which passes `boost()` to the car
 * model (physics/car.ts). The cops' pace goes by the car's own numbers, never by this.
 */
import type { Vec3 } from './chaseCamera';

export interface NitroKit {
  /** Seconds a full tank burns. */
  seconds: number;
  /** Shares more: the engine's pull, the top speed, the tires' grip for pulling (without it the back tires of the strong cars only spin). */
  pull: number;
  top: number;
  grip: number;
}

/** The levels: each one is stronger as well as longer. */
export const NITRO_KITS: readonly NitroKit[] = [
  { seconds: 3, pull: 0.5, top: 0.15, grip: 0.3 },
  { seconds: 4, pull: 0.75, top: 0.2, grip: 0.42 },
  { seconds: 5, pull: 1, top: 0.25, grip: 0.55 },
];

export const NITRO = {
  /** The slowest it works at (m/s). */
  from: 40 / 3.6,
  /** The parts the speedometer shows the tank in; one has to be full to start. */
  parts: 3,
  /** Seconds of driving (over `rolling` m/s) to fill it, and the wait after a burn. */
  refill: 25,
  rolling: 3,
  wait: 2,
  /** How quickly the push comes on and goes (per second). */
  on: 9,
  off: 1.6,
};

/**
 * Where each car's exhaust pipes end (m, in the body's frame), for the flames. A car that
 * isn't here has no nitro: the jeepney, the van and the cops' cars.
 */
export const PIPES: Record<string, Vec3[]> = {
  'hot-hatch': pair(0.48, 0.45, -2.05),
  'sports-coupe': [
    [-0.44, 0.4, -2.1],
    [-0.58, 0.4, -2.1],
  ],
  'muscle-car': pair(0.1, 0.385, -2.42),
  'compact-coupe': pair(0.52, 0.415, -2.15),
  hypercar: pair(0.145, 0.53, -2.15),
  supercar: pair(0.53, 0.53, -2.25),
};

function pair(x: number, y: number, z: number): Vec3[] {
  return [
    [x, y, z],
    [-x, y, z],
  ];
}

/** The kit a test link asks for on a car: `nitro` is the link's value (null: not in the link; empty: the first level). Null: none. */
export function nitroFor(car: string | null | undefined, nitro: string | null): NitroKit | null {
  if (nitro === null || !car || !PIPES[car]) return null;
  const level = Math.round(Number(nitro)) || 1;
  return NITRO_KITS[Math.max(1, Math.min(NITRO_KITS.length, level)) - 1];
}

/** What the car model multiplies by, as shares more (all 0: as without nitro). */
export interface Boost {
  pull: number;
  top: number;
  grip: number;
}

export class Nitro {
  readonly kit: NitroKit;
  /** How full (0 to 1), whether it's burning, how much of the push is on (0 to 1), and the burns started so far. */
  tank = 1;
  burning = false;
  push = 0;
  burns = 0;
  private rested = NITRO.wait;
  private readonly out: Boost = { pull: 0, top: 0, grip: 0 };

  constructor(kit: NitroKit) {
    this.kit = kit;
  }

  /** Enough in the tank to start. */
  get ready(): boolean {
    return this.tank >= 1 / NITRO.parts - 1e-6;
  }

  /** One step of `dt` s: `held` by the player, at `speed` (m/s, forward), and whether something rules it out (braking, a drift). */
  step(dt: number, held: boolean, speed: number, blocked: boolean) {
    const burn = held && !blocked && speed > NITRO.from && this.tank > 0 && (this.burning || this.ready);
    if (burn && !this.burning) this.burns++;
    this.burning = burn;
    if (burn) {
      this.tank = Math.max(0, this.tank - dt / this.kit.seconds);
      this.rested = 0;
    } else {
      this.rested += dt;
      if (this.rested > NITRO.wait && Math.abs(speed) > NITRO.rolling) this.tank = Math.min(1, this.tank + dt / NITRO.refill);
    }
    this.push += ((burn ? 1 : 0) - this.push) * (1 - Math.exp(-(burn ? NITRO.on : NITRO.off) * dt));
    if (!burn && this.push < 0.001) this.push = 0;
  }

  /** Full again, and not burning (put somewhere new: a run's start). */
  fill() {
    Object.assign(this, { tank: 1, burning: false, push: 0, rested: NITRO.wait });
  }

  boost(): Boost {
    this.out.pull = this.kit.pull * this.push;
    this.out.top = this.kit.top * this.push;
    this.out.grip = this.kit.grip * this.push;
    return this.out;
  }
}

/** How full one part of the tank is (0 to 1), counting from the one that empties last. */
export const tankPart = (tank: number, part: number) => Math.max(0, Math.min(1, tank * NITRO.parts - part));

/**
 * What a burn does to the chase camera: the view widens with the camera coming in to match, so
 * the car keeps its size, but for `far` m that it does go back; and for a moment at the start
 * the car gets away from it. No shake.
 */
export const NITRO_VIEW = {
  fov: 7,
  /** How far behind the car the camera is at speed (m), about: what it comes in by goes by it. */
  distance: 6,
  far: 0.55,
  up: 0.07,
  /** The car gets this far ahead (m), over this long (s). */
  behind: 0.75,
  behindFor: 0.9,
  /** How quickly it comes and goes (per second). */
  on: 6,
  off: 2.6,
};

export class NitroView {
  /** How much of a burn shows (0 to 1): the camera, the blur, the lights' trails. */
  show = 0;
  /** Seconds since the last burn started. */
  since = 99;
  private burns = 0;

  step(dt: number, burning: boolean, burns: number) {
    if (burns !== this.burns) {
      this.burns = burns;
      this.since = 0;
    } else this.since += dt;
    this.show += ((burning ? 1 : 0) - this.show) * (1 - Math.exp(-(burning ? NITRO_VIEW.on : NITRO_VIEW.off) * dt));
    if (!burning && this.show < 0.001) this.show = 0;
  }

  /** Degrees more on the camera. */
  get fov(): number {
    return NITRO_VIEW.fov * this.show;
  }

  get up(): number {
    return NITRO_VIEW.up * this.show;
  }

  /** How much further back the camera goes (m; less than 0: in), its view being `fov` degrees without a burn. */
  back(fov: number): number {
    if (this.show === 0) return 0;
    const half = (deg: number) => Math.tan((deg * Math.PI) / 360);
    const t = this.since / NITRO_VIEW.behindFor;
    const behind = t < 1 ? NITRO_VIEW.behind * Math.sin(Math.PI * t ** 0.6) * (1 - 0.35 * t) * Math.min(1, this.since / 0.18) : 0;
    return NITRO_VIEW.distance * (half(fov) / half(fov + this.fov) - 1) + NITRO_VIEW.far * this.show + behind;
  }
}

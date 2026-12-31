/**
 * A traffic or parked car that's been hit, on the new car model (physics/playerCar.ts
 * `GameCar`, with its model's handling, `STREET_HANDLING`): it slides, turns and leans on its
 * tires and springs. Traffic's driver brakes after a moment (trafficBodies.ts), a parked car
 * has only its handbrake (parkedPool.ts); either lets go while the player's car pushes it,
 * so it can be shoved out of the way. Hit hard into its side it can go over; on its side or
 * roof it scrapes along on its body. Once it stands still it sleeps, for free, until
 * something touches it. No three.js or React.
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import type { DriveInput } from '../car/controls';
import { hypot2, hypot3 } from '../map/hypot';
import { TRAFFIC_ROLL } from '../car/parked';
import type { Handling } from '../physics/handling';
import { GameCar } from '../physics/playerCar';
import { knockOver } from './takedownBodies';

/**
 * A jolt: its speed over the ground changed by more than `from` m/s in a step. What it adds up
 * to over `steps` steps (a hit takes more than one) says how fast the other car came at it, and
 * so how hard it rolls (car/parked.ts `TRAFFIC_ROLL`), by both cars' weights (`mass` kg, when what hit it isn't touching it any more).
 */
const JOLT = { from: 2, steps: 3, mass: 1300 };
/**
 * Its driver: nothing for `react` s, then on the brakes (`brake`, a share of the pedal) down
 * to `hold` m/s, then the handbrake; off all of it while the player's car, within `near` m,
 * pushes it. It's put to sleep once it has stood still (under `still` m/s and rad/s) for
 * `sleep` s. `tipped`: its up vector's height under which it's on its side, off its wheels,
 * where its body scrapes with friction `scrape` (on its wheels, `slip`: cars that rub hard
 * don't turn each other in an off-center hit). `rise`: going over (its up vector under
 * `upright`), it goes up no faster than this (m/s): it rolls over the road, it isn't thrown
 * into the air.
 */
export const DRIVER = { react: 0.35, brake: 0.55, hold: 1, near: 7, still: 0.08, sleep: 0.7, tipped: 0.3, scrape: 0.55, slip: 0.08, upright: 0.9, rise: 1.5 };

const REACTING: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const BRAKING: DriveInput = { throttle: 0, brake: DRIVER.brake, steer: 0, handbrake: false };
const STANDING: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };
/** Pushed: rolling freely (a touch of gas, so the car model doesn't bring the brakes on by itself). */
const PUSHED: DriveInput = { throttle: 0.06, brake: 0, steer: 0, handbrake: false };

/** The body of `among` this one is touching (in the last step's contacts), if any. */
export function touchedBy(world: RAPIER.World, body: RAPIER.RigidBody, among: (handle: number) => boolean): RAPIER.RigidBody | null {
  let by: RAPIER.RigidBody | null = null;
  for (let i = 0; i < body.numColliders() && !by; i++) {
    const own = body.collider(i);
    world.contactPairsWith(own, (other) => {
      const parent = other.parent();
      if (by || !parent || !among(parent.handle)) return;
      world.contactPair(own, other, (m) => {
        if (m.numSolverContacts() > 0) by = parent;
      });
    });
  }
  return by;
}

/** How a car's body rubs (traffic, parked cars, the cops): hardly on its wheels, scraping along on its side or roof (`tipped`). */
export function rubCar(rapier: typeof RAPIER, car: GameCar, tipped: boolean) {
  const rule = rapier.CoefficientCombineRule;
  for (const c of car.colliders) {
    c.setFriction(tipped ? DRIVER.scrape : DRIVER.slip);
    c.setFrictionCombineRule(tipped ? rule.Average : rule.Min);
  }
}

/** The weight (kg) of the heaviest moving body touching `body`, 0 for none. */
function heaviestOn(world: RAPIER.World, body: RAPIER.RigidBody): number {
  let most = 0;
  for (let i = 0; i < body.numColliders(); i++) {
    const own = body.collider(i);
    world.contactPairsWith(own, (other) => {
      const b = other.parent();
      if (!b?.isDynamic() || b.mass() <= most) return;
      world.contactPair(own, other, (m) => {
        if (m.numSolverContacts() > 0) most = Math.max(most, b.mass());
      });
    });
  }
  return most;
}

export class HitCar {
  readonly body: RAPIER.RigidBody;
  readonly car: GameCar;
  /** The ground's height under it when it last had a wheel on it (three.js y), for its shadow. */
  ground: number;
  private readonly rapier: typeof RAPIER;
  private readonly driver: boolean;
  /** Since it was hit, and how long it has stood still, on the way to sleep (s). */
  private since = 0;
  private stood = 0;
  private tipped = false;
  /** Its velocity over the ground a step ago (three.js x, z), and before the jolt going on, for how many more steps that's added up. */
  private last: [number, number] = [0, 0];
  private before: [number, number] = [0, 0];
  private jolt = 0;
  /** What the car that hit it weighs (kg). */
  private hitter = JOLT.mass;

  /** `driver`: someone is at the wheel (traffic), or it's parked. */
  constructor(rapier: typeof RAPIER, world: RAPIER.World, body: RAPIER.RigidBody, handling: Handling, driver: boolean) {
    this.rapier = rapier;
    this.body = body;
    this.driver = driver;
    this.car = new GameCar(rapier, world, body, handling);
    this.ground = body.translation().y;
    this.rub();
  }

  /** It was just hit, going at `from` before (three.js x, z), or put back on its spot, standing: from here on its driver reacts. */
  start(from: { x: number; z: number } = { x: 0, z: 0 }) {
    [this.since, this.stood] = [0, 0];
    this.ground = this.body.translation().y;
    this.car.reset();
    this.last = [from.x, from.z];
    this.jolt = 0;
    if (this.tipped) {
      this.tipped = false;
      this.rub();
    }
  }

  /** One physics step, before the engine's (nothing while it sleeps). */
  step(world: RAPIER.World, player: RAPIER.RigidBody | null, dt: number) {
    const { body, car } = this;
    if (body.isSleeping()) return;
    this.since += dt;
    const r = body.rotation();
    const v = body.linvel();
    const w = body.angvel();
    const upY = 1 - 2 * (r.x * r.x + r.z * r.z);
    this.rollFromJolt(world, v);
    if (upY < DRIVER.upright && v.y > DRIVER.rise) body.setLinvel({ x: v.x, y: DRIVER.rise, z: v.z }, true);
    // On its side or roof: only the engine's, sliding on its body.
    const tipped = upY < DRIVER.tipped;
    if (tipped !== this.tipped) {
      this.tipped = tipped;
      this.rub();
    }
    if (tipped) return;
    car.step(this.input(world, player, 2 * (r.x * r.z + r.w * r.y) * v.x + (1 - 2 * (r.x * r.x + r.y * r.y)) * v.z), dt);
    this.ground = car.groundY() ?? this.ground;
    const still = hypot3(v.x, v.y, v.z) < DRIVER.still && hypot3(w.x, w.y, w.z) < DRIVER.still;
    this.stood = still ? this.stood + dt : 0;
    if (this.stood > DRIVER.sleep) body.sleep();
  }

  /** Hit hard into its side by another car: it rolls the way it was pushed. */
  private rollFromJolt(world: RAPIER.World, v: { x: number; z: number }) {
    const { last, before } = this;
    if (this.jolt === 0 && hypot2(v.x - last[0], v.z - last[1]) > JOLT.from) {
      this.jolt = JOLT.steps;
      [before[0], before[1]] = last;
      this.hitter = heaviestOn(world, this.body) || JOLT.mass;
    }
    if (this.jolt > 0 && --this.jolt === 0) {
      // Both going on at the speed they share by weight, the other came this much faster than this one's jolt.
      const k = 1 + this.body.mass() / this.hitter;
      knockOver(this.body, (v.x - before[0]) * k, (v.z - before[1]) * k, TRAFFIC_ROLL);
    }
    [last[0], last[1]] = [v.x, v.z];
  }

  /** Its driver's feet, going `along` m/s forward. */
  private input(world: RAPIER.World, player: RAPIER.RigidBody | null, along: number): DriveInput {
    if (player) {
      const [t, p] = [this.body.translation(), player.translation()];
      if (hypot2(t.x - p.x, t.z - p.z) < DRIVER.near && touchedBy(world, this.body, (h) => h === player.handle)) return PUSHED;
    }
    if (!this.driver) return STANDING;
    return this.since < DRIVER.react ? REACTING : along > DRIVER.hold ? BRAKING : STANDING;
  }

  private rub() {
    rubCar(this.rapier, this.car, this.tipped);
  }
}

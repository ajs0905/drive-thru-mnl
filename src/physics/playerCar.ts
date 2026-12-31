/**
 * A car in the game on the new car model (physics/car.ts), the player's or a cop's: the model's colliders
 * and wheel rays on the game's own Rapier body (engines/rapier.ts `carOnBody`), stepped before
 * each physics step, and the state the rest of the game reads from a car (car/vehicle.ts
 * `DriveState`: acceleration, crashes, drifting, brake lights, upshifts), so the HUD, the
 * camera, the chase and the runs work the same on either physics. Rapier is passed in.
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import type { DriveInput } from '../car/controls';
import type { CarSpec } from '../car/spec';
import { hypot2 } from '../map/hypot';
import { newDriveState, type DriveState } from '../car/vehicle';
import { PACE } from '../kamote/ai/pace';
import { CAR_OPTIONS, CarModel, pullPerKg, type CarOptions } from './car';
import { CAR_GROUPS } from '../geometry/collision';
import { carOnBody } from './engines/rapier';
import type { CopId } from '../car/cops';
import { COP_CHASERS, COP_HANDLING, PLAYER_HANDLING, type Handling } from './handling';
import { put, putUnrotated, spare } from './vec';
import type { CarBody } from './world';

type Rapier = typeof RAPIER;

/** A crash's change of speed, for a moment. */
const HIT = spare();

/** Above this deceleration (m/s^2, about 3 g) a change in speed is a crash, not braking (as car/vehicle.ts). */
const IMPACT_ACCEL = 30;

/** Bodies given a roll on purpose since their car's last step (scene/takedownBodies.ts `rollPush`), by handle. */
const ROLLED = new Set<number>();

/** `body` was given a roll on purpose: its car's steady assist (which takes a hit's sudden roll out) lets this one through. */
export function rolledOnPurpose(body: RAPIER.RigidBody) {
  ROLLED.add(body.handle);
}

/** Bodies knocked about since their car's last step (scene/copHits.ts), by handle: for how long (s). */
const KNOCKED = new Map<number, number>();

/** `body` was hit so it should turn: its car lets go for `time` s (car.ts `CarModel.knocked`). */
export function knockedAbout(body: RAPIER.RigidBody, time: number) {
  KNOCKED.set(body.handle, time);
}

/** Bodies shoved by a cop since their car's last step (scene/copHits.ts), by handle. */
const SHOVED_BY = new Set<number>();

/** `body` was shoved by a cop: its tires bite for a moment (car.ts `CarModel.shoved`). */
export function shovedAbout(body: RAPIER.RigidBody) {
  SHOVED_BY.add(body.handle);
}

/** Cops up against a body since its car's last step (scene/copBody.ts), by handle. */
type Pressed = CarModel['pressed'];
const PRESSED = new Map<number, Pressed>();
const NOT_PRESSED: Pressed = { ahead: 0, behind: 0, beside: 0 };

/** A cop is up against `body` on that side, counting `share` of one (car.ts `PINNED`). */
export function pressedOn(body: RAPIER.RigidBody, side: keyof Pressed, share: number) {
  const on = PRESSED.get(body.handle) ?? { ahead: 0, behind: 0, beside: 0 };
  on[side] += share;
  PRESSED.set(body.handle, on);
}

/** How each car was steered last step, by its body's handle: a cop leaning on it feels it fight back (scene/copHits.ts `leanPit`). */
const STEERED = new Map<number, number>();
export const steeringOf = (body: RAPIER.RigidBody) => STEERED.get(body.handle) ?? 0;

/** How far over the ground a car on the new model is put down (m): its wheels stand on the road, so a hair over it. */
export const NEW_LIFT = 0.02;

/** The new car model's handling for a car the player drives, or null (a cop driven for testing stays on the old physics). */
export function playerHandling(spec: CarSpec): Handling | null {
  return (PLAYER_HANDLING as Record<string, Handling>)[spec.id] ?? null;
}

/** A cop's handling (its chase pace and weight are on its own car model); a Heavy SUV or a pickup as `chaser` at level 5 corners like the sedans. */
export function copHandling(kind: CopId, chaser = false): Handling {
  return (chaser ? COP_CHASERS[kind] : undefined) ?? COP_HANDLING[kind];
}

/**
 * A cop's pace on the new car model (car.ts `pace`), from its paced spec (kamote/ai/pace.ts,
 * made from the player's old spec): the same shares of the player's top speed and pull, but
 * of the player's car on the new model, so a cop is as much faster than the car really driven.
 * The pull's share of its own engine (`pullPerKg`), and grip for it.
 */
export function copPace(driven: CarSpec, own: CarSpec, player: CarSpec | null, cop: Handling, smooth = 0): CarModel['pace'] {
  const pull = driven.tuning.engineForce / driven.mass;
  const theirs = player ? playerHandling(player) : null;
  if (!player || !theirs) {
    const power = pull / (own.tuning.engineForce / own.mass);
    return { top: driven.tuning.topSpeed, power, grip: Math.max(1, power / 1.1), turn: 1, smooth };
  }
  const share = pull / (player.tuning.engineForce / player.mass);
  const power = Math.max(PACE.least, (share * pullPerKg(theirs)) / pullPerKg(cop));
  const top = Math.max(PACE.least * cop.engine.top, (driven.tuning.topSpeed / player.tuning.topSpeed) * theirs.engine.top);
  return { top, power, grip: Math.max(1, power / 1.1), turn: 1, smooth };
}

/** How far upright (1: level) a car counts as tipping over, and as back on its wheels. */
const TIPPED = { over: 0.75, back: 0.85 };

/** A wheel to draw, car frame: its center's height, spin and steer (rad). */
export interface DrawnWheel {
  y: number;
  spin: number;
  steer: number;
}

export class GameCar {
  readonly model: CarModel;
  readonly handling: Handling;
  /** What the rest of the game reads (car/vehicle.ts `DriveState`). */
  readonly drive: DriveState = newDriveState();
  private readonly gearbox = { gear: 1, shifting: 0, upshifts: 0 };
  private readonly chassis: CarBody;
  /** Its body's colliders; the first carries the mass. */
  readonly colliders: RAPIER.Collider[];
  private tipped = false;
  readonly body: RAPIER.RigidBody;

  /** `bodyShare`: the share of its mass its body is made with (a cop is made light and given the rest as added mass, for its job: `model.weight`). */
  constructor(R: Rapier, world: RAPIER.World, body: RAPIER.RigidBody, h: Handling, bodyShare = 1) {
    // Nothing left over from another car whose body had this handle.
    SHOVED_BY.delete(body.handle);
    PRESSED.delete(body.handle);
    this.handling = h;
    this.body = body;
    this.model = new CarModel(h);
    const [ix, iy, iz] = this.model.inertia;
    const on = carOnBody(R, world, body, { handling: h, mass: this.model.mass * bodyShare, inertia: [ix * bodyShare, iy * bodyShare, iz * bodyShare], com: this.model.comLocal });
    this.chassis = on.body;
    this.colliders = on.colliders;
    this.meet();
    // The model has its own drag and damping: none from the body.
    body.setLinearDamping(0);
    body.setAngularDamping(0.05);
  }

  private meet() {
    for (const c of this.colliders) c.setCollisionGroups(this.tipped ? CAR_GROUPS.tipped : CAR_GROUPS.wheels);
  }

  /** One physics step: before the world steps. */
  step(input: DriveInput, dt: number, opts: CarOptions = CAR_OPTIONS) {
    STEERED.set(this.body.handle, input.steer);
    const s = this.drive;
    const v = this.body.linvel();
    const rot = this.body.rotation();
    // Tipping over, its body meets the sidewalks too.
    const up = 1 - 2 * (rot.x * rot.x + rot.z * rot.z);
    if (this.tipped ? up > TIPPED.back : up < TIPPED.over) {
      this.tipped = !this.tipped;
      this.meet();
    }
    // Crashes, as car/vehicle.ts counts them: a speed change faster than any braking. A cop in a chase pulls and turns harder than that, so its own tires' part of it doesn't count.
    if (s.lastVel) {
      const own = this.model.own;
      const dv = hypot2(v.x - s.lastVel.x - own.x, v.z - s.lastVel.z - own.z);
      const hit = dv / dt > IMPACT_ACCEL;
      const left = hit ? putUnrotated(HIT, rot, put(HIT, (v.x - s.lastVel.x) / dt, (v.y - s.lastVel.y) / dt, (v.z - s.lastVel.z) / dt)).x : 0;
      if (hit && s.crashing) {
        s.impact += dv;
        s.impactSide += left * dt;
      } else if (hit) {
        s.impacts++;
        s.impact = dv;
        s.impactSide = left * dt;
      }
      s.crashing = hit;
    }
    if (s.lastVel) put(s.lastVel, v.x, v.y, v.z);
    else s.lastVel = { x: v.x, y: v.y, z: v.z };
    if (ROLLED.delete(this.body.handle)) this.model.letRoll();
    const knocked = KNOCKED.get(this.body.handle);
    if (knocked !== undefined) {
      this.model.knocked(knocked);
      KNOCKED.delete(this.body.handle);
    }
    if (SHOVED_BY.delete(this.body.handle)) this.model.shoved();
    this.model.pressed = PRESSED.get(this.body.handle) ?? NOT_PRESSED;
    PRESSED.delete(this.body.handle);
    this.model.crashing = s.crashing;
    this.model.step(this.chassis, input, dt, opts);
    const t = this.model.telemetry;
    s.accel.forward = t.accel.forward;
    s.accel.left = t.accel.left;
    s.drifting = t.drifting;
    s.slip = t.slip;
    s.braking = t.braking;
    this.gearbox.gear = t.gear;
    this.gearbox.upshifts = this.model.upshifts;
    s.gearbox = this.gearbox;
  }

  /** Forward speed (m/s, negative backing up). */
  speed(): number {
    return this.model.telemetry.speed;
  }

  /** How fast it's really going over the ground (m/s), forward or sideways (negative backing up): what the speedometer shows, so a drift doesn't read slower than it is. */
  groundSpeed(): number {
    const v = this.body.linvel();
    return Math.sign(this.model.telemetry.speed || 1) * hypot2(v.x, v.z);
  }

  /** The engine's revs, as a share of its red line. */
  revs(): number {
    return this.model.telemetry.rpm / this.model.h.engine.red;
  }

  /** Backing up: reverse lights on. */
  reversing(): boolean {
    return this.model.telemetry.reversing;
  }

  /** Each wheel as drawn: on the ground even landing fast (the model's `drawnCenterY`). */
  wheel(i: number): DrawnWheel {
    const w = this.model.wheels[i];
    return { y: this.model.drawnCenterY(i), spin: w.spin, steer: w.steer };
  }

  /** The ground's height under the wheels that touch it (for the contact shadow), or null in the air. */
  groundY(): number | null {
    let y = 0;
    let n = 0;
    for (const c of this.model.contactY) {
      if (c === null || c === undefined) continue;
      y += c;
      n++;
    }
    return n > 0 ? y / n : null;
  }

  /** After the car is put somewhere (a reset, a teleport): standing still, its state cleared but for the crash count. */
  reset() {
    this.model.reset();
    const impacts = this.drive.impacts;
    Object.assign(this.drive, newDriveState(), { impacts, gearbox: { gear: 1, shifting: 0, upshifts: this.model.upshifts } });
  }

  /** Takes its colliders off the body. */
  dispose(world: RAPIER.World) {
    for (const c of this.colliders) world.removeCollider(c, false);
  }
}

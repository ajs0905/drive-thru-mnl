/**
 * The player's car in the game on the new car model (physics/car.ts): the model's colliders
 * and wheel rays on the game's own Rapier body (engines/rapier.ts `carOnBody`), stepped before
 * each physics step, and the state the rest of the game reads from a car (car/vehicle.ts
 * `DriveState`: acceleration, crashes, drifting, brake lights, upshifts), so the HUD, the
 * camera, the chase and the runs work the same on either physics. Rapier is passed in.
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import type { DriveInput } from '../car/controls';
import type { CarSpec } from '../car/spec';
import { newDriveState, type DriveState } from '../car/vehicle';
import { CAR_OPTIONS, CarModel, type CarOptions } from './car';
import { carOnBody } from './engines/rapier';
import { PLAYER_HANDLING, type Handling } from './handling';
import { unrotate, v3 } from './vec';
import type { CarBody } from './world';

type Rapier = typeof RAPIER;

/** Above this deceleration (m/s^2, about 3 g) a change in speed is a crash, not braking (as car/vehicle.ts). */
const IMPACT_ACCEL = 30;

/** The new car model's handling for a car the player drives, or null (a cop driven for testing stays on the old physics). */
export function playerHandling(spec: CarSpec): Handling | null {
  return (PLAYER_HANDLING as Record<string, Handling>)[spec.id] ?? null;
}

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
  private readonly chassis: CarBody;
  private readonly colliders: RAPIER.Collider[];
  private readonly body: RAPIER.RigidBody;

  constructor(R: Rapier, world: RAPIER.World, body: RAPIER.RigidBody, h: Handling) {
    this.handling = h;
    this.body = body;
    this.model = new CarModel(h);
    const on = carOnBody(R, world, body, { handling: h, mass: this.model.mass, inertia: this.model.inertia, com: this.model.comLocal });
    this.chassis = on.body;
    this.colliders = on.colliders;
    // The model has its own drag and damping: none from the body.
    body.setLinearDamping(0);
    body.setAngularDamping(0.05);
  }

  /** One physics step: before the world steps. */
  step(input: DriveInput, dt: number, opts: CarOptions = CAR_OPTIONS) {
    const s = this.drive;
    const v = this.body.linvel();
    const rot = this.body.rotation();
    // Crashes, as car/vehicle.ts counts them: a speed change faster than any braking.
    if (s.lastVel) {
      const dv = Math.hypot(v.x - s.lastVel.x, v.z - s.lastVel.z);
      const hit = dv / dt > IMPACT_ACCEL;
      const left = unrotate(rot, v3((v.x - s.lastVel.x) / dt, (v.y - s.lastVel.y) / dt, (v.z - s.lastVel.z) / dt)).x;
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
    s.lastVel = { x: v.x, y: v.y, z: v.z };
    this.model.step(this.chassis, input, dt, opts);
    const t = this.model.telemetry;
    s.accel = { forward: t.accel.forward, left: t.accel.left };
    s.drifting = t.drifting;
    s.slip = t.slip;
    s.braking = t.braking;
    s.gearbox = { gear: t.gear, shifting: 0, upshifts: this.model.upshifts };
  }

  /** Forward speed (m/s, negative backing up). */
  speed(): number {
    return this.model.telemetry.speed;
  }

  /** How fast it's really going over the ground (m/s), forward or sideways (negative backing up): what the speedometer shows, so a drift doesn't read slower than it is. */
  groundSpeed(): number {
    const v = this.body.linvel();
    return Math.sign(this.model.telemetry.speed || 1) * Math.hypot(v.x, v.z);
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

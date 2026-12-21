/**
 * What the car model and the test track need from a physics engine (Rapier, physics/engines):
 * fixed boxes, loose boxes (props, parked cars), car bodies the car model drives, and a step.
 * The engine's file builds its world behind this, so the car model never touches Rapier
 * itself. Pure types.
 */
import type { Chassis } from './car';
import type { Handling } from './handling';
import type { Quat, Vec3 } from './vec';

export type EngineName = 'rapier';

/** A box: its center, half sizes and turn (about y, then a tilt about its own x), and its surface. */
export interface BoxDef {
  center: Vec3;
  half: Vec3;
  yaw?: number;
  pitch?: number;
  friction?: number;
  restitution?: number;
}

/** A loose box: its mass (kg), damping (linear, angular), and whether fast hits are swept (no passing through). */
export interface LooseDef extends BoxDef {
  mass: number;
  damping?: [number, number];
  ccd?: boolean;
  /** Asleep until something hits it. */
  asleep?: boolean;
}

/** A body the test track reads to draw, and can push or put back. */
export interface Body {
  position(): Vec3;
  rotation(): Quat;
  linvel(): Vec3;
  angvel(): Vec3;
  applyImpulse(impulse: Vec3, at: Vec3): void;
  applyTorqueImpulse(torque: Vec3): void;
  setPose(p: Vec3, q: Quat): void;
  setVelocity(v: Vec3, w: Vec3): void;
}

/** A car's body: the car model's chassis, and a body. */
export type CarBody = Chassis & Body;

/** A car body's mass properties and size (from the car model, physics/car.ts). */
export interface CarBodyDef {
  handling: Handling;
  mass: number;
  inertia: [number, number, number];
  /** Center of mass, car frame. */
  com: Vec3;
}

export interface PhysWorld {
  readonly engine: EngineName;
  addFixed(def: BoxDef): void;
  addLoose(def: LooseDef): Body;
  addCar(def: CarBodyDef, at: Vec3, yaw: number): CarBody;
  /** One step of `dt` s. */
  step(dt: number): void;
  dispose(): void;
}

/** A box's turn as a quaternion: about y by `yaw`, then about its own x by `pitch`. */
export function boxQuat(yaw = 0, pitch = 0): Quat {
  const [cy, sy, cp, sp] = [Math.cos(yaw / 2), Math.sin(yaw / 2), Math.cos(pitch / 2), Math.sin(pitch / 2)];
  // q = qYaw * qPitch
  return { x: cy * sp, y: sy * cp, z: -sy * sp, w: cy * cp };
}

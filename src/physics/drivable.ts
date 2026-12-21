/**
 * A car the test track can drive, draw and read: our car model (physics/car.ts) on the
 * physics engine's world (`modelCar`). Pure.
 */
import type { DriveInput } from '../car/controls';
import { CAR_OPTIONS, CarModel, type CarOptions, type CarTelemetry } from './car';
import type { Handling } from './handling';
import { boxQuat, type Body, type PhysWorld } from './world';
import { rotate, scale, v3, type Quat, type Vec3 } from './vec';

/** A wheel to draw: its center's height in the car frame, spin and steer (rad); and for the readouts its contact, load (N), slip angle (rad) and grip in use (share). */
export interface WheelView {
  centerY: number;
  spin: number;
  steer: number;
  contact: boolean;
  load: number;
  slip: number;
  use: number;
}

export interface Drivable {
  readonly handling: Handling;
  readonly body: Body;
  /** Before each physics step. */
  update(input: DriveInput, dt: number, opts?: CarOptions): void;
  wheels(): WheelView[];
  telemetry(): CarTelemetry;
  /** Stand it at `p` (its origin on the road) facing `yaw`, moving forward at `speed` m/s. */
  reset(p: Vec3, yaw: number, speed?: number): void;
}

/** Puts a body at a pose with a forward speed. */
export function placeBody(body: Body, p: Vec3, yaw: number, speed = 0) {
  const q: Quat = boxQuat(yaw);
  body.setPose(p, q);
  body.setVelocity(scale(rotate(q, v3(0, 0, 1)), speed), v3());
}

/** Our car model on any engine's world. */
export function modelCar(world: PhysWorld, h: Handling, at: Vec3, yaw: number): Drivable {
  const model = new CarModel(h);
  const body = world.addCar({ handling: h, mass: model.mass, inertia: model.inertia, com: model.comLocal }, at, yaw);
  return {
    handling: h,
    body,
    update: (input, dt, opts = CAR_OPTIONS) => model.step(body, input, dt, opts),
    wheels: () =>
      model.wheels.map((w, i) => ({ centerY: model.drawnCenterY(i), spin: w.spin, steer: w.steer, contact: w.contact, load: w.load, slip: w.slip, use: w.use })),
    telemetry: () => model.telemetry,
    reset(p, yaw, speed = 0) {
      placeBody(body, p, yaw, speed);
      model.reset();
    },
  };
}

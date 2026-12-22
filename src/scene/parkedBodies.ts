/**
 * A parked car on the new car physics (parkedPool.ts makes them near the player): its
 * model's body and weight on its spot, asleep, the handbrake on. Hit, it runs on the car
 * model (hitCar.ts): the tires hold it sideways, it rolls along easier than it slides,
 * leans on its springs, and a fast hit into its side puts it over.
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import { PARKED_BODY } from '../car/parked';
import { yawForHeading } from '../car/spawn';
import { STREET_HANDLING } from '../physics/handling';
import { HitCar } from './hitCar';
import type { PoolOptions } from './parkedPool';

export interface ParkedSpot {
  p: [number, number];
  rot: number;
  v: number;
}

export function createParkedCar(rapier: typeof RAPIER, world: RAPIER.World, car: ParkedSpot, groundY: number): HitCar {
  const yaw = yawForHeading(car.rot);
  const body = world.createRigidBody(
    rapier.RigidBodyDesc.dynamic()
      .setTranslation(car.p[0], groundY, -car.p[1])
      .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
      .setCcdEnabled(true)
      .setCanSleep(true),
  );
  body.userData = PARKED_BODY;
  const hit = new HitCar(rapier, world, body, STREET_HANDLING[car.v] ?? STREET_HANDLING[0], false);
  body.sleep();
  return hit;
}

/** The pool's options for parked cars on the new physics. */
export const PARKED_CARS: PoolOptions<ParkedSpot> = { createCar: createParkedCar };
